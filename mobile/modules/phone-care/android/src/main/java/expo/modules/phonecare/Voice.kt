package expo.modules.phonecare

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Locale

/**
 * Ultron's voice. A phone's speech engine can be missing, half installed, or be
 * stopped by Android at any time, and often it doesn't say so. So every sentence
 * has a time limit, a dead engine is started again, and then the next one is tried.
 * It belongs to the app and not to a page of it: it also speaks over other apps.
 */
class Voice(private val context: Context) {
  private val audio get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val one = Mutex() // sentence at a time
  private var tts: TextToSpeech? = null
  private var engine = "" // the one that spoke last; '' is the phone's own choice
  @Volatile private var began: CompletableDeferred<Boolean>? = null
  @Volatile private var ended: CompletableDeferred<String>? = null
  @Volatile private var hushes = 0
  private var count = 0

  private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
  private val focus by lazy {
    if (Build.VERSION.SDK_INT >= 26) AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(sound).build() else null
  }

  fun engines(): List<String> = context.packageManager.queryIntentServices(Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE), 0)
    .map { it.serviceInfo.packageName }.distinct().sortedByDescending { it == GOOGLE }

  fun muted() = audio.getStreamVolume(AudioManager.STREAM_MUSIC) == 0

  /** "said", "stopped", "muted", "none" (no speech engine) or "failed". */
  suspend fun say(text: String, hindi: Boolean): String {
    val asked = hushes
    return one.withLock {
      if (asked != hushes) return@withLock "stopped"
      if (muted()) return@withLock "muted"
      val all = engines()
      if (all.isEmpty()) return@withLock "none"
      if (Build.VERSION.SDK_INT >= 26) focus?.let { audio.requestAudioFocus(it) }
      try {
        // The one that works now, the same started afresh, then every other one.
        for ((i, name) in (listOf(engine, engine) + all.filter { it != engine }).withIndex()) {
          if (i > 0) close()
          if (asked != hushes) return@withLock "stopped"
          val voice = tts ?: start(name) ?: continue
          val how = speak(voice, text, hindi)
          if (how != "failed") {
            engine = name
            return@withLock how
          }
          if (asked != hushes) return@withLock "stopped"
        }
        close()
        engine = ""
        "failed"
      } finally {
        if (Build.VERSION.SDK_INT >= 26) focus?.let { audio.abandonAudioFocusRequest(it) }
      }
    }
  }

  fun hush() {
    hushes++
    runCatching { tts?.stop() }
    ended?.complete("stopped")
    began?.complete(false)
  }

  fun close() {
    runCatching { tts?.shutdown() }
    tts = null
  }

  private suspend fun start(name: String): TextToSpeech? {
    val ready = CompletableDeferred<Boolean>()
    val made = TextToSpeech(context.applicationContext, { ready.complete(it == TextToSpeech.SUCCESS) }, name.ifEmpty { null })
    if (withTimeoutOrNull(START_MS) { ready.await() } != true) {
      runCatching { made.shutdown() }
      return null
    }
    made.setAudioAttributes(sound)
    made.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      private fun mine(id: String?) = id == count.toString()
      override fun onStart(id: String?) { if (mine(id)) began?.complete(true) }
      override fun onDone(id: String?) { if (mine(id)) ended?.complete("said") }
      override fun onStop(id: String?, interrupted: Boolean) { if (mine(id)) ended?.complete("stopped") }
      @Deprecated("Deprecated in Java") override fun onError(id: String?) { if (mine(id)) ended?.complete("failed") }
      override fun onError(id: String?, code: Int) { if (mine(id)) ended?.complete("failed") }
    })
    tts = made
    return made
  }

  private suspend fun speak(voice: TextToSpeech, text: String, hindi: Boolean): String {
    val wanted = if (hindi) listOf(Locale("hi", "IN")) else listOf(Locale.UK, Locale("en", "IN"), Locale.US)
    // A voice in another language beats silence, but not for Hindi: an English one can't read it.
    if (wanted.none { runCatching { voice.setLanguage(it) >= TextToSpeech.LANG_AVAILABLE }.getOrDefault(false) } && hindi) return "failed"
    voice.setPitch(.8f)
    val start = CompletableDeferred<Boolean>().also { began = it }
    val end = CompletableDeferred<String>().also { ended = it }
    count++
    if (voice.speak(text.take(TextToSpeech.getMaxSpeechInputLength() - 1), TextToSpeech.QUEUE_FLUSH, Bundle(), count.toString()) != TextToSpeech.SUCCESS) return "failed"
    // Some engines only tell that they are done, so either counts.
    withTimeoutOrNull(BEGIN_MS) { select<Unit> { start.onAwait {}; end.onAwait {} } } ?: return "failed"
    return withTimeoutOrNull(END_MS + text.length * 150L) { end.await() } ?: "said".also { runCatching { voice.stop() } }
  }

  private companion object {
    const val GOOGLE = "com.google.android.tts"
    const val START_MS = 8_000L
    const val BEGIN_MS = 7_000L
    const val END_MS = 5_000L
  }
}
