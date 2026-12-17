package expo.modules.phonecare

import java.text.Normalizer

/*
 * What Ultron may do inside other apps. The AI model has no say in any of this:
 * it can only name a number on the screen, and Work.kt checks these rules right
 * before it presses anything.
 */

/** One thing on the screen. *kind*: "button", "switch", "field" or "text". *box* tells twins apart. */
data class Item(
  val kind: String, val label: String, val id: String = "", val value: String = "", val on: Boolean? = null,
  val box: String = "", val lines: Boolean = false, val secret: Boolean = false, val plainButton: Boolean = false,
) {
  val key get() = listOf(kind, label, id)
  /** What to call it when the app gave it no name: the one its makers use. */
  val name get() = label.ifEmpty { if (named(id)) spaced(id) else "" }
}

/** "sendMessage_btn" → "send message btn" */
private fun spaced(id: String) = id.substringAfter('/').replace(Regex("([a-z])([A-Z])"), "$1 $2").replace(Regex("[^\\p{L}]+"), " ").trim().lowercase()
private fun named(id: String) = spaced(id).let { it.length >= 4 && it != "name removed" }
/** Lower case words with a space on each side, so a search for " pay " finds the word and not a part of one. */
private fun words(text: String) = " " + Normalizer.normalize(text, Normalizer.Form.NFC).lowercase().replace(Regex("[^\\p{L}\\p{M}\\p{N}]+"), " ").trim() + " "

// -- apps that are off limits ---------------------------------------------------------

private val MONEY = Regex(
  "bank\\p{L}*|\\p{L}*bank|pay|payment|payments|\\p{L}+pay|paypal|paytm|phonepe|paisa|upi|bhim|wallet|\\p{L}*wallet|cred|credit|loan|loans|lending|money|\\p{L}*money|cash|cashapp|finance|\\p{L}*finance|" +
    "finserv|fintech|invest|\\p{L}*invest|investment|investing|investments|stock|stocks|stockbroker|trade|trader|trading|\\p{L}*trade|broker|broking|demat|mutual|forex|crypto|\\p{L}*crypto|bitcoin|\\p{L}*coin|binance|exchange|" +
    "coinbase|wazirx|coindcx|groww|zerodha|kite|upstox|angelone|angelbroking|dhan|indmoney|mobikwik|freecharge|payzapp|yono|yonosbi|imobile|sbi|hdfc|icici|axis|kotak|pnb|canara|idfc|indusind|rbl|razorpay|" +
    "navi|slice|jupiter|bharatpe|revolut|wise|transferwise|monzo|starling|venmo|zelle|robinhood|stripe|squareup|chase|wellsfargo|wells|citi|citibank|hsbc|barclays|santander|chime|klarna|affirm|remitly|westernunion|metamask|ledger|kraken|etoro|webull|fidelity|schwab",
)
private val KEYS = Regex("password|passwords|\\p{L}*password|passkey|passkeys|keepass\\p{L}*|bitwarden|onepassword|1password|lastpass|dashlane|nordpass|enpass|roboform|protonpass|authenticator|authy|otp|2fa|totp|keychain|keyring|vault|aegis|okta|duo|duomobile|yubico|digilocker|maadhaar|aadhaar")
private val OWN = setOf("com.openultron.mobile", SHIZUKU)
private val SYSTEM = Regex(
  "com\\.(android|samsung|miui|coloros|oplus|oneplus|vivo|huawei)\\.(.*\\.)?(settings|securitycenter|safecenter|permcenter|permissionmanager|packageinstaller|permissioncontroller)(\\..*)?|" +
    "com\\.google\\.android\\.(packageinstaller|permissioncontroller|gms|gsf)(\\..*)?|com\\.topjohnwu\\.magisk|.*\\.(supersu|kernelsu)",
)
/** Android's own question to the owner, such as "Allow Maps to use your location?". Ultron waits for the answer. */
fun isQuestion(app: String) = Regex("com\\.(google\\.)?android\\.(permissioncontroller|packageinstaller)|com\\.samsung\\.android\\.permissioncontroller").matches(app)

