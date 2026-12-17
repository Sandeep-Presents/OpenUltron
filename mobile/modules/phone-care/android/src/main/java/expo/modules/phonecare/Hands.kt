package expo.modules.phonecare

import android.accessibilityservice.AccessibilityService
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction

/**
 * A few fixed jobs in Android's own settings, done the way a person would: open the
 * page, press the button. The AI model can ask for one by name and nothing more.
 * Every caller looks up afterwards whether it really happened.
 */
class Hands(private val context: Context) {
  private val reach get() = Reach.needed()

  /** The words on a button in the phone's own language, from the settings app itself, or what makers usually write. */
  private fun words(ids: List<String>, also: String): (String) -> Boolean {
    val exact = SETTINGS_APPS.flatMap { app ->
      runCatching {
        val res = context.packageManager.getResourcesForApplication(app)
        ids.mapNotNull { id -> res.getIdentifier(id, "string", app).takeIf { it != 0 }?.let { res.getString(it) } }
      }.getOrDefault(emptyList())
    }.filter { it.isNotBlank() && '%' !in it }.map { it.trim().lowercase() }.toSet()
    val usual = Regex("($also)", RegexOption.IGNORE_CASE)
    return { said -> said.trim().let { it.lowercase() in exact || usual.matches(it) } }
  }
  private val saysStorage by lazy { words(listOf("storage_settings_for_app", "storage_settings", "storage_label"), "(internal )?storage( (&|and) cache| usage)?|स्टोरेज.*|मेमोरी") }
  private val saysClearCache by lazy { words(listOf("clear_cache_btn_text"), "clear cache|कैश (मेमोरी )?(साफ़?|मिटाएं).*") }
  private val saysForceStop by lazy { words(listOf("force_stop"), "force stop|force close|ज़बर्दस्ती रोकें|फ़ोर्स स्टॉप") }
  private val saysConnections by lazy { words(listOf("connected_device_connections_title"), "connection preferences|कनेक्शन की प्राथमिकताएं") }
  private val saysOk by lazy { words(listOf("dlg_ok", "okay", "force_stop"), "ok|okay|force stop|yes|turn on|turn off|ठीक( है)?") }

  // -- jobs ---------------------------------------------------------------------------------

