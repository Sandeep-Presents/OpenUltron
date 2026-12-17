package expo.modules.phonecare

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.sin

private const val BG = 0xFF160608.toInt()
private const val LINE = 0xFF4A1512.toInt()
private const val TEXT = 0xFFFFE8E4.toInt()
private const val MUTED = 0xFFC49A95.toInt()
private const val RED = 0xFFFF2A1F.toInt()
private const val DARK = 0xFF1A0302.toInt()
private const val STAYS_MS = 12_000L // an answer, before the card goes away by itself

/**
 * Ultron on top of other apps: a small round button to talk to, and a card with
 * what it heard, what it answers and what it has to ask. Accessibility services
 * may show this without another permission. Ultron's app decides what is on it.
 */
@SuppressLint("ClickableViewAccessibility", "SetTextI18n")
class Bubble(private val service: Reach) {
  private val windows = service.getSystemService(WindowManager::class.java)
  private val main = Handler(Looper.getMainLooper())
  private val prefs = service.getSharedPreferences("bubble", Context.MODE_PRIVATE)
  private val dp = service.resources.displayMetrics.density
  private fun px(n: Int) = (n * dp).toInt()

  private var dot: Dot? = null
  private var card: LinearLayout? = null
  private var drawn = "" // what the card shows, so that it isn't made again for nothing
  private var typing = false
  /** Android asks the owner something, at the bottom of the screen. Ultron's card makes room, and says what it waits for. */
  var asked = false
    set(value) {
      if (field == value) return
      field = value
      draw()
    }
  private val away = Runnable {
    stale = state
    hideCard()
  }
  private var stale: JSONObject? = null // this was shown long enough, or put away

  fun draw() { main.post { now() } }
  fun remove() {
    main.post {
      hideCard()
      showDot(false)
    }
  }
  /** Where Ultron itself covers the screen. */
  fun places(): List<Rect> = listOfNotNull(dot, card).filter { it.isAttachedToWindow }
    .map { v -> IntArray(2).let { v.getLocationOnScreen(it); Rect(it[0] - 8, it[1] - 8, it[0] + v.width + 8, it[1] + v.height + 8) } }

  private fun now() {
    if (Reach.live !== service) return
    val s = state
    // Nothing of Ultron on the lock screen, and nothing twice while Ultron's own app is open.
    if (s.optBoolean("front") || service.locked()) {
      hideCard()
      showDot(false)
      return
    }
    val phase = s.optString("phase", "idle")
    showDot(shown(service))
    dot?.phase = phase
    if (typing) return
    val said = s.optString("text")
    if (phase == "idle" && (said.isEmpty() || s === stale)) return hideCard()
    val status = if (asked && phase == "thinking" && s.optJSONObject("question") == null) "Answer your phone, then I go on" else s.optString("status")
    showCard(phase, status, s.optString("heard"), said, s.optJSONObject("question"), asked)
  }

  // -- the button ---------------------------------------------------------------------------

  private fun window(width: Int, height: Int) = LayoutParams(
    width, height, LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
    LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCH_MODAL or LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT,
  )

  private fun showDot(on: Boolean) {
    if (!on) {
      dot?.let { runCatching { windows.removeView(it) } }
      dot = null
      return
    }
    if (dot != null) return
    val size = px(56)
    val wide = { service.resources.displayMetrics.widthPixels }
    val high = { service.resources.displayMetrics.heightPixels }
    val at = window(size, size).apply {
      gravity = Gravity.TOP or Gravity.START
      x = if (prefs.getBoolean("left", false)) 0 else wide() - size
      y = prefs.getInt("y", high() / 2).coerceIn(px(40), high() - size - px(80))
    }
    val view = Dot(service)
    var fromX = 0f
    var fromY = 0f
    var startX = 0
    var startY = 0
    var moved = false
    var held = false
    val slop = ViewConfiguration.get(service).scaledTouchSlop
    val hold = Runnable {
      held = true
      view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
      type()
    }
    view.setOnTouchListener { _, e ->
      when (e.action) {
        MotionEvent.ACTION_DOWN -> {
          fromX = e.rawX; fromY = e.rawY; startX = at.x; startY = at.y
          moved = false; held = false
          main.postDelayed(hold, ViewConfiguration.getLongPressTimeout().toLong())
        }
        MotionEvent.ACTION_MOVE -> {
          if (!moved && (abs(e.rawX - fromX) > slop || abs(e.rawY - fromY) > slop)) {
            moved = true
            main.removeCallbacks(hold)
          }
          if (moved && !held) {
            at.x = startX + (e.rawX - fromX).toInt()
            at.y = startY + (e.rawY - fromY).toInt()
            runCatching { windows.updateViewLayout(view, at) }
          }
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          main.removeCallbacks(hold)
          if (moved && !held) {
            // It stays at an edge, where it is least in the way.
            val left = at.x + size / 2 < wide() / 2
            at.x = if (left) 0 else wide() - size
            at.y = at.y.coerceIn(px(40), high() - size - px(80))
            prefs.edit().putBoolean("left", left).putInt("y", at.y).apply()
            runCatching { windows.updateViewLayout(view, at) }
          } else if (!held && e.action == MotionEvent.ACTION_UP) view.performClick()
        }
      }
      true
    }
    // At the edge, Android would take dragging it for "go back".
    if (Build.VERSION.SDK_INT >= 29) view.systemGestureExclusionRects = listOf(Rect(0, 0, size, size))
    view.setOnClickListener { tell("tap") }
    view.setOnLongClickListener { type(); true }
    if (runCatching { windows.addView(view, at) }.isSuccess) dot = view
  }

