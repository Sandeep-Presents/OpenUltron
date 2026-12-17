package expo.modules.phonecare

import android.app.ActivityManager
import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.location.LocationManager
import android.content.res.Resources
import android.content.res.Configuration
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.PermissionInfo
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.SystemClock
import android.os.storage.StorageManager
import android.provider.Settings
import android.provider.Telephony
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import android.webkit.WebView
import java.io.File

/**
 * Readings for the Phone care screen. A reading this phone doesn't give is left
 * out (null), never guessed: the idea is from ProcessLens (MIT), see NOTICE.
 */
class PhoneInfo(private val context: Context) {
  private val packages = context.packageManager
  private val CODE = Regex("[A-Za-z_]\\w*(\\.\\w+){2,}")
  val list = BuiltInList(File(context.filesDir, "built-in-apps"))

  fun usageAllowed(): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = if (Build.VERSION.SDK_INT >= 29) {
      ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return if (mode == AppOpsManager.MODE_DEFAULT) {
      context.checkSelfPermission(android.Manifest.permission.PACKAGE_USAGE_STATS) == PackageManager.PERMISSION_GRANTED
    } else {
      mode == AppOpsManager.MODE_ALLOWED
    }
  }

  fun filesAllowed(): Boolean =
    if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
    else context.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

  /** The phone's shared storage, and on Android 11 and later an SD card too. */
  fun roots() = if (Build.VERSION.SDK_INT >= 30) {
    (context.getSystemService(Context.STORAGE_SERVICE) as StorageManager).storageVolumes
      .filter { it.state == Environment.MEDIA_MOUNTED }
      .mapNotNull { it.directory }
  } else {
    @Suppress("DEPRECATION")
    listOf(Environment.getExternalStorageDirectory())
  }

  /** Every package, including ones removed with their data kept. */
  fun installed(): Set<String> = all(PackageManager.MATCH_UNINSTALLED_PACKAGES).mapTo(HashSet()) { it.packageName }