  /** True when its cache is empty now, as far as the page tells. Never presses what also deletes data. */
  fun clearCache(id: String): Boolean {
    page(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$id")))
    val button = { find { it.isVisibleToUser && (it.viewIdResourceName.orEmpty().endsWith("/clear_cache_button") || saysClearCache(said(it))) }?.let { clickable(it) ?: it } }
    var clear = button()
    if (clear == null) {
      if (!tapRow(saysStorage)) return false
      clear = waitFor(5_000) { button() } ?: return false
    }
    if (!clear.isEnabled) return true
    if (!press(clear)) return false
    return waitFor(6_000) { button()?.takeIf { !it.isEnabled } } != null
  }

  fun stop(id: String): Boolean {
    page(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$id")))
    val button = waitFor(5_000) { find { it.isVisibleToUser && saysForceStop(said(it)) } } ?: return false
    val real = clickable(button) ?: return !button.isEnabled // it isn't running
    if (!real.isEnabled) return true
    if (!press(real)) return false
    return press(waitFor(4_000) { positive(real) } ?: return false)
  }

  /** *done*: is it so already? */
  fun flip(what: String, on: Boolean, done: () -> Boolean?) {
    if (what == "flashlight") return torch(on)
    if (done() == true || direct(what, on)) return
    val (pages, name) = SWITCHES[what] ?: throw SecurityException("Not on the list")
    val wanted = words(name.first, name.second)
    for (action in pages) {
      if (!runCatching { page(Intent(action)) }.isSuccess) continue
      // Up to Android 11, some pages have a button "Turn on now" in place of a switch.
      val button = { find { it.isVisibleToUser && it.viewIdResourceName.orEmpty().endsWith(if (on) "/state_on_button" else "/state_off_button") } }
      // Older pages have one switch on top that is only called "On" or "Off".
      val top = { if (what in ONE_TOPIC) all().firstOrNull { it.isCheckable && it.isVisibleToUser && generateSequence(it) { n -> n.parent }.take(4).any { n -> n.viewIdResourceName.orEmpty().endsWith("/switch_bar") } } else null }
      val there = { button() ?: switch(wanted) ?: top() }
      // Newer phones keep Bluetooth's own switch two pages deeper.
      val deeper = { if (what == "bluetooth" && tapRow(saysConnections) && tapRow(wanted)) waitFor(2_500, there) else null }
      val it = waitFor(2_500, there) ?: scrollTo(there) ?: deeper() ?: continue
      if (!it.isCheckable || it.isChecked != on) press(clickable(it) ?: it)
      // Some phones ask "are you sure?"
      if (waitFor(1_500) { done().takeIf { it == true } } == null) positive()?.let { press(it) }
      return
    }
    throw CareException("I couldn't find that switch on your phone.")
  }

  /** Do this, and then put back what the owner had in front. */
  suspend fun <T> returning(work: suspend () -> T): T {
    val before = reach.frontApp()
    cancelled = false
    reach.watch(true)
    try {
      return work()
    } finally {
      Reach.live?.let {
        it.settle(quiet = 200, most = 1_000)
        if (isSettings(before) || before.isEmpty() || !it.start(before)) it.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
        it.watch(false)
      }
    }
  }

  /** What Android lets an app do without any page: more on older versions. */
  @Suppress("DEPRECATION", "MissingPermission")
  fun direct(what: String, on: Boolean): Boolean = runCatching {
    when {
      what == "wifi" && Build.VERSION.SDK_INT < 29 -> (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).setWifiEnabled(on)
      what == "bluetooth" && Build.VERSION.SDK_INT < 31 -> (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter.let { if (on) it.enable() else it.disable() }
      else -> false
    }
  }.getOrDefault(false)

  fun torch(on: Boolean) {
    val cameras = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    val light = runCatching { cameras.cameraIdList.firstOrNull { cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } }.getOrNull()
      ?: throw CareException("This phone has no flashlight.")
    runCatching { cameras.setTorchMode(light, on) }.onFailure { throw CareException("The camera is in use, so the flashlight can't change now.") }
  }

  // -- finding and pressing ---------------------------------------------------------------------

  private fun page(page: Intent) {
    reach.startActivity(page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
    waitFor(5_000) { roots().any { isSettings(it.packageName?.toString().orEmpty()) }.takeIf { it } }
    reach.settle(quiet = 250, most = 2_000)
  }

  /** Everything on the screen but Ultron: a panel of Android lies outside the apps. */
  private fun roots(): List<AccessibilityNodeInfo> = runCatching { reach.forget(); reach.windows.mapNotNull { it.root }.filter { it.packageName?.toString() != reach.packageName } }.getOrDefault(emptyList())
  private fun said(n: AccessibilityNodeInfo) = (n.text ?: n.contentDescription)?.toString().orEmpty()
  private fun walk(n: AccessibilityNodeInfo, depth: Int = 0): Sequence<AccessibilityNodeInfo> = sequence {
    yield(n)
    if (depth < 50) for (i in 0 until n.childCount) n.getChild(i)?.let { yieldAll(walk(it, depth + 1)) }
  }
  private fun all() = roots().asSequence().flatMap { walk(it) }
  private fun find(fits: (AccessibilityNodeInfo) -> Boolean) = all().firstOrNull(fits)
  private fun clickable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? = generateSequence(n) { it.parent }.take(6).firstOrNull { it.isClickable }
  private fun press(n: AccessibilityNodeInfo): Boolean {
    if (cancelled) throw CareException("Stopped.")
    return n.performAction(AccessibilityNodeInfo.ACTION_CLICK).also { reach.settle(quiet = 200, most = 1_500) }
  }
  /** The "OK" of a question. *not*: a button of the page behind it that may have the same words. */
  private fun positive(not: AccessibilityNodeInfo? = null): AccessibilityNodeInfo? {
    val behind = not?.let { box(it) }
    return all().filter { it.isVisibleToUser && (it.viewIdResourceName == "android:id/button1" || saysOk(said(it))) }
      // On newer pages, the words lie inside the button.
      .mapNotNull { n -> generateSequence(n) { it.parent }.take(3).firstOrNull { it.isClickable } }
      .firstOrNull { it.isEnabled && box(it) != behind && walk(it).count { n -> said(n).isNotBlank() } <= 1 }
  }
  private fun box(n: AccessibilityNodeInfo) = Rect().also { n.getBoundsInScreen(it) }

  private fun tapRow(name: (String) -> Boolean): Boolean {
    val row = { find { it.isVisibleToUser && name(said(it)) }?.let { clickable(it) } }
    return press(waitFor(1_500) { row() } ?: scrollTo(row) ?: return false)
  }
  private fun <T> scrollTo(there: () -> T?): T? {
    for (i in 1..6) {
      val list = all().filter { it.isScrollable && AccessibilityAction.ACTION_SCROLL_FORWARD in it.actionList }.maxByOrNull { Rect().also { r -> it.getBoundsInScreen(r) }.height() } ?: return null
      if (!list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)) return null
      reach.settle(quiet = 200, most = 1_500)
      there()?.let { return it }
    }
    return null
  }

  /** The switch whose row has this name. */
  private fun switch(name: (String) -> Boolean): AccessibilityNodeInfo? = all().filter { it.isCheckable && it.isVisibleToUser }.firstOrNull { s ->
    name(said(s)) || generateSequence(s.parent) { it.parent }.take(4).takeWhile { row -> walk(row).count { it.isCheckable } == 1 }.any { row -> walk(row).any { name(said(it)) } }
  }

  private fun <T> waitFor(ms: Long, there: () -> T?): T? {
    val end = SystemClock.elapsedRealtime() + ms
    while (true) {
      if (cancelled) throw CareException("Stopped.")
      there()?.let { return it }
      if (SystemClock.elapsedRealtime() > end) return null
      Thread.sleep(100)
    }
  }

  companion object {
    /** The owner tapped Stop. */
    @Volatile var cancelled = false
    private val SETTINGS_APPS = listOf("com.android.settings", "com.android.systemui")

    /** The pages that have the switch, then its name: in Android's own code, and as makers write it. */
    private val SWITCHES = mapOf(
      "wifi" to (listOf("android.settings.WIFI_SETTINGS", "android.settings.panel.action.WIFI") to (listOf("wifi_settings_primary_switch_title", "wifi", "wifi_settings") to "(use )?wi.?fi|wlan|वाई-?फ़?ाई.*")),
      "bluetooth" to (listOf("android.settings.BLUETOOTH_SETTINGS") to (listOf("bluetooth_main_switch_title", "bluetooth", "bluetooth_settings_title") to "(use )?bluetooth|ब्लूटूथ.*")),
      "mobile_data" to (listOf("android.settings.NETWORK_OPERATOR_SETTINGS", "android.settings.panel.action.INTERNET_CONNECTIVITY", "android.settings.DATA_USAGE_SETTINGS", "android.settings.DATA_ROAMING_SETTINGS") to (listOf("mobile_data_settings_title", "cellular_data_title") to "mobile data|cellular data|मोबाइल डेटा.*")),
      "location" to (listOf("android.settings.LOCATION_SOURCE_SETTINGS") to (listOf("location_settings_primary_switch_title", "location_settings_title") to "(use )?location|जगह.*|लोकेशन.*")),
      "airplane_mode" to (listOf("android.settings.AIRPLANE_MODE_SETTINGS", "android.settings.WIRELESS_SETTINGS") to (listOf("airplane_mode") to "(airplane|aeroplane|flight) mode|हवाई जहाज़ मोड|फ़्लाइट मोड")),
      "battery_saver" to (listOf("android.settings.BATTERY_SAVER_SETTINGS") to (listOf("battery_saver_master_switch_title", "battery_saver") to "(use )?(battery saver|power saving( mode)?|low power mode)|बैटरी सेवर.*")),
      "dark_mode" to (listOf("android.settings.DARK_THEME_SETTINGS", "android.settings.DISPLAY_SETTINGS") to (listOf("dark_theme_main_switch_title", "dark_ui_mode", "dark_ui_mode_title") to "(use )?dark (theme|mode)|गहरे रंग.*|डार्क.*")),
    )
    private val ONE_TOPIC = setOf("wifi", "bluetooth", "location", "battery_saver")
    val FLIPS = SWITCHES.keys + "flashlight"
  }
}
