package expo.modules.phonecare

import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.provider.MediaStore
import android.view.KeyEvent
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

private const val QUIET_MS = 2_000L
private const val START_MS = 15_000L // a slow phone, or an app that has to start first

/** Hands a search or something to play to another app, and listens whether sound starts. */
class Player(private val context: Context) {
  private val audio get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  /** False when the app, or with no *id* any app, can't take it. */
  fun hand(action: String, id: String, url: String, query: String): Boolean {
    val intent = when (action) {
      "view" -> if (url.isEmpty()) context.packageManager.getLaunchIntentForPackage(id) ?: return false else Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
      "search" -> Intent(Intent.ACTION_SEARCH).putExtra(SearchManager.QUERY, query)
      "play" -> Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
        .putExtra(SearchManager.QUERY, query).putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
      else -> throw SecurityException("Not on the list")
    }
    if (id.isNotEmpty()) intent.setPackage(id)
    return try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: SecurityException) {
      false // the app keeps that page to itself
    }
  }

  suspend fun play(action: String, id: String, url: String, query: String): String {
    // Else the old song would count as the new one.
    if (audio.isMusicActive) {
      press(KeyEvent.KEYCODE_MEDIA_PAUSE)
      waitFor(QUIET_MS) { !audio.isMusicActive }
    }
    if (!hand(action, id, url, query)) return "missing"
    return if (waitFor(START_MS) { audio.isMusicActive }) "playing" else "silent"
  }

  /** What is so afterwards: "playing" or "silent". Or "nothing", when there was nothing to pause. */
  suspend fun key(name: String): String {
    if (name == "pause" && !audio.isMusicActive) return "nothing"
    press(
      when (name) {
        "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
        "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
        "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
        "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
        else -> throw SecurityException("Not on the list")
      },
    )
    if (name == "pause") return if (waitFor(QUIET_MS) { !audio.isMusicActive }) "silent" else "playing"
    delay(700) // between two songs it is quiet
    return if (waitFor(START_MS / 3) { audio.isMusicActive }) "playing" else "silent"
  }

  /** Below 0 only reads it. A phone has some 15 to 30 steps, so the answer can differ a little. */
  fun volume(percent: Int): Int {
    val most = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    if (percent >= 0) {
      val step = (percent.coerceAtMost(100) * most / 100.0).roundToInt().coerceAtLeast(if (percent > 0) 1 else 0)
      audio.setStreamVolume(AudioManager.STREAM_MUSIC, step, AudioManager.FLAG_SHOW_UI)
    }
    return (audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100.0 / most).roundToInt()
  }

  private fun press(code: Int) {
    audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
    audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
  }

  private suspend fun waitFor(ms: Long, there: () -> Boolean): Boolean {
    for (i in 0..ms / 200) {
      if (there()) return true
      delay(200)
    }
    return false
  }
}
