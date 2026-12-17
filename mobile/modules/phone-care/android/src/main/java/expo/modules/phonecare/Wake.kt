package expo.modules.phonecare

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.annotation.RequiresApi
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import kotlin.math.sqrt

private const val RATE = 16_000
private const val BLOCK = RATE / 10 // a tenth of a second
private const val NOTE = 7310
private const val OFF = "off"
private const val HOTWORD = 1999 // how the phone's own assistant listens for its name, all the time on some phones

/**
 * Hears "Hey Ultron", also while Ultron's app is closed. The sound is looked at on the
 * phone, a tenth of a second at a time, and then forgotten: nothing is kept or sent.
 * Android shows its microphone dot and a notification for as long as this runs. It lets
 * go of the microphone during calls, while another app records, and while Ultron is busy.
 */
@RequiresApi(29)
class Wake : Service() {
  private val audio by lazy { getSystemService(AudioManager::class.java) }
  private val power by lazy { getSystemService(PowerManager::class.java) }
  private val awake by lazy { power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ultron:wake").apply { setReferenceCounted(false) } }
  private val main = Handler(Looper.getMainLooper())
  private val bell = Object()
  @Volatile private var running = false
  @Volatile private var session = 0 // of Ultron's own recording
  @Volatile private var others = false // another app uses the microphone
  @Volatile private var muted = false // Android gives silence instead of sound
  @Volatile private var bright = true
  @Volatile private var until = 0L // Ultron was just called, so give it time to start
  @Volatile private var state = "starting"
  private var ear: Thread? = null

  private val recordings = object : AudioManager.AudioRecordingCallback() {
    override fun onRecordingConfigChanged(all: List<AudioRecordingConfiguration>) = look(all)
  }
  private fun look(all: List<AudioRecordingConfiguration>) {
    others = all.any { it.clientAudioSessionId != session && it.clientAudioSource != HOTWORD }
    muted = all.any { it.clientAudioSessionId == session && it.isClientSilenced }
    ring()
  }
  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      bright = intent.action != Intent.ACTION_SCREEN_OFF
      ring()
    }
  }
  private fun ring() = synchronized(bell) { bell.notifyAll() }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    live = this
    bright = power.isInteractive
    audio.registerAudioRecordingCallback(recordings, main)
    registerReceiver(screen, IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(Intent.ACTION_SCREEN_ON) })
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == OFF) set(this, false, screenOff(this))
    if (!wanted(this) || !show()) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (!running) {
      running = true
      ear = Thread({ run() }, "ultron-wake").apply { start() }
    }
    // Not "sticky": from the background, Android would start it again without the microphone. Reach starts it.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    ring()
    audio.unregisterAudioRecordingCallback(recordings)
    runCatching { unregisterReceiver(screen) }
    if (live === this) live = null
    super.onDestroy()
  }

  /** The notification that Android asks for. False when it doesn't let Ultron listen from where it is now. */
  private fun show(): Boolean {
    val notes = getSystemService(NotificationManager::class.java)
    notes.createNotificationChannel(NotificationChannel("wake", "“Hey Ultron”", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
    val off = PendingIntent.getService(this, 0, Intent(this, Wake::class.java).setAction(OFF), PendingIntent.FLAG_IMMUTABLE)
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
    val note = Notification.Builder(this, "wake")
      .setSmallIcon(R.drawable.wake).setColor(0xFFFF2A1F.toInt())
      .setContentTitle("Say “Hey Ultron”").setContentText("Listening for its name. Nothing is recorded or sent.")
      .setContentIntent(open).setOngoing(true)
      .addAction(Notification.Action.Builder(null, "Turn off", off).build())
      .build()
    return runCatching {
      if (Build.VERSION.SDK_INT >= 30) startForeground(NOTE, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(NOTE, note)
    }.onFailure { Log.w("Ultron", "Android doesn't let it listen now", it) }.isSuccess
  }

  private fun may() = running && !others && (bright || screenOff(this)) && Bubble.idle && SystemClock.elapsedRealtime() > until

  private fun run() {
    val spotter = runCatching { KeywordSpotter(assets, config()) }.onFailure { Log.e("Ultron", "wake", it) }.getOrNull()
    if (spotter == null) {
      state = "broken"
      return
    }
    while (running) {
      if (!may() || audio.mode != AudioManager.MODE_NORMAL) {
        state = "waiting"
        synchronized(bell) { if (running) bell.wait(1_000) }
        continue
      }
      val heard = runCatching { listen(spotter) }.onFailure { Log.w("Ultron", "microphone", it) }.getOrNull()
      if (heard == null) synchronized(bell) { if (running) bell.wait(3_000) } // the microphone didn't open
      else if (heard && running) {
        until = SystemClock.elapsedRealtime() + 5_000
        main.post { Reach.live?.bubble?.wake() }
      }
    }
    spotter.release()
  }

  /** True: it was called. False: it has to stop listening. Null: no microphone. */
  @SuppressLint("MissingPermission") // wanted() checks it
  private fun listen(spotter: KeywordSpotter): Boolean? {
    val least = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, RATE * 2))
    if (mic.state != AudioRecord.STATE_INITIALIZED) {
      mic.release()
      return null
    }
    session = mic.audioSessionId
    val stream = spotter.createStream("")
    val gate = Gate()
    val block = ShortArray(BLOCK)
    val before = ArrayDeque<FloatArray>() // the last half second before someone speaks: the "Hey"
    awake.acquire()
    try {
      mic.startRecording()
      if (mic.recordingState != AudioRecord.RECORDSTATE_RECORDING) return null
      state = "listening"
      var blocks = 0
      while (may()) {
        if (++blocks % 10 == 0 && audio.mode != AudioManager.MODE_NORMAL) return false
        if (mic.read(block, 0, BLOCK) != BLOCK) return null
        val sound = FloatArray(BLOCK) { block[it] / 32768f }
        // In a quiet room there is nothing to look at, which saves most of the battery.
        if (!gate.open(sound)) {
          before.addLast(sound)
          if (before.size > 5) before.removeFirst()
          continue
        }
        while (before.isNotEmpty()) stream.acceptWaveform(before.removeFirst(), RATE)
        stream.acceptWaveform(sound, RATE)
        while (spotter.isReady(stream)) {
          spotter.decode(stream)
          if (spotter.getResult(stream).keyword.isEmpty()) continue
          Log.i("Ultron", "heard its name")
          return true
        }
      }
      return false
    } finally {
      runCatching { mic.stop() }
      mic.release()
      stream.release()
      session = 0
      muted = false
      awake.release()
    }
  }

  private fun config() = KeywordSpotterConfig(
    featConfig = FeatureConfig(sampleRate = RATE, featureDim = 80),
    modelConfig = OnlineModelConfig(
      transducer = OnlineTransducerModelConfig(encoder = "wake/encoder.onnx", decoder = "wake/decoder.onnx", joiner = "wake/joiner.onnx"),
      tokens = "wake/tokens.txt", numThreads = 1, modelType = "zipformer2",
    ),
    maxActivePaths = 4, keywordsFile = "wake/keywords.txt", keywordsScore = 2f, keywordsThreshold = .1f, numTrailingBlanks = 1,
  )

  companion object {
    @Volatile private var live: Wake? = null
    private fun prefs(context: Context) = context.getSharedPreferences("wake", Context.MODE_PRIVATE)

    fun on(context: Context) = prefs(context).getBoolean("on", false)
    /** Also while the screen is off. */
    fun screenOff(context: Context) = prefs(context).getBoolean("screenOff", true)
    fun set(context: Context, on: Boolean, screenOff: Boolean) = prefs(context).edit().putBoolean("on", on).putBoolean("screenOff", screenOff).apply()

    private fun allowed(context: Context) = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    // Without Reach, Ultron would hear its name but couldn't show or do anything.
    private fun wanted(context: Context) = on(context) && allowed(context) && Reach.live != null

    /** Start or stop it, as it should be now. Again from Ultron's own page, where Android always lets it use the microphone. */
    fun sync(context: Context) {
      if (Build.VERSION.SDK_INT < 29) return
      val service = Intent(context, Wake::class.java)
      if (!wanted(context)) context.stopService(service)
      else runCatching { context.startService(service) }.onFailure { Log.w("Ultron", "wake", it) }
      live?.ring()
    }
    /** Ultron's phase changed. */
    fun changed() { live?.ring() }

    /** "listening", "waiting" (Ultron, a call or another app uses the microphone), "muted" by Android, "broken" or "off". */
    fun state(context: Context): String {
      val it = live
      return when {
        Build.VERSION.SDK_INT < 29 || !on(context) -> "off"
        !allowed(context) -> "microphone"
        it == null -> "off"
        it.muted -> "muted"
        else -> it.state
      }
    }
  }
}

/** Tells speech from the hum of a room. It follows how loud the room is by itself. */
internal class Gate {
  private var room = .002f
  private var left = 0
  /** Louder than the room. */
  fun loud(sound: FloatArray): Boolean {
    var sum = 0.0
    for (x in sound) sum += x * x
    val now = sqrt(sum / sound.size).toFloat()
    val loud = now > maxOf(LEAST, room * 1.7f)
    // Down at once, up slowly: a sentence must not count as the room.
    room = if (now < room) maxOf(now, LEAST / 4) else minOf(room * 1.015f, now)
    return loud
  }
  /** Loud now, or a moment ago. */
  fun open(sound: FloatArray): Boolean {
    if (loud(sound)) left = AFTER else if (left > 0) left--
    return left > 0
  }
  private companion object {
    const val LEAST = .0015f // quieter than someone talking across a room
    const val AFTER = 12 // blocks
  }
}
