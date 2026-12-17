package expo.modules.phonecare

/** A package name and nothing else, so it can't be read as an option or a second command. */
private val PACKAGE = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")
const val BACKGROUND = "RUN_ANY_IN_BACKGROUND"
val APP_ACTIONS = setOf("stop", "freeze", "unfreeze", "limit", "unlimit", "remove", "restore")
val PERMISSION_ACTIONS = setOf("grant", "revoke")

/** The lines Ultron wants from what some commands print: Android's battery report alone can be megabytes. */
val WANTED = mapOf("memory" to Regex("proc,.*"), "battery" to Regex("\\d+,\\d+,l,(bt|pwi,uid|awl),.*"))

/**
 * Everything Ultron can do with Shizuku's access, and the exact command for it.
 * There is no way to run anything else. Null: not on the list.
 *
 * Clearing caches must never become `pm clear`, which erases an app's data, and
 * removing a built-in app keeps its data (-k) so that it can be put back.
 */
fun commandFor(action: String, app: String, user: Int, permission: String = ""): List<String>? {
  if (action in PERMISSION_ACTIONS != permission.isNotEmpty() || permission.isNotEmpty() && permission !in PERMISSIONS) return null
  if ((action in APP_ACTIONS || action in PERMISSION_ACTIONS) != app.isNotEmpty() || app.isNotEmpty() && !PACKAGE.matches(app)) return null
  val u = user.toString()
  return when (action) {
    "stop" -> listOf("am", "force-stop", "--user", u, app)
    "freeze" -> listOf("pm", "disable-user", "--user", u, app)
    "unfreeze" -> listOf("pm", "enable", "--user", u, app)
    "limit" -> listOf("cmd", "appops", "set", "--user", u, app, BACKGROUND, "ignore")
    "unlimit" -> listOf("cmd", "appops", "set", "--user", u, app, BACKGROUND, "allow")
    "limited" -> listOf("cmd", "appops", "query-op", "--user", u, BACKGROUND, "ignore")
    "remove" -> listOf("pm", "uninstall", "-k", "--user", u, app)
    "restore" -> listOf("cmd", "package", "install-existing", "--user", u, app)
    "grant", "revoke" -> listOf("pm", action, "--user", u, app, permission)
    // These only look. The second round of the first one covers four seconds.
    "processor" -> listOf("top", "-b", "-n", "2", "-d", "4", "-s", "3", "-m", "60", "-o", "PID,USER,%CPU,NAME")
    "processes" -> listOf("ps", "-A", "-o", "PID,USER")
    "memory" -> listOf("dumpsys", "-t", "60", "meminfo", "-c")
    "battery" -> listOf("dumpsys", "-t", "60", "batterystats", "-c")
    "clear_caches" -> listOf("pm", "trim-caches", Long.MAX_VALUE.toString())
    "wifi_on" -> listOf("svc", "wifi", "enable")
    "wifi_off" -> listOf("svc", "wifi", "disable")
    "bluetooth_on" -> listOf("svc", "bluetooth", "enable")
    "bluetooth_off" -> listOf("svc", "bluetooth", "disable")
    "mobile_data_on" -> listOf("svc", "data", "enable")
    "mobile_data_off" -> listOf("svc", "data", "disable")
    else -> null
  }
}
