package expo.modules.phonecare

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ActionsTest {
  private val switches = listOf("wifi", "bluetooth", "mobile_data").flatMap { listOf("${it}_on", "${it}_off") }

  @Test fun `every action has one exact command`() {
    for (action in APP_ACTIONS) assertNotNull(action, commandFor(action, "com.example.app", 0))
    for (action in switches + "limited" + "clear_caches") assertNotNull(action, commandFor(action, "", 0))
    assertEquals(listOf("pm", "disable-user", "--user", "10", "com.example.app"), commandFor("freeze", "com.example.app", 10))
  }

  @Test fun `nothing else can be run`() {
    for (action in listOf("", "sh", "clear", "uninstall", "install", "disable", "FREEZE", "freeze ", "wifi")) {
      assertNull(action, commandFor(action, "", 0))
      assertNull(action, commandFor(action, "com.example.app", 0))
    }
  }

  @Test fun `an app name can't carry a second command or an option`() {
    for (app in listOf("", "app", "--user", "com.a;reboot", "com.a b", "com.a\nreboot", "com.a\$(id)", "com.a`id`", "com.a/.b", "../x", "com..a", "com.a.", "-com.a")) {
      for (action in APP_ACTIONS) assertNull("$action $app", commandFor(action, app, 0))
    }
    for (action in switches + "clear_caches") assertNull(action, commandFor(action, "com.example.app", 0))
  }

  @Test fun `only known permissions, and only for an app`() {
    val camera = "android.permission.CAMERA"
    assertEquals(listOf("pm", "revoke", "--user", "0", "com.example.app", camera), commandFor("revoke", "com.example.app", 0, camera))
    for (bad in listOf("", "CAMERA", "android.permission.WRITE_SECURE_SETTINGS", "$camera --all", "--all")) assertNull(bad, commandFor("grant", "com.example.app", 0, bad))
    assertNull(commandFor("grant", "", 0, camera))
    assertNull(commandFor("freeze", "com.example.app", 0, camera))
    assertNull(commandFor("wifi_on", "", 0, camera))
  }

  @Test fun `switching location on never means all the time`() {
    assertEquals(listOf("android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"), toGive(PERMISSION_GROUPS["location"]!!))
  }

  @Test fun `built-in apps only go when the list clears them`() {
    val nobody = { _: String -> null }
    assertNull(whyNot(BuiltIn(SAFE, "", emptyList()), "remove", "App", nobody))
    assertNull(whyNot(BuiltIn(CAREFUL, "", emptyList()), "freeze", "App", nobody))
    assertNotNull(whyNot(BuiltIn(CAREFUL, "", emptyList()), "remove", "App", nobody))
    for (rating in listOf("Expert", "Unsafe", "")) assertNotNull(rating, whyNot(BuiltIn(rating, "", emptyList()), "freeze", "App", nobody))
    assertNotNull(whyNot(null, "freeze", "App", nobody))
    val camera = { id: String -> if (id == "com.camera") "Camera" else null }
    assertEquals("Camera needs App, so I leave it alone.", whyNot(BuiltIn(SAFE, "", listOf("com.x", "com.camera")), "remove", "App", camera))
  }

  @Test fun `no command erases an app's data`() {
    for (action in APP_ACTIONS) assertFalse("clear" in commandFor(action, "com.example.app", 0)!!)
    assertEquals(listOf("pm", "uninstall", "-k", "--user", "0", "com.example.app"), commandFor("remove", "com.example.app", 0))
    assertEquals("trim-caches", commandFor("clear_caches", "", 0)!![1])
  }
}
