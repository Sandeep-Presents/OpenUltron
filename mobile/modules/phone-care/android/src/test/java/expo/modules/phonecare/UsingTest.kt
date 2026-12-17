package expo.modules.phonecare

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The texts have the layout that Android 9 and 14 really print. */
class UsingTest {
  private val chrome = 10128
  private val owner = { name: String, process: String -> appOf(name, process, 0) { if (it == "com.android.chrome") chrome else null } }

  @Test fun `whose a process is`() {
    assertEquals(10143, owner("u0_a143", "anything"))
    assertEquals(10143, owner("u0_a143_sdksandbox", "anything"))
    assertEquals(chrome, owner("u0_i12", "com.android.chrome:sandboxed_process0:org.chromium.Service0:0"))
    assertEquals(ANDROID, owner("u0_i12", "com.gone:page"))
    assertEquals(SHELL, owner("shell", "top"))
    for (name in listOf("system", "root", "webview_zygote", "u10_a143", "u0_a99999999999", "")) assertEquals(name, ANDROID, owner(name, "com.android.chrome"))
    // An app can call its process what it likes, so its name is not believed.
    assertEquals(10150, owner("u0_a150", "com.android.chrome"))
  }

  private val top = """

Tasks: 219 total,   1 running, 218 sleeping,   0 stopped,   0 zombie
Mem:   2046740k total,  1712648k used,   334092k free,     9300k buffers
400%cpu   7%user 161%nice  50%sys 179%idle   0%iow   0%irq   4%sirq   0%host
  PID USER         %CPU[NAME]
 4143 u0_a51       90.0 com.google.android.apps.maps

Tasks: 219 total,   1 running, 218 sleeping,   0 stopped,   0 zombie
Mem:   2046740k total,  1712648k used,   334092k free,     9300k buffers
400%cpu  60%user   0%nice  40%sys 300%idle   0%iow   0%irq   0%sirq   0%host
  PID USER        [%CPU]NAME
 4590 u0_a128      40.0 com.android.chrome
 4591 u0_i3        20.0 com.android.chrome:sandboxed_process0:org.chromium.Service0:0
 1885 system       18.5 system_server
 4945 shell         7.4 top
   10 webview_zygote 0.0 webview_zygote
   11 u0_a51        0.0 com.google.android.apps.maps
"""

  @Test fun `the processor now, not since the start`() {
    val load = processor(top, owner)!!
    assertEquals(25.0, load.busy, 0.01)
    assertEquals(15.0, load.apps[chrome]!!, 0.01)
    assertFalse(10051 in load.apps)
    assertNull("one round says nothing about now", processor(top.substringBeforeLast("\nTasks"), owner))
    for (other in listOf("", "top: unknown option", "0%cpu 0%idle\n0%cpu 0%idle")) assertNull(processor(other, owner))
  }

  @Test fun `memory in use and memory kept ready`() {
    val ps = "  PID USER\n  885 system\n 2632 u0_a128\n 2928 u0_i7\n 1770 u0_a51\n"
    val said = "version,1\ntime,86944,86944\noom,native,285861,N/A\nproc,sys,system,885,108093,N/A,e\nproc,fore,com.android.chrome,2632,1000,N/A,a\n" +
      "proc,cached,com.android.chrome:sandboxed_process0,2928,500,120,e\nproc,cached,com.google.android.youtube,1770,2000,N/A,e\nproc,cached,just.ended,9999,700,N/A,e\nram,2046740,1056133,827218"
    val apps = memory(ps, said, owner)!!
    assertEquals(setOf(ANDROID, chrome, 10051), apps.keys)
    assertEquals(1500 * 1024.0, apps[chrome]!!.all, 0.1)
    assertEquals(500 * 1024.0, apps[chrome]!!.ready, 0.1)
    assertEquals(apps[10051]!!.all, apps[10051]!!.ready, 0.1)
    val twice = "proc,fore,com.android.chrome,2632,9000,N/A,a\nproc,cached,com.google.android.youtube,1770,8000,N/A,e\n" + said
    assertEquals("shared memory is not counted in full", 1500 * 1024.0, memory(ps, twice, owner)!![chrome]!!.all, 0.1)
    assertNull(memory(ps, "*** SERVICE 'meminfo' DUMP TIMEOUT (60000ms) EXPIRED ***", owner))
  }

  private val stats = "9,0,l,bt,0,7200000,3600000,9000000,5000000,1797398377547,0,0,10,3000000,3000000,0\n9,0,l,pwi,scrn,80,1,0,0\n9,0,l,pwi,uid,5,1,0,0\n9,1000,l,pwi,uid,15,1,0,0\n" +
    "9,10128,l,pwi,uid,60,0,0,0.0433\n9,10128,l,awl,900000,600000\n9,10051,l,pwi,uid,20,0,0,0\n9,1010128,l,pwi,uid,0,0,0,0\n9,10029,l,awl,50,40\n9,10128,l,pwi,scrn,99,1,0,0\n" +
    "9,10128,l,fg,800000,3\n9,10051,l,awl,4000000,0\n9,1000,l,awl,9000000,9000000\n"

  @Test fun `shares of the battery, and who kept the phone awake`() {
    val b = battery(stats, 0)!!
    assertEquals(7200000.0, b.on, 0.1)
    assertEquals(60.0, b.apps[chrome]!!.share, 0.01)
    assertEquals(900000.0, b.apps[chrome]!!.awake, 0.01)
    assertEquals("behind a notification", 4000000.0, b.apps[10051]!!.awake, 0.01)
    assertEquals(20.0, b.apps[ANDROID]!!.share, 0.01)
    assertEquals(0.0, b.apps[ANDROID]!!.awake, 0.01)
    assertEquals(0.0, b.apps[10029]!!.share, 0.01)
    assertNull("no figures yet", battery("9,0,l,bt,0,100,100,100,100,1,0,0,1,1,1,0\n9,0,l,pwi,uid,0,1,0,0", 0))
    assertNull(battery("", 0))
  }

  @Test fun `only the lines that are needed leave Android's report`() {
    val wanted = WANTED["battery"]!!
    assertTrue(stats.trim().lines().filter { wanted.matches(it) }.size == 10)
    for (other in listOf("9,0,i,vers,36,211,x,y", "9,10128,l,wl,*job*/com.example/.Sync,0,f,0", "9,10128,l,pr,com.example:private,1,2", "9,hsp,1,10128,\"com.example\"")) assertFalse(other, wanted.matches(other))
  }

  @Test fun `looking changes nothing`() {
    for (look in listOf("processor", "processes", "memory", "battery")) {
      assertNotNull(look, commandFor(look, "", 0))
      assertNull(look, commandFor(look, "com.example.app", 0))
      assertTrue(look, commandFor(look, "", 0)!!.none { it.startsWith("--") || it in setOf("reset", "set", "trim", "kill") })
    }
  }
}
