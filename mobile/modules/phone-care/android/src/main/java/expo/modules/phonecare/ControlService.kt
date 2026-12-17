package expo.modules.phonecare

import android.content.Context
import android.os.Binder
import android.os.Process
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.system.exitProcess

/**
 * Runs in a process that Shizuku starts, with the access a computer has over USB.
 * It can do what [commandFor] lists, and only for Ultron. The design, a service
 * with a fixed job and a limited life, is from OpenSweep (MIT), see NOTICE.
 */
class ControlService(context: Context) : IControlService.Stub() {
  private val owner = context.applicationInfo.uid

  init {
    // Never left running with extra access if Ultron goes away without saying so.
    thread(isDaemon = true) {
      Thread.sleep(LIFE_MS)
      exitProcess(0)
    }
  }

  override fun run(action: String, app: String, permission: String): String {
    if (Binder.getCallingUid() != owner) throw SecurityException("Unexpected caller")
    val command = commandFor(action, app, owner / 100_000, permission) ?: throw SecurityException("Not on the list")
    val process = ProcessBuilder(listOf("/system/bin/${command[0]}") + command.drop(1)).redirectErrorStream(true).start()
    var said = ""
    // Read while it runs: a command that prints a lot would otherwise wait forever. Whole lines only, so no number is cut short.
    val reader = thread {
      val wanted = WANTED[action]
      val lines = StringBuilder()
      runCatching {
        process.inputStream.bufferedReader().forEachLine { if ((wanted == null || wanted.matches(it)) && lines.length + it.length < MOST) lines.append(it).append('\n') }
      }
      said = lines.toString()
    }
    if (!process.waitFor(RUN_S, TimeUnit.SECONDS)) {
      process.destroyForcibly()
      return "-1\ntimed out"
    }
    reader.join(2000)
    return "${process.exitValue()}\n$said"
  }

  override fun destroy() {
    val caller = Binder.getCallingUid()
    if (caller != owner && caller != Process.myUid()) throw SecurityException("Unexpected caller")
    exitProcess(0)
  }

  private companion object {
    const val RUN_S = 90L
    const val MOST = 200_000 // Android passes at most 1 MB between two processes
    const val LIFE_MS = 120_000L
  }
}