  private fun all(flags: Int = 0): List<ApplicationInfo> =
    if (Build.VERSION.SDK_INT >= 33) packages.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(flags.toLong()))
    else packages.getInstalledApplications(flags)

  fun overview(): Map<String, Any?> {
    val memory = ActivityManager.MemoryInfo()
    (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
    val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val temperature = battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
    return storage() + mapOf(
      "ramTotal" to memory.totalMem.toDouble(),
      "ramFree" to memory.availMem.toDouble(),
      "ramLow" to memory.lowMemory,
      "charging" to ((battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0),
      "batteryTemperature" to if (temperature > 0) temperature / 10.0 else null,
      "batteryHealth" to when (battery?.getIntExtra(BatteryManager.EXTRA_HEALTH, 0)) {
        BatteryManager.BATTERY_HEALTH_GOOD -> "good"
        BatteryManager.BATTERY_HEALTH_OVERHEAT -> "too hot"
        BatteryManager.BATTERY_HEALTH_DEAD -> "worn out"
        BatteryManager.BATTERY_HEALTH_COLD -> "too cold"
        BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "over voltage"
        else -> null
      },
      "batteryCycles" to if (Build.VERSION.SDK_INT >= 34) battery?.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1)?.takeIf { it > 0 } else null,
      "hot" to if (Build.VERSION.SDK_INT >= 29) {
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager).currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
      } else null,
      "saver" to (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode,
      "model" to if (Build.MODEL.startsWith(Build.MANUFACTURER, true)) Build.MODEL else "${Build.MANUFACTURER} ${Build.MODEL}",
      "android" to Build.VERSION.RELEASE,
      "securityPatch" to Build.VERSION.SECURITY_PATCH,
      "cores" to Runtime.getRuntime().availableProcessors(),
      "upHours" to SystemClock.elapsedRealtime() / 3600_000.0,
    )
  }

  private fun storage(): Map<String, Any?> {
    if (Build.VERSION.SDK_INT < 26) {
      val disk = StatFs(Environment.getDataDirectory().path)
      return mapOf("storageTotal" to disk.totalBytes.toDouble(), "storageFree" to disk.availableBytes.toDouble())
    }
    val stats = context.getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager
    val apps = if (usageAllowed()) runCatching { stats.queryStatsForUser(StorageManager.UUID_DEFAULT, Process.myUserHandle()) }.getOrNull() else null
    return mapOf(
      "storageTotal" to stats.getTotalBytes(StorageManager.UUID_DEFAULT).toDouble(),
      "storageFree" to stats.getFreeBytes(StorageManager.UUID_DEFAULT).toDouble(),
      // dataBytes already counts the cache.
      "appsSize" to apps?.let { (it.appBytes + it.dataBytes).toDouble() },
      "cacheSize" to apps?.cacheBytes?.toDouble(),
    )
  }

  /** The apps with an icon, and any other that the owner installed. Sizes need usage access and Android 8. */
  fun apps(sizes: Boolean): List<Map<String, Any?>> {
    val allowed = sizes && usageAllowed()
    val stats = if (allowed && Build.VERSION.SDK_INT >= 26) context.getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager else null
    val now = System.currentTimeMillis()
    val used = if (allowed) {
      (context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager).queryAndAggregateUsageStats(now - 365L * 24 * 3600 * 1000, now)
    } else emptyMap()
    // Frozen apps too, or they could never be found again to unfreeze.
    val launcher = packages.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PackageManager.MATCH_DISABLED_COMPONENTS)
      .mapTo(HashSet()) { it.activityInfo.packageName }
    val needed = needed() + CORE
    val known = list.get().orEmpty()
    val web = webView
    return all().mapNotNull { app ->
      val system = app.flags and ApplicationInfo.FLAG_SYSTEM != 0
      if (system && app.packageName !in launcher || app.packageName == context.packageName) return@mapNotNull null
      val frozen = frozen(app)
      if (system && !app.enabled && !frozen) return@mapNotNull null // the maker switched it off
      val size = stats?.let { s -> if (Build.VERSION.SDK_INT >= 26) runCatching { s.queryStatsForPackage(app.storageUuid, app.packageName, Process.myUserHandle()) }.getOrNull() else null }
      mapOf(
        "id" to app.packageName,
        "name" to app.loadLabel(packages).toString(),
        "system" to system,
        "opens" to (app.enabled && app.packageName in launcher),
        "frozen" to frozen,
        "stoppable" to (app.packageName !in needed),
        "freezable" to ((!system || app.packageName in known) && app.packageName !in needed && app.packageName != web),
        "size" to size?.let { if (Build.VERSION.SDK_INT >= 26) (it.appBytes + it.dataBytes).toDouble() else null },
        "cache" to size?.let { if (Build.VERSION.SDK_INT >= 26) it.cacheBytes.toDouble() else null },
        "lastUsed" to used[app.packageName]?.lastTimeUsed?.takeIf { it > 0 }?.toDouble(),
        "installedAt" to runCatching { packages.getPackageInfo(app.packageName, 0).firstInstallTime.toDouble() }.getOrNull(),
      )
    }
  }

  /** Switched off by a person, here or in Android's settings; not by the phone's maker. */
  private fun frozen(app: ApplicationInfo) = !app.enabled &&
    runCatching { packages.getApplicationEnabledSetting(app.packageName) }.getOrNull() == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER

  /** The apps for calls and text messages. */
  private fun talking() = setOfNotNull(
    runCatching { (context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager).defaultDialerPackage }.getOrNull(),
    runCatching { Telephony.Sms.getDefaultSmsPackage(context) }.getOrNull(),
  )

  /** Shows web pages inside other apps: Chrome on some phones. It may be stopped, but not switched off. */
  private val webView get() = if (Build.VERSION.SDK_INT >= 26) runCatching { WebView.getCurrentWebViewPackage()?.packageName }.getOrNull() else null

  /** Apps the phone or its owner can't do without right now: never stopped, frozen or limited. */
  private fun needed(): Set<String> {
    val home = packages.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    val secure = { key: String -> Settings.Secure.getString(context.contentResolver, key).orEmpty() }
    return setOfNotNull(
      context.packageName, SHIZUKU, home,
      secure(Settings.Secure.DEFAULT_INPUT_METHOD).substringBefore('/'),
      // Ultron's own ears and voice.
      secure("voice_recognition_service").substringBefore('/'), secure(Settings.Secure.TTS_DEFAULT_SYNTH),
    ) + talking() + secure(Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).split(':').map { it.substringBefore('/') } +
      (context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager).activeAdmins.orEmpty().map { it.packageName }
  }

  /** Also an app that was removed from this phone but can be put back. */
  private fun app(id: String): ApplicationInfo? = runCatching { packages.getApplicationInfo(id, PackageManager.MATCH_UNINSTALLED_PACKAGES) }.getOrNull()
  private val ApplicationInfo.here get() = flags and ApplicationInfo.FLAG_INSTALLED != 0
  private val ApplicationInfo.system get() = flags and ApplicationInfo.FLAG_SYSTEM != 0

  /** Why Ultron leaves this app alone, or null when it may go ahead. */
  fun refusal(id: String, action: String): String? {
    val app = app(id) ?: return "That app isn't on this phone."
    if (action == "restore") return if (app.system) null else "That app has to be installed again."
    if (!app.here) return "That app isn't on this phone."
    if (action == "unfreeze" || action == "unlimit" || action == "grant") return null
    val name = name(id)
    return when {
      // Taking a permission away is fine for a keyboard or a home screen; calls would stop working.
      id in CORE || id in (if (action == "revoke") talking() + context.packageName + SHIZUKU else needed()) -> "Your phone needs $name right now, so I leave it alone."
      (action == "freeze" || action == "remove") && id == webView -> "Other apps show web pages with $name, so I leave it on."
      action == "remove" && !app.system -> "You installed $name yourself, so uninstall it instead."
      action == "stop" || action == "revoke" || !app.system -> null
      else -> whyNot(list.get()?.get(id), action, name) { other -> app(other)?.takeIf { it.here && it.enabled }?.let { name(other) } }
    }
  }

  /** Why this app keeps its internet, or null. Apps that share an identity are blocked together, so each one counts. */
  fun keepsInternet(id: String): String? {
    val app = app(id)?.takeIf { it.here } ?: return "That app isn't on this phone."
    val together = packages.getPackagesForUid(app.uid).orEmpty().toSet() + id
    val needed = app.uid % 100_000 < Process.FIRST_APPLICATION_UID || together.any { it in CORE || it == context.packageName || it == SHIZUKU }
    return if (needed) "Your phone needs ${name(id)} online, so I leave it alone." else null
  }

  /** The built-in apps the list clears, and every one that was switched off or removed, so it can come back. */
  fun builtIn(): List<Map<String, Any?>> {
    val known = list.get().orEmpty()
    val needed = needed() + CORE
    return all(PackageManager.MATCH_UNINSTALLED_PACKAGES).mapNotNull { app ->
      val id = app.packageName
      val frozen = frozen(app)
      // Not themes and overlays, which are no apps, nor what the maker switched off.
      if (!app.system || app.flags and ApplicationInfo.FLAG_HAS_CODE == 0 || ".auto_generated_rro_" in id || app.here && !app.enabled && !frozen) return@mapNotNull null
      if (id in CORE && app.here) return@mapNotNull null // Android itself keeps one WebView switched off, for example
      val off = !app.here || frozen
      val entry = known[id]
      if (!off && (entry == null || id in needed)) return@mapNotNull null
      mapOf(
        "id" to id,
        "name" to name(id),
        "state" to if (!app.here) "removed" else if (frozen) "frozen" else "on",
        "safe" to (entry?.rating == SAFE),
        "about" to entry?.about.orEmpty(),
        "removable" to (app.here && Build.VERSION.SDK_INT >= 28 && refusal(id, "remove") == null),
        "why" to if (off) null else refusal(id, "freeze"),
      )
    }
  }

  /** What an app may use, by [PERMISSION_GROUPS]: what it has of each, and what switching it on would give. */
  fun permissions(id: String): List<Map<String, Any>> {
    val info = runCatching { packages.getPackageInfo(id, PackageManager.GET_PERMISSIONS) }.getOrNull() ?: throw CareException("That app isn't on this phone.")
    val target = info.applicationInfo?.targetSdkVersion ?: 0
    if (target < 23) return emptyList() // made before Android 6: it can't be told no
    // Android 13 replaced these by one for pictures, one for videos and one for sound.
    val old = if (Build.VERSION.SDK_INT >= 33 && target >= 33) setOf("android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE") else emptySet()
    val asked = info.requestedPermissions.orEmpty().filter { it !in old && asksOwner(it) }
    val has = granted(info)
    return PERMISSION_GROUPS.mapNotNull { (group, names) ->
      val some = names.filter { it in asked }
      if (toGive(some).isEmpty()) null else mapOf("group" to group, "has" to some.filter { it in has }, "give" to toGive(some))
    }
  }

  /** Only what this Android version asks the owner about: it knows fewer or other permissions than the list. */
  @Suppress("DEPRECATION")
  private fun asksOwner(permission: String) = runCatching {
    packages.getPermissionInfo(permission, 0).protectionLevel and PermissionInfo.PROTECTION_MASK_BASE == PermissionInfo.PROTECTION_DANGEROUS
  }.getOrDefault(false)

  private fun granted(info: PackageInfo): Set<String> {
    val flags = info.requestedPermissionsFlags ?: return emptySet()
    return info.requestedPermissions.orEmpty().filterIndexed { i, _ -> flags[i] and PackageInfo.REQUESTED_PERMISSION_GRANTED != 0 }.toSet()
  }
  fun granted(id: String): Set<String> = granted(packages.getPackageInfo(id, PackageManager.GET_PERMISSIONS))

  /** The names of the apps that may use something, without the phone's own hidden parts. */
  fun holders(group: String): List<String> {
    val names = PERMISSION_GROUPS[group] ?: throw CareException("I don't know that permission.")
    return packages.getPackagesHoldingPermissions(names.toTypedArray(), 0).mapNotNull { it.applicationInfo }
      .filter { it.packageName != context.packageName && it.enabled && packages.getLaunchIntentForPackage(it.packageName) != null }
      .map { it.loadLabel(packages).toString() }.distinct().sortedBy { it.lowercase() }
  }

  /** Who uses the most of the processor (percent of all of it), memory (bytes) or battery (percent of what was used). */
  suspend fun using(what: String, control: Control): Map<String, Any?> {
    val me = Process.myUid() / 100_000
    val owner = { name: String, process: String -> appOf(name, process, me) { app(it)?.takeIf { a -> a.here }?.uid } }
    val unclear = { throw CareException("Your phone doesn't tell me that.") }
    val uses = mutableListOf<Use>()
    var busy: Double? = null
    var on: Double? = null
    val limited: String
    when (what) {
      "processor" -> {
        val said = control.read("limited", "processor")
        limited = said[0]
        val load = processor(said[1], owner) ?: unclear()
        // Ultron and its helper are busy with this very question, so they are left out.
        val measuring = (load.apps[SHELL] ?: 0.0) + (load.apps[Process.myUid()] ?: 0.0)
        val apps = load.apps.filterKeys { it != ANDROID && it != SHELL && it != Process.myUid() }
        busy = maxOf(load.busy - measuring, apps.values.sum())
        apps.mapTo(uses) { (uid, use) -> Use(uid, use) }
        uses += Use(ANDROID, busy - apps.values.sum())
      }
      "memory" -> {
        val said = control.read("limited", "processes", "memory")
        limited = said[0]
        val apps = memory(said[1], said[2], owner) ?: unclear()
        apps.mapTo(uses) { (uid, held) -> Use(uid, held.all, ready = held.ready) }
      }
      "battery" -> {
        val said = control.read("limited", "battery")
        limited = said[0]
        val drain = battery(said[1], me) ?: unclear()
        on = drain.on
        drain.apps.mapTo(uses) { (uid, d) -> Use(uid, d.share, awake = d.awake) }
      }
      else -> throw CareException("I can't do that.")
    }
    val held = ids(limited)
    val apps = uses.groupBy { (it.uid to packageOf(it.uid)).let { (uid, id) -> if (id != null) id to name(id) else "" to if (uid == ANDROID || uid == SHELL) "Android itself" else "Removed apps" } }
      .map { (app, some) -> app to Use(0, some.sumOf { it.value }, some.sumOf { it.ready }, some.maxOf { it.awake }) }
      .filter { (_, use) -> if (what == "memory") use.value >= 1e6 else use.value >= 0.5 || use.awake >= 600_000 }
      .sortedByDescending { (_, use) -> use.value }.take(30)
    return mapOf("busy" to busy, "on" to on, "apps" to apps.map { (app, use) ->
      val (id, name) = app
      mapOf(
        "id" to id, "name" to name,
        "value" to use.value, "ready" to use.ready, "awake" to use.awake,
        "limited" to (id in held),
        "stoppable" to (id.isNotEmpty() && refusal(id, "stop") == null),
        "limitable" to (id.isNotEmpty() && refusal(id, "limit") == null),
      )
    })
  }
  /** Apps that share an identity are counted as one: the one with an icon, if any. Null for Android itself, and for an app that is gone. */
  private fun packageOf(uid: Int) = if (uid == ANDROID || uid == SHELL) null else
    packages.getPackagesForUid(uid)?.minWithOrNull(compareBy({ packages.getLaunchIntentForPackage(it) == null }, { it.length }, { it }))
  private class Use(val uid: Int, val value: Double, val ready: Double = 0.0, val awake: Double = 0.0)

  /** Parts of Android without a name of their own give a piece of code instead: then the package says more. */
  fun name(id: String) = app(id)?.loadLabel(packages)?.toString()?.takeIf { it.isNotBlank() && !CODE.matches(it) } ?: id

  /** Really free on the disk. Android's own figure in storage() counts caches as free already. */
  fun free() = StatFs(Environment.getDataDirectory().path).availableBytes

  /** Is it so now? Null when this phone doesn't tell. */
  fun isDone(action: String, id: String): Boolean? {
    val app = { packages.getApplicationInfo(id, 0) }
    val global = { key: String -> Settings.Global.getInt(context.contentResolver, key) }
    return runCatching {
      when (action) {
        "freeze" -> !app().enabled
        "unfreeze" -> app().enabled
        "remove" -> app(id)?.here != true
        "restore" -> app(id)?.here == true
        "stop" -> app().flags and ApplicationInfo.FLAG_STOPPED != 0
        // 2 is "on although in aeroplane mode", 3 is "off because of it".
        "wifi_on" -> global(Settings.Global.WIFI_ON) in 1..2
        "wifi_off" -> global(Settings.Global.WIFI_ON) !in 1..2
        "bluetooth_on" -> global(Settings.Global.BLUETOOTH_ON) in 1..2
        "bluetooth_off" -> global(Settings.Global.BLUETOOTH_ON) !in 1..2
        "mobile_data_on" -> dataOn()
        "mobile_data_off" -> !dataOn()
        "location_on" -> locationOn()
        "location_off" -> !locationOn()
        "airplane_mode_on" -> global(Settings.Global.AIRPLANE_MODE_ON) == 1
        "airplane_mode_off" -> global(Settings.Global.AIRPLANE_MODE_ON) == 0
        "battery_saver_on" -> saving()
        "battery_saver_off" -> !saving()
        "dark_mode_on" -> dark()
        "dark_mode_off" -> !dark()
        else -> null
      }
    }.getOrNull()
  }

  @Suppress("DEPRECATION")
  private fun locationOn() = if (Build.VERSION.SDK_INT >= 28) (context.getSystemService(Context.LOCATION_SERVICE) as LocationManager).isLocationEnabled
    else Settings.Secure.getInt(context.contentResolver, Settings.Secure.LOCATION_MODE) != Settings.Secure.LOCATION_MODE_OFF
  private fun saving() = (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode
  private fun dark() = Resources.getSystem().configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
  private fun dataOn() =
    if (Build.VERSION.SDK_INT >= 26) (context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager).isDataEnabled
    else Settings.Global.getInt(context.contentResolver, "mobile_data") == 1
}
