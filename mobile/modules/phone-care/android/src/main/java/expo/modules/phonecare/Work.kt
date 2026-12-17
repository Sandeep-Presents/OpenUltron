package expo.modules.phonecare

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject

/**
 * Reads the screen and presses buttons in other apps, for one task at a time.
 * Every rule in Screen.kt is checked here, right before anything is pressed:
 * nothing that the AI model sends can skip one.
 */
class Work(private val reach: Reach) {
  private val own = reach.packageName
  private val allowed = HashSet<String>() // the apps the owner said yes to, for this task
  private var app = "" // the one in front at the last look
  private var seen = emptyList<Item>()
  private var asked: Any? = null // what the owner was last shown: a yes counts for exactly that
  private val written = HashSet<String>() // what Ultron typed, which it may replace without asking
  private var acted = false // in this step, something was pressed or typed
  private var agreedTo = "" // in this step, with the owner's yes
  @Volatile private var over = false

  init { reach.watch(true) }
  fun end() {
    over = true
    reach.watch(false)
  }

  @Synchronized fun step(action: String, number: Int, text: String, agreed: Boolean): JSONObject {
    acted = false
    agreedTo = ""
    val reply = try {
      when (action) {
        "allow" -> allow(text)
        "open" -> open(text)
        "look" -> look()
        "tap" -> tap(number, agreed, false)
        "hold" -> tap(number, agreed, true)
        "type" -> type(number, text, false, agreed)
        "replace" -> type(number, text, true, agreed)
        "enter" -> enter(number, agreed)
        "scroll_down", "scroll_up" -> scroll(action == "scroll_down")
        "back" -> back()
        else -> throw SecurityException("Not on the list")
      }
    } catch (e: Stopped) {
      e.reply
    }
    return reply.put("acted", acted).put("agreed", agreedTo)
  }

  /** An answer that ends the step early. */
  private class Stopped(val reply: JSONObject) : Exception()
  private fun reply(state: String, why: String = "", app: String = this.app) =
    JSONObject().put("state", state).put("why", why).put("app", app).put("name", name(app))
  private fun stop(state: String, why: String = "", app: String = this.app): Nothing = throw Stopped(reply(state, why, app))
  private fun waitForOwner(): Nothing {
    reach.bubble.asked = true
    stop("wait")
  }
  /** The last thing before every press: the owner may have tapped Stop in between. */
  private fun press(node: AccessibilityNodeInfo, action: Int, with: Bundle? = null): Boolean {
    if (over) throw CareException("Stopped.")
    return node.performAction(action, with)
  }

  // -- steps --------------------------------------------------------------------------

  private fun allow(id: String): JSONObject {
    offLimits(id, name(id))?.let { stop("never", it, id) }
    if (asked != listOf("app", id)) stop("failed", "Nobody was asked about that app.", id)
    asked = null
    allowed += id
    return reply("ok", app = id)
  }

  private fun open(id: String): JSONObject {
    mayUse(id)
    if (over) throw CareException("Stopped.")
    if (!reach.start(id)) stop("failed", "That app can't be opened.", id)
    waitFor(OPEN_MS) { it == id }
    return look()
  }

  private fun tap(number: Int, agreed: Boolean, hold: Boolean): JSONObject {
    val (found, screen) = find(number)
    val node = screen.nodes[found] ?: stop("failed", "That is only text. Use a number from the screen.")
    if (isSettings(app)) keepOut(found)?.let { stop("failed", it) }
    // Pressing a field only shows what belongs to it, such as suggestions.
    val why = when {
      found.kind == "field" -> null
      app in ANDROID_OWN -> ""
      isSettings(app) && found.kind == "switch" -> ""
      else -> mustAsk(found, screen.items, known())
    }
    if (why != null) consent(if (hold) "hold" else "tap", found, screen.items, why, agreed)
    if (!press(node, if (hold) AccessibilityNodeInfo.ACTION_LONG_CLICK else AccessibilityNodeInfo.ACTION_CLICK)) stop("failed", "The app didn't react to that.")
    acted = true
    return look(screen.items)
  }