/** Android's settings. Looking around is fine there; every switch is asked about, and some pages are for the owner alone. */
private val SETTINGS = setOf("com.android.settings", "com.samsung.android.settings")
fun isSettings(app: String) = app in SETTINGS
private val OWNERS = Regex(
  " (accessibility|installed services|downloaded apps|device admin\\p{L}*|developer options|usb debugging|wireless debugging|unknown apps|screen lock|lock screen|fingerprint\\p{L}*|face unlock|face recognition|biometric\\p{L}*|" +
    "passwords?|passkeys?|autofill service|security|permissions?|permission manager|special app access|erase all data|factory (data )?reset|reset options|accounts?|users|multiple users|vpn|private dns|" +
    "credentials?|encryption|certificates?|trust agents|find my device|safety|emergency|ultron|सुलभता|सुरक्षा|पासवर्ड|अनुमतियां|अनुमतियाँ|खाते|फ़ैक्ट्री रीसेट) ",
)
private const val HEADING = 5 // words: a title, not an explanation
/** Is this a page of the settings that Ultron leaves to the owner? Its title says so. */
fun ownersPage(items: List<Item>) = items.filter { it.kind == "text" && it.label.isNotBlank() }.take(3).any { words(it.label).trim().count { c -> c == ' ' } < HEADING && OWNERS.containsMatchIn(words(it.label)) }
/** Why this row of the settings stays unpressed, or null. Its first words are its name. */
fun keepOut(item: Item): String? =
  if (OWNERS.containsMatchIn(words(item.label.substringBefore(',')))) "That part of the settings is about security or accounts, so only the user may open it. phone_open_settings can open the page for them." else null

/** "Share with" lists and Android's own messages. They belong to no app, so every tap there is asked about. */
val ANDROID_OWN = setOf("android", "com.android.intentresolver")

/** Why Ultron may never read or press anything in this app, or null. The owner can't switch this off. */
fun offLimits(app: String, name: String): String? {
  val said = (words(app.replace('_', '.')) + words(name)).split(' ').filter { it.isNotEmpty() }
  if (isSettings(app)) return null
  return when {
    app in OWN -> "I can't use $name that way."
    SYSTEM.matches(app) -> "I don't press anything in your phone's permission, installation and sign-in pages. That part is yours."
    said.any { MONEY.matches(it) } -> "I never use apps for banking, payments or investing. $name looks like one."
    said.any { KEYS.matches(it) } || " one time password " in words(name) -> "I never use apps that keep passwords, codes or identity papers. $name looks like one."
    else -> null
  }
}

// -- screens that are off limits --------------------------------------------------------

private val SECRET_FIELD = Regex(
  " (password|passwd|pwd|passcode|passphrase|pin|mpin|upi|vpa|otp|cvv|cvc|iban|ifsc|ssn|aadhaar|aadhar|card number|cardnumber|card no|credit card|debit card|name on card|expiry|expiration|account number|account no|routing number|" +
    "sort code|security code|security answer|verification code|verify code|one time \\p{L}+|enter (the )?(\\p{N} digit )?code|\\p{N} digit code|seed phrase|recovery (phrase|key|code)|social security|passport|पासवर्ड|पिन|ओटीपी|कार्ड नंबर|खाता संख्या|आधार) ",
)
private val SECRET_TEXT = Regex(
  " (enter|type|confirm|create|choose|set|forgot|reset|re enter|reenter|verify|input|show) (\\p{L}+ ){0,4}(password|passcode|pin|mpin|otp|cvv|cvc|one time code|verification code|card number) |" +
    " (card number|cvv|cvc|upi pin|net ?banking) |(पासवर्ड|पिन|ओटीपी) (\\p{L}\\p{M}*)*( .*)?(दर्ज|डालें|डालिए|भूल)",
)
private const val SHORT = 80 // characters: a label or a heading, not a message that happens to mention a password