  /** The button itself. It moves only while something is going on. */
  private class Dot(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var turn = 0f
    private val anim = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 1400
      repeatCount = ValueAnimator.INFINITE
      addUpdateListener { turn = it.animatedValue as Float; invalidate() }
    }
    var phase = "idle"
      set(to) {
        if (field == to) return
        field = to
        name()
        if (to == "idle") { anim.cancel(); turn = 0f } else if (!anim.isStarted) anim.start()
        invalidate()
      }
    init {
      defaultFocusHighlightEnabled = false
      name()
    }

    private fun name() {
      contentDescription = when (phase) {
        "idle" -> "Ultron. Tap to talk, hold to type."
        "listening" -> "Ultron is listening. Tap when you are done."
        else -> "Ultron is busy. Tap to stop."
      }
    }

    override fun onDetachedFromWindow() {
      anim.cancel()
      super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
      val c = width / 2f
      val r = c * .82f
      paint.style = Paint.Style.FILL
      paint.color = BG
      paint.alpha = if (phase == "idle") 225 else 255
      canvas.drawCircle(c, c, r, paint)
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = c * .07f
      paint.color = if (phase == "thinking") LINE else RED
      canvas.drawCircle(c, c, r, paint)
      paint.color = RED
      if (phase == "thinking") canvas.drawArc(c - r, c - r, c + r, c + r, turn * 360, 100f, false, paint)
      paint.style = Paint.Style.FILL
      if (phase == "idle" || phase == "listening") {
        val beat = if (phase == "idle") 0f else (sin(turn * 2 * Math.PI).toFloat() + 1) / 2
        canvas.drawCircle(c, c, r * (.34f + .22f * beat), paint)
      } else {
        // Busy: a square, as on a stop button.
        val h = r * .3f
        canvas.drawRoundRect(c - h, c - h, c + h, c + h, h * .3f, h * .3f, paint)
      }
    }
  }

  // -- the card -----------------------------------------------------------------------------

  private fun label(text: String, size: Float, color: Int, bold: Boolean = false, above: Int = 0) = TextView(service).apply {
    this.text = text
    textSize = size
    setTextColor(color)
    if (bold) typeface = Typeface.DEFAULT_BOLD
    setPadding(0, px(above), 0, 0)
  }
  /** *look*: filled, outlined, or only its sign. */
  private fun button(text: String, look: String, name: String = text, press: () -> Unit) = Button(service, null, 0).apply {
    this.text = text
    contentDescription = name
    textSize = 15f
    typeface = Typeface.DEFAULT_BOLD
    isAllCaps = false
    gravity = Gravity.CENTER
    minHeight = px(48)
    minWidth = px(48)
    setTextColor(if (look == "filled") DARK else TEXT)
    setPadding(px(12), 0, px(12), 0)
    if (look != "sign") background = GradientDrawable().apply {
      cornerRadius = 13 * dp
      setColor(if (look == "filled") RED else Color.TRANSPARENT)
      if (look != "filled") setStroke(px(1), LINE)
    }
    isClickable = true
    isFocusable = true
    setOnClickListener { press() }
  }
  private fun row() = LinearLayout(service).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
  }
  private fun box() = LinearLayout(service).apply {
    orientation = LinearLayout.VERTICAL
    setPadding(px(16), px(8), px(8), px(14))
    background = GradientDrawable().apply {
      cornerRadius = 18 * dp
      setColor(BG)
      setStroke(px(1), LINE)
    }
  }

  private fun put(view: LinearLayout, top: Boolean, focus: Boolean) {
    val old = card
    val at = window(minOf(service.resources.displayMetrics.widthPixels - px(20), px(520)), WRAP_CONTENT).apply {
      gravity = (if (top) Gravity.TOP else Gravity.BOTTOM) or Gravity.CENTER_HORIZONTAL
      y = px(if (top) 48 else 56)
      flags = flags or LayoutParams.FLAG_KEEP_SCREEN_ON
      if (focus) flags = flags and LayoutParams.FLAG_NOT_FOCUSABLE.inv()
      softInputMode = LayoutParams.SOFT_INPUT_ADJUST_NOTHING
    }
    card = if (runCatching { windows.addView(view, at) }.isSuccess) view else null
    old?.let { runCatching { windows.removeView(it) } }
  }

  private fun showCard(phase: String, status: String, heard: String, said: String, question: JSONObject?, top: Boolean) {
    main.removeCallbacks(away)
    if (phase == "idle") main.postDelayed(away, STAYS_MS)
    val want = listOf(top, phase == "idle", status, heard, said, question).joinToString("\n")
    if (card != null && want == drawn) return
    val view = box()
    view.addView(row().apply {
      addView(label(status.ifEmpty { "Ultron" }, 14f, MUTED), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
      if (question == null) {
        if (phase != "thinking") addView(button("⌨", "sign", "Type instead") { type() })
        addView(button("✕", "sign", if (phase == "idle") "Close" else "Stop") {
          if (phase == "idle") away.run() else tell("close")
        })
      }
    })
    val words = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, 0, px(8), 0)
    }
    if (question != null) {
      words.addView(label(question.optString("title"), 18f, TEXT, bold = true))
      val lines = question.optJSONArray("lines") ?: JSONArray()
      for (i in 0 until lines.length()) words.addView(label(lines.getString(i), 15f, TEXT, above = 6))
    } else {
      if (heard.isNotEmpty()) words.addView(label(heard, 15f, MUTED))
      if (said.isNotEmpty()) words.addView(label(said, 17f, TEXT, above = if (heard.isEmpty()) 0 else 6))
    }
    if (words.childCount > 0) view.addView(Limited(service, service.resources.displayMetrics.heightPixels * 4 / 10).apply { addView(words) })
    if (question != null) view.addView(row().apply {
      setPadding(0, px(12), px(8), 0)
      val half = { left: Int -> LinearLayout.LayoutParams(0, px(50), 1f).apply { leftMargin = left } }
      addView(button(question.optString("yes", "Yes"), "filled") { tell("yes") }, half(0))
      val always = question.optString("always")
      if (always.isNotEmpty() && always != "null") addView(button(always, "outlined") { tell("always") }, half(px(10)))
      addView(button("Cancel", "outlined") { tell("no") }, half(px(10)))
    })
    put(view, top, focus = false)
    drawn = want
  }

  /** Grows with its words up to a limit; then it scrolls. */
  private class Limited(context: Context, private val most: Int) : ScrollView(context) {
    override fun onMeasure(w: Int, h: Int) = super.onMeasure(w, MeasureSpec.makeMeasureSpec(most, MeasureSpec.AT_MOST))
  }

  private fun type() {
    if (state.optString("phase", "idle") != "idle") tell("close")
    main.removeCallbacks(away)
    val view = box()
    val field = EditText(service).apply {
      hint = "Tell Ultron what to do"
      setHintTextColor(MUTED)
      setTextColor(TEXT)
      textSize = 16f
      background = null
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      imeOptions = EditorInfo.IME_ACTION_SEND
      setHorizontallyScrolling(false)
      maxLines = 4
    }
    val send = {
      val words = field.text.toString().trim()
      stale = state
      hideCard()
      if (words.isNotEmpty()) tell("text", words)
    }
    field.setOnEditorActionListener { _, _, _ -> send(); true }
    view.addView(row().apply {
      addView(field, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
      addView(button("➤", "filled", "Send") { send() })
      addView(button("✕", "sign", "Close") { stale = state; hideCard() })
    })
    put(view, top = true, focus = true)
    typing = true
    field.requestFocus()
    main.postDelayed({ service.getSystemService(InputMethodManager::class.java).showSoftInput(field, InputMethodManager.SHOW_IMPLICIT) }, 200)
  }

  private fun hideCard() {
    main.removeCallbacks(away)
    typing = false
    card?.let { runCatching { windows.removeView(it) } }
    card = null
    drawn = ""
  }

  /** The owner said "Hey Ultron". */
  fun wake() {
    service.light()
    tell("wake")
  }

  private fun tell(what: String, text: String = "") {
    listener?.let { return it(what, text) }
    if (what != "tap" && what != "text" && what != "wake") return
    // Android closed Ultron's app to save memory: it opens, and goes on from there.
    waiting = what to text
    service.start(service.packageName)
  }

  companion object {
    /** What Ultron's app wants to be seen. */
    @Volatile private var state = JSONObject()
    /** Ultron's app, while it runs. */
    @Volatile var listener: ((String, String) -> Unit)? = null
    /** Ultron does nothing now. */
    val idle get() = state.optString("phase", "idle") == "idle"
    /** What the owner did while it didn't run. */
    @Volatile var waiting: Pair<String, String>? = null

    fun show(to: JSONObject) {
      state = to
      if (Build.VERSION.SDK_INT >= 29) Wake.changed()
      Reach.live?.bubble?.draw()
    }
    fun shown(context: Context) = context.getSharedPreferences("bubble", Context.MODE_PRIVATE).getBoolean("shown", true)
    fun setShown(context: Context, on: Boolean) {
      context.getSharedPreferences("bubble", Context.MODE_PRIVATE).edit().putBoolean("shown", on).apply()
      Reach.live?.bubble?.draw()
    }
  }
}
