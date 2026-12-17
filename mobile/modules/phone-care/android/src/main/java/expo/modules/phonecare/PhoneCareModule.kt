package expo.modules.phonecare

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.media.MediaScannerConnection
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.storage.StorageManager
import android.provider.AlarmClock
import android.provider.Settings
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CancellationException

private const val CLEAR_CACHES = 7301
private const val BLOCK = 7303
private val PAGES = setOf(Intent.ACTION_POWER_USAGE_SUMMARY, AlarmClock.ACTION_SET_ALARM, AlarmClock.ACTION_SET_TIMER, "com.android.settings.TTS_SETTINGS")
private const val MARK = ":settings:fragment_args_key"
private const val SHOWN = 300 // per category; the totals count everything

class CareException(message: String) : CodedException(message)

/**
 * See what fills the phone and clean it. JavaScript can only name files by their
 * number in the last scan, and packages that are installed; never a path.
 */
class PhoneCareModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw CareException("The app is not ready yet.")
  private val info by lazy { PhoneInfo(context) }
  private val trash get() = Trash(info.roots())
  private val control by lazy { Control(context) }
  private val player by lazy { Player(context) }
  private val hands by lazy { Hands(context) }
  private val voice by lazy { Voice(context) }
  private val history by lazy { History(File(context.filesDir, "phone-care-history")) }

  private val files = Mutex() // one scan or move at a time
  @Volatile private var cancelled = false
  @Volatile private var last: Scan? = null
  private var clearing: Promise? = null
  @Volatile private var work: Work? = null // while Ultron uses other apps for the owner
  private var asking: CompletableDeferred<Boolean>? = null // Android's question about the internet block

  override fun definition() = ModuleDefinition {
    Name("PhoneCare")
    Events("onScan", "onReach", "onBubble", "onHands")

    AsyncFunction("access") { mapOf("usage" to info.usageAllowed(), "files" to info.filesAllowed()) }

    AsyncFunction("openAccess") { what: String ->
      val own = Uri.parse("package:${context.packageName}")
      val pages = when (what) {
        "usage" -> listOf(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, own), Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        "files" -> if (Build.VERSION.SDK_INT >= 30) {
          listOf(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, own), Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
        } else emptyList()
        else -> emptyList()
      } + Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, own)
      for (page in pages) {
        try {
          open(page)
          return@AsyncFunction
        } catch (_: ActivityNotFoundException) {
          // this phone lacks that page
        }
      }
      throw CareException("Your phone has no such settings page.")
    }

    AsyncFunction("overview") Coroutine { -> withContext(Dispatchers.IO) { info.overview() } }
    /** With *sizes*, also how big each app is and when it was last used: slower. */
    AsyncFunction("apps") Coroutine { sizes: Boolean -> withContext(Dispatchers.IO) { info.apps(sizes) } }

    AsyncFunction("scan") Coroutine { ->
      cancelled = true // a newer scan replaces one that is still running
      files.withLock {
        withContext(Dispatchers.IO) {
          if (!info.filesAllowed()) throw CareException("I'm not allowed to see your files yet.")
          cancelled = false
          var told = 0L
          val scan = try {
            Scanner(info.roots(), info.installed(), cancelled = { cancelled }) { count, stage ->
              val now = SystemClock.elapsedRealtime()
              if (now - told > 250 || stage != "looking") {
                told = now
                sendEvent("onScan", mapOf("files" to count, "stage" to stage))
              }
            }.run()
          } catch (_: CancellationException) {
            throw CareException("Stopped.")
          }
          last = scan
          describe(scan)
        }
      }
    }
    AsyncFunction("cancelScan") { cancelled = true }

    AsyncFunction("discard") Coroutine { ids: List<Int> ->
      files.withLock {
        withContext(Dispatchers.IO) {
          val scan = last ?: throw CareException("Scan again first.")
          val (moved, bytes, failed) = discard(scan, ids, trash, info.installed())
          val gone = ids.distinct().filter { it !in failed }.mapNotNull { scan.get(it)?.file }
          tellGallery(gone.map { it.path })
          history.add("moved", gone.map { it.name }, bytes)
          mapOf(
            "moved" to moved,
            "bytes" to bytes.toDouble(),
            "failed" to failed.map { (id, why) -> mapOf("id" to id, "name" to (scan.get(id)?.file?.name ?: ""), "why" to why) },
          )
        }
      }
    }

    AsyncFunction("trash") Coroutine { ->
      files.withLock {
        withContext(Dispatchers.IO) {
          if (!info.filesAllowed()) return@withContext emptyList()
          val old = trash.deleteOlderThan(Trash.DAYS)
          history.add("deleted", old.map { it.original.name }, old.sumOf { it.size })
          trash.list().map {
            mapOf("id" to it.id, "name" to it.original.name, "folder" to folder(it.root, it.original), "size" to it.size.toDouble(), "at" to it.at.toDouble())
          }
        }
      }
    }
    AsyncFunction("restore") Coroutine { ids: List<String> ->
      files.withLock {
        withContext(Dispatchers.IO) {
          val sizes = trash.list().associate { it.id to it.size }
          val put = ids.mapNotNull { id -> runCatching { id to trash.restore(id) }.getOrNull() }
          val back = put.map { it.second }
          tellGallery(back.map { it.path })
          history.add("restored", back.map { it.name }, put.sumOf { sizes[it.first] ?: 0 })
          back.size
        }
      }
    }
    AsyncFunction("deleteForever") Coroutine { ids: List<String> ->
      files.withLock {
        withContext(Dispatchers.IO) {
          val gone = trash.list().filter { it.id in ids && runCatching { trash.delete(it.id) }.isSuccess }
          val bytes = gone.sumOf { it.size }
          history.add("deleted", gone.map { it.original.name }, bytes)
          bytes.toDouble()
        }
      }
    }

    AsyncFunction("history") Coroutine { ->
      withContext(Dispatchers.IO) {
        history.list().map {
          val permissions = it[5].split(',').filter { p -> p in PERMISSIONS }
          mapOf(
            "at" to it[0].toDouble(), "what" to it[1], "bytes" to it[2].toDouble(), "names" to it[3], "app" to it[4],
            "permissions" to permissions, "group" to PERMISSION_GROUPS.entries.firstOrNull { (_, names) -> permissions.any { p -> p in names } }?.key,
          )
        }
      }
    }

    /** Android shows its own "uninstall?" question. */
    AsyncFunction("uninstall") { id: String ->
      if (id == context.packageName) throw CareException("I can't uninstall myself. Use your phone's settings.")
      val app = context.packageManager.getApplicationInfo(id, 0) // throws when it isn't there
      open(Intent(Intent.ACTION_DELETE, Uri.parse("package:$id")))
      history.add("uninstall", listOf(app.loadLabel(context.packageManager).toString()), 0)
    }
    AsyncFunction("openAppInfo") { id: String -> open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$id"))) }

    /** Android's own question, then it empties every app's cache in shared storage. True when it did. */
    AsyncFunction("hand") { action: String, id: String, url: String, query: String -> player.hand(action, id, url, query) }
    AsyncFunction("play") Coroutine { action: String, id: String, url: String, query: String -> player.play(action, id, url, query) }
    AsyncFunction("mediaKey") Coroutine { key: String -> player.key(key) }
    AsyncFunction("volume") { percent: Int -> player.volume(percent) }
    /** Says it, and tells how that went: "said", "stopped", "muted", "none" or "failed". */
    AsyncFunction("say") Coroutine { text: String, hindi: Boolean -> withContext(Dispatchers.Default) { voice.say(text, hindi) } }
    AsyncFunction("hush") { voice.hush() }

    AsyncFunction("clearCaches") { promise: Promise ->
      if (Build.VERSION.SDK_INT < 30) throw CareException("This needs Android 11 or newer.")
      if (!info.filesAllowed()) throw CareException("I'm not allowed to do that yet.")
      clearing?.resolve(false)
      clearing = promise
      try {
        appContext.throwingActivity.startActivityForResult(Intent(StorageManager.ACTION_CLEAR_APP_CACHE), CLEAR_CACHES)
      } catch (_: ActivityNotFoundException) {
        clearing = null
        throw CareException("This phone can't do that.")
      }
    }
    AsyncFunction("controlState") { control.state() }
    AsyncFunction("askControl") Coroutine { -> control.ask() }
    AsyncFunction("openShizuku") {
      open(context.packageManager.getLaunchIntentForPackage(SHIZUKU) ?: throw CareException("Shizuku isn't installed."))
    }
    /** The apps that may not run in the background. */
    AsyncFunction("limited") Coroutine { -> limited() }

    /**
     * One action from the fixed list in Actions.kt. Android says "success" even for
     * an app that isn't there, so what really happened is looked up afterwards.
     */
    AsyncFunction("control") Coroutine { action: String, app: String ->
      withContext(Dispatchers.IO) {
        val flip = action.substringBeforeLast('_').takeIf { it in Hands.FLIPS }
        if (flip == null && commandFor(action, app, 0) == null) throw CareException("I can't do that.")
        if (app.isNotEmpty()) info.refusal(app, action)?.let { throw CareException(it) }
        if ((action.endsWith("limit") || action == "remove" || action == "restore") && Build.VERSION.SDK_INT < 28) throw CareException("This needs Android 9 or newer.")
        val before = info.free()
        when {
          control.state() == "ready" && commandFor(action, app, 0) != null -> control.run(action, app)
          flip == "flashlight" -> hands.torch(action.endsWith("_on"))
          flip != null -> if (!hands.direct(flip, action.endsWith("_on"))) hands.returning { hands.flip(flip, action.endsWith("_on")) { info.isDone(action, app) } }
          action == "stop" -> hands.returning { if (!hands.stop(app)) throw CareException("I couldn't find the stop button for ${info.name(app)}.") }
          else -> control.run(action, app)
        }
        var done = info.isDone(action, app)
        for (i in 1..40) {
          if (done != false) break
          delay(250)
          done = info.isDone(action, app)
        }
        if (action.endsWith("limit")) done = (app in limited()) == (action == "limit")
        if (done == false) throw CareException(if (action == "stop") "${info.name(app)} started again by itself." else "Your phone didn't do it.")
        val freed = if (action == "clear_caches") maxOf(0L, info.free() - before) else 0L
        if (app.isNotEmpty() || action == "clear_caches") history.add(action, listOf(if (app.isEmpty()) "All apps" else info.name(app)), freed, app = app)
        mapOf("freed" to freed.toDouble())
      }
    }

    /** "processor", "memory" or "battery": who uses it. Takes a few seconds. */
    AsyncFunction("using") Coroutine { what: String ->
      withContext(Dispatchers.IO) {
        if (Build.VERSION.SDK_INT < 28) throw CareException("This needs Android 9 or newer.")
        info.using(what, control)
      }
    }

    // -- Ultron's own way into other apps, see Reach.kt

    /** "on", "off" or "starting". */
    AsyncFunction("reach") { Reach.state(context) }
    /** Android's page with the switch. Only the owner can flip it. */
    AsyncFunction("openReach") {
      val own = ComponentName(context, Reach::class.java).flattenToString()
      // The second part makes Android scroll to Ultron and mark it.
      open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).putExtra(MARK, own).putExtra(":settings:show_fragment_args", Bundle().apply { putString(MARK, own) }))
    }
    /** What the button and its card show over other apps, as JSON: front, phase, status, heard, text, question. */
    AsyncFunction("show") { what: String -> Bubble.show(JSONObject(what)) }
    AsyncFunction("bubbleShown") { Bubble.shown(context) }
    AsyncFunction("showBubble") { on: Boolean -> Bubble.setShown(context, on) }
    /** "Hey Ultron": is it on, also with the screen off, and what it does now. See Wake.kt. */
    AsyncFunction("wake") { mapOf("on" to Wake.on(context), "screenOff" to Wake.screenOff(context), "state" to Wake.state(context)) }
    AsyncFunction("setWake") { on: Boolean, screenOff: Boolean ->
      if (Build.VERSION.SDK_INT < 29) throw CareException("This needs Android 10 or newer.")
      Wake.set(context, on, screenOff)
      Wake.sync(context)
    }
    AsyncFunction("locked") { Reach.live?.locked() ?: false }
    /** Wait until the owner unlocks the phone. False when they don't. */
    AsyncFunction("unlocked") Coroutine { seconds: Int ->
      val reach = Reach.live ?: return@Coroutine true
      withContext(Dispatchers.Main) { reach.light() }
      for (i in 1..seconds * 4) {
        if (!reach.locked()) break
        delay(250)
      }
      !reach.locked()
    }
    /** From now on, what the owner does there comes as onBubble. Gives what they did while Ultron was closed. */
    AsyncFunction("hearBubble") { on: Boolean ->
      Bubble.listener = if (!on) null else { what, text -> sendEvent("onBubble", mapOf("what" to what, "text" to text)) }
      if (!on) Bubble.show(JSONObject())
      Bubble.waiting.takeIf { on }?.let { mapOf("what" to it.first, "text" to it.second) }.also { if (on) Bubble.waiting = null }
    }
    /** One of Android's settings pages, or an alarm or timer for the clock app. */
    AsyncFunction("openPage") { action: String, extras: Map<String, Any?> ->
      if (!action.startsWith("android.settings.") && action !in PAGES) throw SecurityException("Not on the list")
      val page = Intent(action)
      for ((key, value) in extras) when (value) {
        is Number -> page.putExtra(key, value.toInt())
        is Boolean -> page.putExtra(key, value)
        is String -> page.putExtra(key, value)
      }
      open(page)
    }
    /** Android asks the owner something for Ultron. From Android 14 on, the service can't see that by itself. */
    AsyncFunction("asking") { on: Boolean ->
      val reach = Reach.live ?: return@AsyncFunction
      reach.bubble.asked = on
      // A question the owner left open earlier is still on top of Ultron's own page, and blocks a new one.
      if (on) reach.start(reach.packageName)
    }.runOnQueue(Queues.MAIN)
    /** Is it so already? *action*: such as "wifi_on". Null when that can't be told. */
    AsyncFunction("isDone") { action: String -> info.isDone(action, "") }
    /** Back behind the app the owner was in. */
    AsyncFunction("behind") { appContext.currentActivity?.moveTaskToBack(true) ?: false }.runOnQueue(Queues.MAIN)
    /** The name of the app in front, or ''. */
    AsyncFunction("front") { Reach.live?.frontApp()?.takeIf { it.isNotEmpty() && it != context.packageName }?.let { info.name(it) }.orEmpty() }
    /** A button of the phone itself. */
    AsyncFunction("press") Coroutine { button: String -> withContext(Dispatchers.IO) { pressed(button) } }

    /** Start using other apps for the owner: one task. */
    AsyncFunction("screenStart") {
      if (Build.VERSION.SDK_INT < 28) throw CareException("This needs Android 9 or newer.")
      work?.end()
      work = Work(Reach.needed())
    }
    /** One step. The answer is JSON, see Work.kt. Nothing happens any more once the task has ended. */
    AsyncFunction("screenStep") Coroutine { action: String, number: Int, text: String, agreed: Boolean ->
      withContext(Dispatchers.IO) {
        val said = (work ?: throw CareException("Stopped.")).step(action, number, text, agreed)
        if (action == "allow" && said.getString("state") == "ok") history.add("used", listOf(said.getString("name")), 0)
        if (said.getBoolean("acted") && said.getString("agreed").isNotEmpty()) history.add("pressed", listOf("“${said.getString("agreed")}”"), 0)
        said.toString()
      }
    }
    AsyncFunction("screenEnd") {
      work?.end()
      work = null
      Hands.cancelled = true
    }

    /** Empty the caches of these apps, one after another, on Android's own pages. Tells how many it did. */
    AsyncFunction("clearCachesOf") Coroutine { ids: List<String> ->
      withContext(Dispatchers.IO) {
        val here = ids.filter { it in info.installed() }
        val before = info.free()
        var done = 0
        hands.returning {
          for ((i, id) in here.withIndex()) {
            sendEvent("onHands", mapOf("name" to info.name(id), "at" to i + 1, "of" to here.size))
            if (hands.clearCache(id)) done++
          }
        }
        val freed = maxOf(0L, info.free() - before)
        if (done > 0) history.add("clear_caches", listOf("$done apps"), freed)
        mapOf("done" to done, "freed" to freed.toDouble())
      }
    }

    /**
     * Keeps timers and answers coming while Ultron works behind another app: React Native
     * stops them otherwise. It ends with the JavaScript task "UltronBusy".
     */
    AsyncFunction("busy") {
      val react = appContext.reactContext as ReactContext
      HeadlessJsTaskContext.getInstance(react).startTask(HeadlessJsTaskConfig("UltronBusy", Arguments.createMap(), 0, true))
    }.runOnQueue(Queues.MAIN)

    /** Built-in apps that can go, and the ones that went. *known* is false until the list was fetched. */
    AsyncFunction("builtIn") Coroutine { -> withContext(Dispatchers.IO) { mapOf("known" to (info.list.get() != null), "apps" to info.builtIn()) } }
    AsyncFunction("fetchBuiltIn") Coroutine { -> withContext(Dispatchers.IO) { info.list.fetch(info.installed()) } }

    AsyncFunction("permissions") Coroutine { id: String -> withContext(Dispatchers.IO) { info.permissions(id) } }
    AsyncFunction("holders") Coroutine { group: String -> withContext(Dispatchers.IO) { info.holders(group) } }
    AsyncFunction("permit") Coroutine { id: String, names: List<String>, allow: Boolean -> withContext(Dispatchers.IO) { permit(id, names.toSet(), allow) } }
    AsyncFunction("blocks") Coroutine { -> withContext(Dispatchers.IO) { blocks() } }
    /** Take an app off the internet, or let it back on. With no app, switches blocking on again after Android switched it off. */
    AsyncFunction("block") Coroutine { id: String, on: Boolean -> withContext(Dispatchers.IO) { block(id, on) } }

    OnActivityResult { _, result ->
      if (result.requestCode == BLOCK) asking?.complete(result.resultCode == Activity.RESULT_OK)
      if (result.requestCode == CLEAR_CACHES) {
        clearing?.resolve(result.resultCode == Activity.RESULT_OK)
        clearing = null
      }
    }
    // "Force stop" ends the block and its checks, so opening Ultron puts it back.
    OnCreate {
      appContext.reactContext?.let { putBack(it) {} }
      Reach.changed = { sendEvent("onReach", emptyMap<String, Any>()) }
    }
    OnActivityEntersForeground { appContext.reactContext?.let { if (Build.VERSION.SDK_INT >= 29) Wake.sync(it) } }
    OnDestroy {
      cancelled = true
      voice.hush()
      voice.close()
      work?.end()
      work = null
      Bubble.listener = null
      Reach.changed = null
      Bubble.show(JSONObject())
    }
  }

  private fun pressed(button: String) {
    val reach = Reach.needed()
    val action = when (button) {
      "home" -> AccessibilityService.GLOBAL_ACTION_HOME
      "back" -> AccessibilityService.GLOBAL_ACTION_BACK
      "recent_apps" -> AccessibilityService.GLOBAL_ACTION_RECENTS
      "notifications" -> AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS
      "quick_settings" -> AccessibilityService.GLOBAL_ACTION_QUICK_SETTINGS
      "lock" -> if (Build.VERSION.SDK_INT >= 28) AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN else null
      "screenshot" -> if (Build.VERSION.SDK_INT >= 28) AccessibilityService.GLOBAL_ACTION_TAKE_SCREENSHOT else null
      "scroll_down", "scroll_up" -> return scroll(reach, button == "scroll_down")
      else -> throw SecurityException("Not on the list")
    } ?: throw CareException("This phone is too old for that.")
    // Ultron's own button stays out of the picture.
    if (button == "screenshot") reach.bubble.remove().also { Thread.sleep(400) }
    val done = reach.performGlobalAction(action)
    if (button == "screenshot") Thread.sleep(1_000).also { reach.bubble.draw() }
    if (!done) throw CareException("Your phone didn't do it.")
  }

  /** The page in front moves. Nothing on it is read. */
  private fun scroll(reach: Reach, down: Boolean) {
    val way = if (down) AccessibilityAction.ACTION_SCROLL_FORWARD else AccessibilityAction.ACTION_SCROLL_BACKWARD
    val lists = ArrayList<AccessibilityNodeInfo>()
    fun walk(n: AccessibilityNodeInfo, depth: Int) {
      if (n.isVisibleToUser && n.isScrollable && way in n.actionList && n.className?.contains(Regex("Horizontal|Pager|SeekBar")) != true) lists += n
      if (depth < 40) for (i in 0 until n.childCount) n.getChild(i)?.let { walk(it, depth + 1) }
    }
    reach.front()?.let { walk(it, 0) }
    val high = { n: AccessibilityNodeInfo -> Rect().also { n.getBoundsInScreen(it) }.height() }
    if (lists.sortedByDescending(high).none { it.performAction(way.id) }) throw CareException(if (down) "This is the end of the page." else "This is the top of the page.")
  }

  private suspend fun limited() = ids(control.run("limited"))

  /** Give or take away. What really changed is written down, so it can be undone exactly. */
  private suspend fun permit(id: String, names: Set<String>, allow: Boolean) {
    val action = if (allow) "grant" else "revoke"
    if (names.isEmpty() || names.any { commandFor(action, id, 0, it) == null }) throw CareException("I can't do that.")
    info.refusal(id, action)?.let { throw CareException(it) }
    val before = info.granted(id)
    try {
      control.run(action, id, PERMISSIONS.filter { it in names })
    } finally {
      val after = info.granted(id)
      val changed = names.filter { it in before != it in after }
      if (changed.isNotEmpty()) history.add(action, listOf(info.name(id)), 0, app = id, permissions = changed)
    }
    val has = info.granted(id)
    if (names.any { it in has != allow }) throw CareException("Your phone didn't do it.")
  }

  private fun blocks(): Map<String, Any> {
    val on = blocking() != 0
    val here = info.installed()
    return mapOf(
      "apps" to BlockList(context).apps().filter { it in here }, "on" to on, "otherVpn" to otherVpn(context),
      "asks" to mustAsk(context),
    )
  }

  private suspend fun block(id: String, on: Boolean) {
    val list = BlockList(context)
    if (id.isNotEmpty() && on) info.keepsInternet(id)?.let { throw CareException(it) }
    val here = info.installed()
    val apps = list.apps().filter { it in here }.toSet()
    val next = if (id.isEmpty()) apps else if (on) apps + id else apps - id
    // Letting one app back on must not switch on what Android or the owner switched off.
    val wanted = next.isNotEmpty() && (on || list.wanted())
    if (wanted) mayBlock()
    list.save(wanted, next)
    val before = blocking()
    if (wanted || before != 0) context.startService(Intent(context, NetBlock::class.java))
    // The old block stays until the new one is there, so wait for another one, not for any.
    val done = { blocking().let { if (wanted) it != 0 && it != before else it == 0 } }
    for (i in 1..40) {
      if (done()) break
      delay(150)
    }
    if (!done()) throw CareException("Your phone didn't do it.")
    if (wanted) forgetItWasOff(context)
    if (id.isNotEmpty()) history.add(if (on) "block" else "unblock", listOf(info.name(id)), 0, app = id)
  }

  /** Android asks the owner once, and again after another VPN was used. */
  private suspend fun mayBlock() {
    val question = VpnService.prepare(context) ?: return
    asking?.complete(false)
    val answer = CompletableDeferred<Boolean>()
    asking = answer
    withContext(Dispatchers.Main) { appContext.throwingActivity.startActivityForResult(question, BLOCK) }
    if (!answer.await()) throw CareException("Android didn't allow it, so nothing is blocked.")
  }

  private fun open(page: Intent) {
    val activity = appContext.currentActivity
    // From Ultron's button over another app, the page opens by itself, without Ultron behind it.
    if (activity != null && activity.hasWindowFocus()) activity.startActivity(page) else context.startActivity(page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  private fun folder(root: File, file: File) = file.parentFile?.relativeTo(root)?.path.orEmpty().ifEmpty { "Main folder" }

  private fun tellGallery(paths: List<String>) {
    if (paths.isNotEmpty()) MediaScannerConnection.scanFile(context, paths.toTypedArray(), null, null)
  }

  private fun describe(scan: Scan): Map<String, Any?> {
    // Whole groups of copies, so a copy is never shown without the one that stays.
    val shown = LinkedHashSet<Found>()
    for (kind in KINDS) {
      val ofKind = scan.found.filter { kind in it.kinds }
      shown += if (kind != DUPLICATE) ofKind.take(SHOWN) else ofKind.groupBy { it.group }.values.sortedByDescending { g -> g.first().size * (g.size - 1) }.take(SHOWN / 2).flatten()
    }
    return mapOf(
      "files" to scan.files,
      "unreadable" to scan.unreadable,
      "types" to scan.bytesByType.mapValues { it.value.toDouble() },
      "totals" to KINDS.associateWith { kind ->
        val items = scan.found.filter { kind in it.kinds && (kind != DUPLICATE || !it.keep) }
        mapOf("count" to items.size, "bytes" to items.sumOf { it.size }.toDouble())
      },
      "found" to shown.map {
        mapOf(
          "id" to it.id, "name" to it.file.name, "folder" to folder(it.root, it.file), "uri" to Uri.fromFile(it.file).toString(),
          "size" to it.size.toDouble(), "modified" to it.modified.toDouble(), "kinds" to it.kinds.toList(), "group" to it.group, "keep" to it.keep,
        )
      },
    )
  }
}