/** Passwords, codes and card numbers: Ultron neither reads nor fills such a screen. */
fun isSecret(items: List<Item>) = items.any {
  it.secret || it.kind == "field" && SECRET_FIELD.containsMatchIn(words("${it.label} ${spaced(it.id)}")) ||
    it.kind != "field" && it.label.length <= SHORT && SECRET_TEXT.containsMatchIn(words(it.label))
}
/** A browser on a bank's website is as good as the bank's app. */
fun moneySite(items: List<Item>) = items.any {
  Regex("url|omnibox|location bar|address bar").containsMatchIn(spaced(it.id)) &&
    (it.value.ifEmpty { it.label }).let { at -> at.length > 3 && ' ' !in at.trim() && words(at.substringAfter("://").substringBefore('/')).trim().split(' ').any { w -> MONEY.matches(w) || KEYS.matches(w) } }
}

// -- what is asked about first ------------------------------------------------------------

/** Nothing here can be taken back, or it speaks to others in the owner's name, or it costs money. */
private const val STRONG = "send|submit|delete|buy|pay|purchase|checkout|publish|uninstall"
private val RISKY = Regex(
  " ($STRONG|resend|post|share|reply|comment|tweet|retweet|repost|upload|forward|order|reorder|check out|subscribe|unsubscribe|renew|book|reserve|donate|tip|transfer|withdraw|deposit|bid|redeem|rent|hire|top up|recharge|add to story|go live|" +
    "force stop|remove|erase|clear|discard|trash|bin|empty|reset|format|wipe|unsend|overwrite|replace|cancel (order|booking|subscription|plan|trip|ride)|deactivate|close account|leave|exit group|archive|" +
    "follow|unfollow|friend|unfriend|connect|block|unblock|report|ban|kick|mute|join|invite|rsvp|react|accept|agree|decline|reject|deny|allow|grant|permit|approve|authori[sz]e|confirm|consent|sign|sign in|sign up|sign out|signin|signup|log in|log out|login|logout|" +
    "register|create account|apply|request|call|dial|video call|voice call|answer|hang up|install|update|restore|import|export|sync|turn on|turn off|enable|disable|start recording|record|" +
    "भेज\\p{M}*\\p{L}*\\p{M}*|पोस्ट|शेयर|साझा|प्रकाशित|सबमिट|जमा|खरीद\\p{M}*|ख़रीद\\p{M}*|भुगतान|पेमेंट|ऑर्डर|सदस्यता|बुक|दान|ट्रांसफ़?र|हटा\\p{M}*\\p{L}*\\p{M}*|मिटा\\p{M}*\\p{L}*\\p{M}*|डिलीट|साफ़?|रीसेट|अनइंस्टॉल|इंस्टॉल|अपडेट|ब्लॉक|रिपोर्ट|" +
    "स्वीकार|सहमत|अनुमति|पुष्टि|कन्फ़?र्म|कॉल|लॉग|साइन|फ़?ॉलो|फ़ॉलो|फॉलो|छोड़\\p{M}*\\p{L}*\\p{M}*|जवाब|टिप्पणी|अस्वीकार|रद्द|जुड़\\p{M}*\\p{L}*\\p{M}*) ",
)
private val EXACTLY = Regex(" (like|love|dislike|upvote|downvote|place|पसंद|लाइक) ")
private val STRONG_ID = Regex(" ($STRONG) ")
/** These say nothing by themselves: it depends on what the screen asks. */
private val YES = Regex(" (ok|okay|yes|yep|sure|done|continue|next|proceed|finish|go|go ahead|got it|i understand|start|apply|complete|yes .*|ठीक|ठीक है|हाँ|हां|जी हाँ|जारी रखें|आगे|आगे बढ़ें|अगला|हो गया|पूरा करें) ")
private const val FEW = 6 // words: longer ones are messages and list rows, and those only open something
private val READABLE = setOf(Character.UnicodeScript.LATIN, Character.UnicodeScript.DEVANAGARI)