  private fun type(number: Int, text: String, replace: Boolean, agreed: Boolean): JSONObject {
    val (found, screen) = find(number)
    val node = screen.nodes[found]
    if (found.kind != "field" || node == null) stop("failed", "Nothing can be typed there. Use the number of a field.")
    val new = typed(found, text, replace)
    if (replace && found.value.isNotEmpty() && found.value !in written && new != found.value) consent("replace", found, screen.items, "", agreed, new)
    press(node, AccessibilityNodeInfo.ACTION_FOCUS)
    val words = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, new) }
    if (!press(node, AccessibilityNodeInfo.ACTION_SET_TEXT, words)) {
      // Some pages make the real field only after a tap.
      if (found.value.isEmpty() && press(node, AccessibilityNodeInfo.ACTION_CLICK)) {
        acted = true
        return look(screen.items).put("note", "The field only opened. Type into the field that shows now.")
      }
      stop("failed", "The app didn't take the text.")
    }
    acted = true
    written += new
    return look(screen.items)
  }

  private fun enter(number: Int, agreed: Boolean): JSONObject {
    val (found, screen) = find(number)
    val node = screen.nodes[found]
    if (found.kind != "field" || node == null) stop("failed", "Enter only works in a field.")
    if (enterMustAsk(found)) consent("enter", found, screen.items, "", agreed)
    if (!node.isFocused) press(node, AccessibilityNodeInfo.ACTION_FOCUS)
    if (Build.VERSION.SDK_INT < 30) stop("failed", "This phone doesn't let me press enter. Tap a suggestion or the search button on the screen instead.")
    if (AccessibilityAction.ACTION_IME_ENTER !in node.actionList || !press(node, AccessibilityAction.ACTION_IME_ENTER.id)) stop("failed", "The app didn't react to enter. Tap a suggestion or a button on the screen instead.")
    acted = true
    return look(screen.items)
  }

  private fun scroll(down: Boolean): JSONObject {
    val way = if (down) AccessibilityAction.ACTION_SCROLL_FORWARD else AccessibilityAction.ACTION_SCROLL_BACKWARD
    val screen = front()
    val lists = screen.lists.filter { way in it.actionList && it.className?.contains(Regex("Horizontal|Pager|SeekBar")) != true }
    if (lists.sortedByDescending { area(it) }.none { press(it, way.id) }) stop("failed", if (down) "This is the end of the page." else "This is the top of the page.")
    return look()
  }

  private fun back(): JSONObject {
    val screen = front()
    if (over) throw CareException("Stopped.")
    reach.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
    acted = true
    return look(screen.items)
  }

  // -- the owner's yes ------------------------------------------------------------------

  private fun mayUse(id: String) {
    offLimits(id, name(id))?.let { stop("never", it, id) }
    if (id in ANDROID_OWN || id in allowed) return
    asked = listOf("app", id)
    stop("new", app = id)
  }

  /** Goes on only with a yes to exactly this: the same button, with the same things filled in. */
  private fun consent(what: String, item: Item, items: List<Item>, why: String, agreed: Boolean, new: String = "") {
    val shown = about(items)
    val exactly = listOf(what, app, item.key, item.value, shown, new)
    val same = asked == exactly
    asked = null
    if (agreed && same) {
      agreedTo = item.name.ifEmpty { "a button without a name" }
      return
    }
    if (agreed) stop("changed", "The screen changed while you were answering, so I didn't press anything.")
    asked = exactly
    throw Stopped(reply("ask", why).put("what", what).put("button", item.name).put("now", item.value).put("on", item.on ?: JSONObject.NULL).put("new", new).put("about", JSONArray(shown)))
  }

  // -- looking --------------------------------------------------------------------------

  private class Page(val items: List<Item>, val nodes: Map<Item, AccessibilityNodeInfo>, val lists: List<AccessibilityNodeInfo>)

  /** *before*: what was there when something was pressed. If it still is, the app may need another moment. */
  private fun look(before: List<Item>? = null): JSONObject {
    seen = emptyList()
    var page = front()
    if (before != null && page.items == before && reach.moved(1_500)) page = front()
    seen = page.items
    return reply("ok").put("screen", JSONArray(describe(seen))).apply { if (page.items == before) put("note", "Nothing changed on the screen.") }
  }

  /** The thing with this number, on the screen as it is now. */
  private fun find(number: Int): Pair<Item, Page> {
    val before = seen.getOrNull(number) ?: stop("failed", "There is no number $number on this screen. Look again.")
    val there = app
    val page = front()
    if (app != there) stop("changed", "Another app is in front now. Look again.")
    val at = again(page.items, before)
    if (at < 0) stop("changed", "That isn't on the screen any more. Look again.")
    return page.items[at] to page
  }

  /** Reads the app in front, if Ultron may. */
  private fun front(): Page {
    reach.settle()
    if (reach.locked()) stop("failed", "The phone is locked.")
    val end = SystemClock.elapsedRealtime() + OPEN_MS
    while (true) {
      val windows = reach.apps()
      val window = windows.firstOrNull()
      val root = window?.root
      val id = root?.packageName?.toString()
      // The notifications are open, or an app is still starting: that passes.
      if (id == null || reach.covered()) {
        // From Android 14 on, Android hides its own questions, such as "Allow the camera?", from apps like Ultron.
        if (id == null && window != null && Build.VERSION.SDK_INT >= 34 && SystemClock.elapsedRealtime() > end - OPEN_MS / 2) waitForOwner()
        if (SystemClock.elapsedRealtime() > end) stop("failed", if (id == null) "I can't read this screen." else "Something covers the screen, such as your notifications.")
        Thread.sleep(200)
        continue
      }
      app = id
      if (id == own) stop("back")
      if (isQuestion(id)) waitForOwner()
      reach.bubble.asked = false
      // A home screen can hold panels of other apps, such as Google's, and so can any other page: then the page is below.
      val page = windows.last().root?.packageName?.toString()
      if (id in homes() || page in homes()) stop("home", "This is the home screen. Open an app.")
      if (page != null && page != id && page != own) offLimits(page, name(page))?.let { stop("never", it, page) }
      mayUse(id)
      val read = read(root)
      if (read.items.isEmpty() && SystemClock.elapsedRealtime() < end) {
        Thread.sleep(200)
        continue
      }
      guard(window, id, read.items)
      return read
    }
  }

  private fun guard(window: AccessibilityWindowInfo, id: String, items: List<Item>) {
    if (isSettings(id) && ownersPage(items)) stop("secret", "This part of your phone's settings is about security or accounts, so it is yours.")
    if (isSecret(items)) stop("secret", "This screen is about a password, a code or a card, so that part is yours.")
    if (moneySite(items)) stop("secret", "I never use websites for banking, payments or investing.")
    when (reach.isProtected(window)) {
      true -> stop("secret", "${name(id)} protects this screen from being read, so that part is yours.")
      null -> stop("failed", "I can't tell whether this screen is protected, so I don't read it. Look again.")
      false -> Unit
    }
  }

  private fun waitFor(ms: Long, there: (String) -> Boolean): Boolean {
    val end = SystemClock.elapsedRealtime() + ms
    while (SystemClock.elapsedRealtime() < end) {
      if (there(reach.frontApp())) return true
      Thread.sleep(100)
    }
    return false
  }

  private fun read(root: AccessibilityNodeInfo): Page {
    val items = ArrayList<Item>()
    val nodes = HashMap<Item, AccessibilityNodeInfo>()
    val lists = ArrayList<AccessibilityNodeInfo>()
    val whole = area(root)
    var left = NODES

    fun children(n: AccessibilityNodeInfo) = (0 until n.childCount).mapNotNull { n.getChild(it) }
    fun said(n: AccessibilityNodeInfo) = (n.contentDescription?.ifBlank { null } ?: n.text)?.toString()?.trim().orEmpty()
    /** The words inside a button that has none itself, up to the next button. */
    fun inside(n: AccessibilityNodeInfo, depth: Int): List<String> = if (depth > DEPTH) emptyList() else
      children(n).filter { it.isVisibleToUser && !it.isClickable }.flatMap { c -> said(c).let { if (it.isEmpty()) inside(c, depth + 1) else listOf(it) } }
    fun state(n: AccessibilityNodeInfo, depth: Int = 0): Boolean? =
      if (n.isCheckable) n.isChecked else if (depth > 4) null else children(n).filter { !it.isClickable }.firstNotNullOfOrNull { state(it, depth + 1) }

    /** *named*: these words are already part of the button around them. */
    fun walk(n: AccessibilityNodeInfo, depth: Int, named: Boolean) {
      if (left-- <= 0 || depth > DEPTH || !n.isVisibleToUser) return
      if (n.isScrollable) lists += n
      val id = n.viewIdResourceName.orEmpty()
      val type = n.className?.toString().orEmpty()
      val field = n.isEditable && !type.endsWith("Spinner")
      // Some apps make the whole page "clickable", only to close the keyboard.
      val press = !field && n.isClickable && n.isEnabled && area(n) < whole * 6 / 10
      if (field) {
        val shown = n.text?.toString().orEmpty()
        val hint = n.hintText?.toString()?.ifBlank { null } ?: if (n.isShowingHintText) shown else null
        val label = hint ?: n.contentDescription?.toString() ?: n.labeledBy?.text?.toString() ?: ""
        Item("field", label, id, if (n.isShowingHintText || n.isPassword) "" else shown, box = box(n), lines = n.isMultiLine, secret = n.isPassword).let { items += it; nodes[it] = n }
      } else if (press) {
        val on = state(n)
        val label = said(n).ifEmpty { inside(n, 0).joinToString(", ") }
        Item(if (on == null) "button" else "switch", label, id, on = on, box = box(n), plainButton = type.endsWith("Button")).let { items += it; nodes[it] = n }
      } else if (n.isPassword) {
        items += Item("text", "", id, secret = true)
      } else if (!named && said(n).isNotEmpty()) items += Item("text", said(n), id)
      for (c in children(n)) walk(c, depth + 1, press || named && !c.isClickable)
    }
    walk(root, 0, false)
    return Page(items, nodes, lists)
  }

  private fun rect(n: AccessibilityNodeInfo) = Rect().also { n.getBoundsInScreen(it) }
  private fun box(n: AccessibilityNodeInfo) = rect(n).flattenToString()
  private fun area(n: AccessibilityNodeInfo) = rect(n).let { it.width().toLong() * it.height() }

  private val names = HashMap<String, String>()
  private fun name(id: String) = names.getOrPut(id) { runCatching { reach.packageManager.let { it.getApplicationInfo(id, 0).loadLabel(it).toString() } }.getOrDefault(id) }
  private fun known() = reach.resources.configuration.locales[0].language in setOf("en", "hi")
  private val homeApps by lazy {
    reach.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0).map { it.activityInfo.packageName }
      .filter { !isSettings(it) } // it fills in while the phone starts
  }
  private fun homes() = homeApps

  private companion object {
    const val OPEN_MS = 10_000L
    const val NODES = 3000
    const val DEPTH = 60
  }
}
