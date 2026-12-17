package expo.modules.phonecare

import org.junit.Assert.*
import org.junit.Test

class ScreenTest {
  private fun button(label: String, id: String = "") = Item("button", label, id)
  private fun text(label: String) = Item("text", label)
  private fun asks(item: Item, vararg screen: Item) = mustAsk(item, screen.toList() + item) != null

  @Test fun `banks, payments, passwords and Android's own pages are off limits`() {
    for ((app, name) in listOf(
      "com.sbi.lotusintouch" to "YONO SBI", "net.one97.paytm" to "Paytm", "com.phonepe.app" to "PhonePe", "com.google.android.apps.nbu.paisa.user" to "Google Pay",
      "com.google.android.apps.walletnfcrel" to "Google Wallet", "com.csam.icici.bank.imobile" to "iMobile", "in.org.npci.upiapp" to "BHIM", "com.dreamplug.androidapp" to "CRED",
      "com.paypal.android.p2pmobile" to "PayPal", "com.zerodha.kite3" to "Kite", "com.nextbillion.groww" to "Groww", "com.binance.dev" to "Binance", "de.number26.android" to "N26 Mobile Bank",
      "com.some.unknown" to "Sparkasse Banking", "com.x8bit.bitwarden" to "Bitwarden", "com.onepassword.android" to "1Password", "com.google.android.apps.authenticator2" to "Authenticator",
      "com.azure.authenticator" to "Authenticator", "com.google.android.permissioncontroller" to "Permission controller",
      "com.google.android.packageinstaller" to "Package installer", "com.google.android.gms" to "Google Play services", SHIZUKU to "Shizuku", "com.openultron.mobile" to "Ultron", "com.miui.securitycenter" to "Security",
    )) assertNotNull("$name ($app)", offLimits(app, name))
    for ((app, name) in listOf(
      "com.whatsapp" to "WhatsApp", "com.google.android.apps.messaging" to "Messages", "com.google.android.contacts" to "Contacts", "com.google.android.keep" to "Keep Notes", "com.android.chrome" to "Chrome",
      "com.google.android.youtube" to "YouTube", "com.spotify.music" to "Spotify", "com.google.android.gm" to "Gmail", "com.amazon.mShop.android.shopping" to "Amazon Shopping", "com.google.android.deskclock" to "Clock",
      "com.google.android.calendar" to "Calendar", "com.ubercab" to "Uber", "com.duolingo" to "Duolingo", "com.android.vending" to "Google Play Store", "com.instagram.android" to "Instagram", "com.android.settings" to "Settings", "com.samsung.android.settings" to "Settings",
    )) assertNull("$name ($app)", offLimits(app, name))
  }

  @Test fun `screens with passwords, codes or cards are off limits`() {
    assertTrue(isSecret(listOf(Item("field", "", secret = true))))
    for (label in listOf("Password", "Enter OTP", "UPI PIN", "Card number", "CVV", "6 digit code", "Enter the code", "पासवर्ड")) assertTrue(label, isSecret(listOf(Item("field", label))))
    for (id in listOf("com.x:id/edit_password", "com.x:id/cardNumber", "com.x:id/pin_entry")) assertTrue(id, isSecret(listOf(Item("field", "", id))))
    // A keypad drawn by the app itself has no field at all.
    for (label in listOf("Enter your PIN", "Enter 6-digit UPI PIN", "Forgot password?", "Please enter your password", "CVV", "अपना पासवर्ड दर्ज करें")) assertTrue(label, isSecret(listOf(text(label), button("1"))))
    for (label in listOf("Message", "First name", "Search", "Shopping list", "Pinned")) assertFalse(label, isSecret(listOf(Item("field", label), text(label))))
    assertFalse(isSecret(listOf(text("Hi! When you are home could you please look at the router, I think I have to enter the wifi password again because it stopped working"))))
  }

  @Test fun `a browser on a bank's site counts as the bank`() {
    val bar = "com.android.chrome:id/url_bar"
    for (at in listOf("onlinesbi.sbi", "www.hdfcbank.com/login", "https://paypal.com/x", "netbanking.kotak.com")) assertTrue(at, moneySite(listOf(Item("field", "", bar, at))))
    for (at in listOf("en.wikipedia.org/wiki/Bank", "example.com", "weather today")) assertFalse(at, moneySite(listOf(Item("field", "", bar, at))))
  }

