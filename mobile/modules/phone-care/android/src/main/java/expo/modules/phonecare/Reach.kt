package expo.modules.phonecare

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.annotation.RequiresApi
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Ultron's own way into other apps: an accessibility service that the owner switches
 * on in Android's settings. It does nothing by itself. [Work] uses it for a task of
 * the owner, [Hands] for a few fixed jobs in Android's settings, and [Bubble] to show
 * Ultron's button on top of other apps.
 */
class Reach : AccessibilityService() {
  @Volatile private var lastEvent = 0L
  lateinit var bubble: Bubble
    private set
  private val lock by lazy { getSystemService(KeyguardManager::class.java) }
  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      bubble.draw()
      // If Android refused the microphone before, it may allow it now.
      if (Build.VERSION.SDK_INT >= 29 && intent.action == Intent.ACTION_USER_PRESENT) Wake.sync(context)
    }
  }

  override fun onServiceConnected() {
    bubble = Bubble(this)
    live = this
    registerReceiver(screen, IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_USER_PRESENT) })
    bubble.draw()
    if (Build.VERSION.SDK_INT >= 29) Wake.sync(this)
    changed?.invoke()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    lastEvent = SystemClock.elapsedRealtime()
    if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
    val app = event.packageName?.toString() ?: return
    if (app != packageName && app != "com.android.systemui") bubble.asked = isQuestion(app)
  }

  override fun onInterrupt() = Unit

  override fun onUnbind(intent: Intent?): Boolean {
    if (live === this) {
      live = null
      runCatching { unregisterReceiver(screen) }
      bubble.remove()
      if (Build.VERSION.SDK_INT >= 29) Wake.sync(this)
      changed?.invoke()
    }
    return false
  }

  /** Every change on the screen while something is being done; otherwise next to nothing, which saves battery. */
  fun watch(on: Boolean) {
    serviceInfo = (serviceInfo ?: return).apply { eventTypes = if (on) AccessibilityEvent.TYPES_ALL_MASK else AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED }
  }

  /** Wait until nothing has moved for a moment. A video never stops moving, so not for ever. */
  fun settle(quiet: Long = 350, most: Long = 3_500) {
    val start = SystemClock.elapsedRealtime()
    Thread.sleep(120)
    while (true) {
      val now = SystemClock.elapsedRealtime()
      if (now - maxOf(lastEvent, start) >= quiet || now - start >= most) return
      Thread.sleep(40)
    }
  }
  /** True when something moved within this time. */
  fun moved(within: Long): Boolean {
    val start = SystemClock.elapsedRealtime()
    while (SystemClock.elapsedRealtime() - start < within) {
      if (lastEvent > start) return true
      Thread.sleep(40)
    }
    return false
  }

  /**
   * Android keeps a copy of what was on the screen, and doesn't always notice that it is
   * out of date: a login page could pass for the page before it. So away with it before
   * every look. Before Android 13 only setting the service up again does that.
   */
  fun forget() {
    if (Build.VERSION.SDK_INT >= 33) clearCache() else serviceInfo = serviceInfo ?: return
  }

  fun locked() = lock.isKeyguardLocked

  /** The screen goes on for a moment, as with a call. The lock screen stays where it is. */
  @Suppress("DEPRECATION")
  fun light() {
    val power = getSystemService(PowerManager::class.java)
    if (!power.isInteractive) runCatching {
      power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "ultron:light").acquire(30_000)
    }
  }

  /** The apps on the screen, the one in front first. Not Ultron's own button, the keyboard or a small video window. */
  fun apps(): List<AccessibilityWindowInfo> = runCatching {
    forget()
    windows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION && !(Build.VERSION.SDK_INT >= 26 && it.isInPictureInPictureMode) }.sortedByDescending { it.isActive || it.isFocused }
  }.getOrDefault(emptyList())
  fun front(): AccessibilityNodeInfo? = apps().firstOrNull()?.root
  fun frontApp() = front()?.packageName?.toString().orEmpty()
  /** The notifications or the power menu lie over the app. */
  fun covered() = runCatching { windows.any { it.type == AccessibilityWindowInfo.TYPE_SYSTEM && (it.isFocused || it.isActive) } }.getOrDefault(false)

  /** The same as tapping its icon: an app that is already open comes to the front as it was. */
  fun start(id: String): Boolean {
    val page = packageManager.getLaunchIntentForPackage(id) ?: return false
    return runCatching { startActivity(page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)) }.isSuccess
  }

  /**
   * Does Android keep others from copying this window? Banks and private tabs ask for that.
   * False before Android 11, where there is no way to know. Null when it couldn't be told.
   */
  fun isProtected(window: AccessibilityWindowInfo): Boolean? {
    if (Build.VERSION.SDK_INT < 30) return false
    for (i in 1..4) {
      val code = shoot(window)
      when {
        code == CLEAR -> return false
        code == BLACK || Build.VERSION.SDK_INT >= 34 && code == ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> return true
        else -> Thread.sleep(400) // Android allows only a few in a row
      }
    }
    return null
  }

  @RequiresApi(30)
  private fun shoot(window: AccessibilityWindowInfo): Int {
    val answer = ArrayBlockingQueue<Int>(1)
    val whole = Build.VERSION.SDK_INT < 34
    val area = Rect().also { window.getBoundsInScreen(it) }
    val callback = object : TakeScreenshotCallback {
      override fun onFailure(code: Int) {
        answer.offer(code)
      }
      override fun onSuccess(shot: ScreenshotResult) {
        val buffer = shot.hardwareBuffer
        // From Android 14 on, a protected window is refused. Before, it is in the picture as a black area.
        val black = whole && runCatching {
          isBlack(Bitmap.wrapHardwareBuffer(buffer, shot.colorSpace)!!.copy(Bitmap.Config.ARGB_8888, false), area, bubble.places())
        }.getOrDefault(false)
        buffer.close()
        answer.offer(if (black) BLACK else CLEAR)
      }
    }
    if (whole) takeScreenshot(Display.DEFAULT_DISPLAY, { it.run() }, callback)
    else if (Build.VERSION.SDK_INT >= 34) takeScreenshotOfWindow(window.id, { it.run() }, callback)
    return answer.poll(3, TimeUnit.SECONDS) ?: ERROR_TAKE_SCREENSHOT_INTERNAL_ERROR
  }

  /** Every point of the middle of *area* is pure black, apart from where Ultron itself is. A dark page still has words on it. */
  private fun isBlack(picture: Bitmap, area: Rect, except: List<Rect>): Boolean {
    val edge = area.height() / 10
    for (y in area.top + edge until area.bottom - edge step 6) for (x in area.left until area.right step 6) {
      if (x < 0 || y < 0 || x >= picture.width || y >= picture.height || except.any { it.contains(x, y) }) continue
      if (picture.getPixel(x, y) and 0xFFFFFF != 0) return false
    }
    return true
  }

  companion object {
    private const val CLEAR = -1
    private const val BLACK = -2

    /** Null while the owner has it switched off. */
    @Volatile var live: Reach? = null
      private set
    /** Told when it is switched on or off. */
    @Volatile var changed: (() -> Unit)? = null

    fun needed() = live ?: throw CareException("For that, switch “Ultron” on under Accessibility in your phone's settings.")

    /** "on", "off", or "starting": switched on, but Android hasn't started it, which flipping the switch again fixes. */
    fun state(context: Context): String {
      if (live != null) return "on"
      val own = ComponentName(context, Reach::class.java)
      val on = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
      return if (on.split(':').any { ComponentName.unflattenFromString(it) == own }) "starting" else "off"
    }
  }
}
