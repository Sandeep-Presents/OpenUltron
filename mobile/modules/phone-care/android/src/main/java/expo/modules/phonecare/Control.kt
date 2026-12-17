package expo.modules.phonecare

import android.content.ComponentName
import android.content.Context
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.IBinder
import android.os.Process
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import rikka.shizuku.Shizuku

const val SHIZUKU = "moe.shizuku.privileged.api"
private const val ASK = 7302

/** Ultron's side of Shizuku: is it there, may we use it, and one action at a time. */
class Control(private val context: Context) {
  private val one = Mutex()

  /** "missing", "stopped", "old", "ask", "refused" or "ready". */
  fun state(): String = try {
    when {
      !Shizuku.pingBinder() -> if (installed()) "stopped" else "missing"
      Shizuku.isPreV11() || Shizuku.getVersion() < 13 -> "old"
      Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED -> "ready"
      Shizuku.shouldShowRequestPermissionRationale() -> "refused"
      else -> "ask"
    }
  } catch (_: RuntimeException) {
    "stopped" // it went away in between
  }

  private fun installed() = runCatching { context.packageManager.getPackageInfo(SHIZUKU, 0) }.isSuccess

  /** Shizuku's own "allow?" question. */
  suspend fun ask(): Boolean {
    if (state() != "ask") return state() == "ready"
    val answer = CompletableDeferred<Boolean>()
    val listener = Shizuku.OnRequestPermissionResultListener { code, result ->
      if (code == ASK) answer.complete(result == PackageManager.PERMISSION_GRANTED)
    }
    Shizuku.addRequestPermissionResultListener(listener)
    return try {
      Shizuku.requestPermission(ASK)
      withTimeoutOrNull(120_000) { answer.await() } ?: false
    } finally {
      Shizuku.removeRequestPermissionResultListener(listener)
    }
  }

  /** What the command printed. Success here is only Android's word: the caller checks the result itself. */
  suspend fun run(action: String, app: String = "", permissions: List<String> = listOf("")): String =
    each(permissions.map { Triple(action, app, it) }).joinToString("\n")
  suspend fun read(vararg actions: String): List<String> = each(actions.map { Triple(it, "", "") })

  private suspend fun each(commands: List<Triple<String, String, String>>): List<String> = one.withLock {
    val link = connect(ControlService::class.java, "control")
    try {
      withContext(Dispatchers.IO) {
        commands.map { (action, app, permission) ->
          val reply = IControlService.Stub.asInterface(link.binder).run(action, app, permission)
          val code = reply.substringBefore('\n')
          if (code != "0") throw CareException(if (code == "-1") "That took too long, so I stopped it." else "Your phone refused that.")
          reply.substringAfter('\n')
        }
      }
    } catch (e: CareException) {
      throw e
    } catch (_: android.os.RemoteException) {
      throw CareException("Shizuku stopped in the middle of that.")
    } catch (e: CancellationException) {
      throw e
    } catch (_: RuntimeException) {
      throw CareException("Shizuku couldn't do that.")
    } finally {
      link.close()
    }
  }

  /** One of Ultron's services, in a process that Shizuku starts. Closing the link ends that process. */
  class Link(val binder: IBinder, val close: () -> Unit)

  suspend fun connect(kind: Class<*>, name: String): Link {
    if (state() != "ready") throw CareException("Shizuku isn't running. Open it and start it again.")
    val bound = CompletableDeferred<IBinder>()
    val connection = object : ServiceConnection {
      override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
        if (binder != null) bound.complete(binder) else bound.completeExceptionally(CareException("Shizuku didn't answer."))
      }
      override fun onServiceDisconnected(name: ComponentName?) {
        bound.completeExceptionally(CareException("Shizuku stopped."))
      }
    }
    val service = Shizuku.UserServiceArgs(ComponentName(context.packageName, kind.name))
      .daemon(false).processNameSuffix(name).version(3).tag("ultron-$name-${Process.myUid()}-${System.nanoTime()}")
    val close = { runCatching { Shizuku.unbindUserService(service, connection, true) }; Unit }
    try {
      Shizuku.bindUserService(service, connection)
      val binder = withTimeoutOrNull(20_000) { bound.await() } ?: throw CareException("Shizuku didn't answer. Open it and start it again.")
      return Link(binder, close)
    } catch (e: Exception) {
      close()
      throw if (e is CareException || e is CancellationException) e else CareException("Shizuku couldn't do that.")
    }
  }
}