  @Test fun `in Android's settings, security and accounts are left to the owner`() {
    for (title in listOf("Accessibility", "Security & privacy", "Screen lock", "Developer options", "Passwords & accounts", "App permissions", "VPN", "Ultron", "Reset options", "सुरक्षा")) {
      assertTrue(title, ownersPage(listOf(text(title), button("Something"))))
      assertNotNull(title, keepOut(button("$title, What it is about")))
    }
    for (title in listOf("Settings", "Display", "Sound & vibration", "Screen timeout", "Battery", "Languages", "Storage", "Ring & notification volume", "प्रदर्शन")) {
      assertFalse(title, ownersPage(listOf(text(title))))
      assertNull(title, keepOut(button("$title, Passwords are elsewhere")))
    }
    // The main page has rows about security, but is about everything.
    assertFalse(ownersPage(listOf(text("Settings"), button("Security & privacy, App security, device lock, permissions"))))
    assertTrue(asks(button("Force stop")))
  }

  @Test fun `it asks before it sends, buys or deletes`() {
    for (label in listOf("Send", "SEND", "Send SMS", "Post", "Share", "Buy now", "Pay ₹499", "Place order", "Proceed to checkout", "Subscribe", "Delete", "Move to trash", "Remove from list", "Clear all", "Call", "Follow", "Like", "Accept all", "Install",
      "Sign in", "Log out", "Confirm", "Join group", "Reply", "भेजें", "हटाएं", "हटाएँ", "मिटाएं", "खरीदें", "कॉल करें", "सहमत हूँ")) assertTrue(label, asks(button(label)))
    assertTrue(asks(Item("button", "Yes, I want to send this message to everyone in the group", plainButton = true)))
    // Only the id gives it away.
    assertTrue(asks(button("", "com.x:id/send_message_button")))
    assertTrue(asks(button("Go for it", "com.x:id/btnBuy")))
  }

  @Test fun `looking around needs no question`() {
    for (label in listOf("Chats", "Search", "Settings", "Create contact", "Add", "New note", "Back", "Navigate up", "More options", "Save", "Cancel", "Compose", "Start chat", "Videos you might like", "Postcards", "Payal Sharma", "Calls", "खोजें", "सेटिंग"))
      assertFalse(label, asks(button(label)))
    // A chat in a list: opening it deletes nothing.
    assertFalse(asks(button("Asha, can you please delete the old photos from the shared album, 10:42")))
    assertFalse(asks(button("", "com.x:id/open_drawer")))
  }

  @Test fun `an OK is judged by what the screen asks`() {
    assertTrue(asks(button("OK"), text("Delete this note?")))
    assertTrue(asks(button("Yes"), text("Your order will be placed for ₹899")))
    assertTrue(asks(button("ठीक है"), text("यह नोट हटाएं?")))
    assertFalse(asks(button("OK"), text("Pick a colour")))
  }

  @Test fun `what it can't judge, it asks about`() {
    assertTrue(asks(button("")))
    assertTrue(asks(button("", "com.facebook:id/(name removed)")))
    assertTrue(asks(button("", "a.b:id/x1")))
    assertTrue(asks(button("送信")))
    assertTrue(asks(button("Отправить")))
    assertNotNull(mustAsk(button("Enviar"), emptyList(), known = false))
  }

  @Test fun `enter only goes unasked where it searches`() {
    assertFalse(enterMustAsk(Item("field", "Search contacts")))
    assertFalse(enterMustAsk(Item("field", "", "com.android.chrome:id/url_bar")))
    assertTrue(enterMustAsk(Item("field", "Message")))
    assertTrue(enterMustAsk(Item("field", "")))
  }

  @Test fun `typing never loses what was there`() {
    val note = Item("field", "Note", value = "Milk", lines = true)
    assertEquals("Milk\nEggs", typed(note, "Eggs", false))
    assertEquals("Eggs", typed(note, "Eggs", true))
    assertEquals("Milk", typed(note, "Milk", false)) // asked twice, typed once
    assertEquals("hello there", typed(Item("field", "Message"), "hello\nthere", false)) // a line break could send it
  }

  @Test fun `a button is found again only when it is surely the same one`() {
    val a = Item("button", "Edit", box = "1"); val b = Item("button", "Edit", box = "2")
    assertEquals(1, again(listOf(text("Hi"), button("Save")), button("Save")))
    assertEquals(1, again(listOf(a, b), b))
    assertEquals(-1, again(listOf(a, b), Item("button", "Edit", box = "3")))
    assertEquals(-1, again(listOf(button("Save")), button("Send")))
  }

  @Test fun `the screen in words`() {
    val items = listOf(text("New chat"), Item("field", "Message", value = "hi"), Item("switch", "Wi-Fi", on = true), button("", "a.b:id/sendButton"), button(""))
    assertEquals(listOf("New chat", "[1] field \"Message\": \"hi\"", "[2] switch \"Wi-Fi\": on", "[3] button \"send button\"", "[4] button \"no name\""), describe(items))
    assertEquals(listOf("On the screen: New chat", "Message: hi"), about(items))
    assertTrue(describe(List(900) { text("Something long enough $it") }).last().contains("more"))
  }
}