/**
 * Why the owner has to say yes before this is pressed, or null when it only looks
 * around. *known*: the phone is set to a language these words cover. If Ultron
 * can't tell what a button does, it asks.
 */
fun mustAsk(item: Item, screen: List<Item>, known: Boolean = true): String? {
  if (item.name.isEmpty()) return "This button has no name, so I can't tell what it does."
  if (!known || item.label.codePoints().anyMatch { Character.isLetter(it) && Character.UnicodeScript.of(it) !in READABLE }) return "I can't read this button's language well enough to know what it does."
  val said = words(item.name)
  val count = said.trim().count { it == ' ' } + 1
  val risky = if (count <= FEW || item.plainButton) RISKY.containsMatchIn(said) else RISKY.find(said)?.range?.first == 0
  return when {
    risky || EXACTLY.matches(said) || STRONG_ID.containsMatchIn(" ${spaced(item.id)} ") -> ""
    YES.matches(said) && screen.any { it.kind != "field" && it !== item && RISKY.containsMatchIn(words(it.label)) } -> ""
    else -> null
  }
}
/** Enter sends a message in many apps. In a search box or a browser's address bar it only looks something up. */
fun enterMustAsk(field: Item) = !Regex(" (search|find|query|url|omnibox|location bar|खोजें|खोज) ").containsMatchIn(words("${field.label} ${spaced(field.id)}"))

// -- words for the AI model and for the owner -----------------------------------------------

private const val MOST = 7000 // characters
private fun short(text: String, max: Int) = text.replace(Regex("\\s+"), " ").trim().let { if (it.length > max) it.take(max - 1) + "…" else it }

/** The screen as lines of text. Only what can be used gets a number: its place in *items*. */
fun describe(items: List<Item>): List<String> {
  val out = ArrayList<String>()
  var size = 0
  for ((i, it) in items.withIndex()) {
    val name = short(it.name, 160).ifEmpty { "no name" }
    val line = when (it.kind) {
      "field" -> "[$i] field \"$name\": ${if (it.value.isEmpty()) "empty" else "\"${short(it.value, 400)}\""}"
      "text" -> short(it.label, 300)
      else -> "[$i] ${it.kind} \"$name\"${if (it.on == null) "" else if (it.on) ": on" else ": off"}"
    }
    size += line.length + 4
    if (size > MOST) return out + "(there is more on this screen than fits here)"
    out += line
  }
  return out
}

/** What the owner sees with the question, from the screen itself: its first words, and what was filled in. */
fun about(items: List<Item>): List<String> {
  val heading = items.filter { it.kind == "text" && it.label.isNotBlank() }.take(3).joinToString(" · ") { short(it.label, 80) }
  val filled = items.filter { it.kind == "field" && it.value.isNotBlank() }.take(6).map { "${short(it.name, 40).ifEmpty { "Text" }}: ${short(it.value, 400)}" }
  return listOfNotNull(heading.ifEmpty { null }?.let { "On the screen: $it" }) + filled
}

/** The same thing on a newer look at the screen, or -1 when it went away or can't be told apart from another. */
fun again(items: List<Item>, before: Item): Int {
  val same = items.indices.filter { items[it].key == before.key }
  return same.singleOrNull() ?: same.singleOrNull { items[it].box == before.box } ?: -1
}

/** What a field holds after typing: added at the end, so nothing the owner wrote is lost. */
fun typed(field: Item, text: String, replace: Boolean): String {
  val new = if (field.lines) text.filter { it == '\n' || !it.isISOControl() } else text.replace(Regex("\\p{Cntrl}+"), " ")
  return if (replace || field.value.isEmpty() || field.value == new) new else field.value.trimEnd() + (if (field.lines) "\n" else " ") + new
}
