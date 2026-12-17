package expo.modules.phonecare

import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.ParcelFileDescriptor
import android.os.Process
import android.util.AtomicFile
import android.util.Log
import java.io.File
import java.net.NetworkInterface

private const val INSIDE = "10.215.173.1"
private const val NOWHERE = "10.215.173.2"
private const val CHANNEL = "internet-block"
private const val NOTE = 7303
private const val CHECK = 7303
private const val QUARTER = 15 * 60_000L

/** The apps without internet, in a file because the app and [NetBlock] are two processes. */
class BlockList(context: Context) {
  private val file = AtomicFile(File(context.filesDir, "no-internet"))

  /** The first line says whether blocking is wanted: Android's own "Disconnect" switches it off. */
  private fun lines() = runCatching { String(file.readFully()).lines() }.getOrDefault(emptyList())
  fun wanted() = lines().firstOrNull() == "on"
  fun apps() = lines().drop(1).filter { it.isNotEmpty() }.toSet()

  fun save(wanted: Boolean, apps: Set<String>) {
    val out = file.startWrite()
    out.write((listOf(if (wanted) "on" else "off") + apps.sorted()).joinToString("\n").toByteArray())
    file.finishWrite(out)
  }
}

/**
 * The number of the block's own network, or 0 when there is no block. Asked of the phone itself, so a stopped
 * service can't look like a running one. Every change of the block makes a new network with a new number.
 */
fun blocking(): Int = runCatching {
  NetworkInterface.getNetworkInterfaces().asSequence().filter { i -> i.inetAddresses.asSequence().any { it.hostAddress == INSIDE } }.maxOfOrNull { it.index }
}.getOrNull() ?: 0

/** Is a VPN on that isn't the block? A phone has room for one, and the owner's own goes first. */
@Suppress("DEPRECATION")
fun otherVpn(context: Context): Boolean {
  val network = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
  return blocking() == 0 && network.allNetworks.any { network.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }
}

/**
 * Will Android ask the owner before the block can start? Read from Android's own note of the answer:
 * VpnService.prepare() would also tell, but it disconnects another VPN on the way.
 */
@Suppress("DEPRECATION")
fun mustAsk(context: Context) = runCatching {
  (context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager)
    .checkOpNoThrow("android:activate_vpn", Process.myUid(), context.packageName) != AppOpsManager.MODE_ALLOWED
}.getOrDefault(true)

/** Looks every quarter of an hour, while apps are blocked, whether they still are: battery savers may end the block's process. */
private fun keepChecking(context: Context, on: Boolean) {
  val jobs = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
  if (!on) return jobs.cancel(CHECK)
  if (jobs.getPendingJob(CHECK) != null) return
  jobs.schedule(JobInfo.Builder(CHECK, ComponentName(context, NetBlockCheck::class.java)).setPeriodic(QUARTER).setPersisted(true).build())
}

/** Puts the block back if it should be on and isn't, or says that it is off. */
fun putBack(context: Context, done: () -> Unit) {
  val app = context.applicationContext
  val list = BlockList(app)
  if (!list.wanted() || list.apps().isEmpty() || blocking() != 0) return done()
  if (otherVpn(app) || mustAsk(app) || VpnService.prepare(app) != null) {
    // Another VPN is on, or Android forgot that this one was allowed. Both are for the owner to decide.
    list.save(false, list.apps())
    keepChecking(app, false)
    tellItIsOff(app)
    return done()
  }
  // Android 8 and later may refuse to start a service from the background, but not to bind to one.
  // Once the block is on, Android holds on to the service itself.
  val link = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
      app.unbindService(this)
      if (blocking() == 0) tellItIsOff(app)
      done()
    }
    override fun onServiceDisconnected(name: ComponentName) = Unit
  }
  if (!app.bindService(Intent(app, NetBlock::class.java), link, Context.BIND_AUTO_CREATE)) {
    tellItIsOff(app)
    done()
  }
}

/** A block that ends without the owner doing it here must not go unnoticed. */
private fun tellItIsOff(context: Context) {
  val notifications = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
  val note = if (Build.VERSION.SDK_INT >= 26) {
    notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Internet block", NotificationManager.IMPORTANCE_DEFAULT))
    Notification.Builder(context, CHANNEL)
  } else {
    @Suppress("DEPRECATION")
    Notification.Builder(context)
  }
  val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
  notifications.notify(
    NOTE,
    note.setSmallIcon(android.R.drawable.stat_sys_warning).setContentTitle("The internet block is off")
      .setContentText("The apps you blocked can go online. To block them again: Phone care, Apps.")
      .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE)).setAutoCancel(true).build(),
  )
}
fun forgetItWasOff(context: Context) = (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTE)

/**
 * Takes the internet away from the chosen apps, without root or Shizuku. Android
 * sends their traffic, and only theirs, into a VPN that leads nowhere. Nothing is
 * read, so no app is watched, and every other app keeps its normal connection.
 */
class NetBlock : VpnService() {
  private var tunnel: ParcelFileDescriptor? = null

  /** An app that is installed again gets a new identity, which this block would miss. So it leaves the list when it goes. */
  private val gone = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val list = BlockList(context)
      val id = intent.data?.schemeSpecificPart
      if (id !in list.apps() || intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)) return
      val rest = list.apps().filter { it != id }.toSet()
      list.save(list.wanted() && rest.isNotEmpty(), rest)
      start()
    }
  }

  override fun onCreate() {
    super.onCreate()
    registerReceiver(gone, IntentFilter(Intent.ACTION_PACKAGE_REMOVED).apply { addDataScheme("package") })
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = start()

  /** Android itself binds to a VPN that is on. The only other one who binds is [putBack]. */
  override fun onBind(intent: Intent): IBinder? = if (intent.action == SERVICE_INTERFACE) super.onBind(intent) else Binder().also { start() }

  private fun start(): Int {
    val list = BlockList(this)
    val next = if (list.wanted()) runCatching { block(list.apps()) }.onFailure { Log.w("NetBlock", it) }.getOrNull() else null
    tunnel?.close()
    tunnel = next
    keepChecking(this, list.wanted() && list.apps().isNotEmpty())
    if (next != null) return START_STICKY
    stopSelf()
    return START_NOT_STICKY
  }

  private fun block(apps: Set<String>): ParcelFileDescriptor? {
    val vpn = Builder().setSession("Ultron internet block")
      .addAddress(INSIDE, 32).addRoute("0.0.0.0", 0)
      .addAddress("fd5a:7e11:b10c::1", 128).addRoute("::", 0)
      .addDnsServer(NOWHERE)
    if (Build.VERSION.SDK_INT >= 29) vpn.setMetered(false)
    val found = apps.count {
      try {
        vpn.addAllowedApplication(it)
        true
      } catch (_: PackageManager.NameNotFoundException) {
        false // uninstalled
      }
    }
    // Without any app, this would be a VPN for every app.
    return if (found > 0) vpn.establish() else null
  }

  /** The owner disconnected it in Android's settings, or another VPN took over: stays off until they say so. */
  override fun onRevoke() {
    val list = BlockList(this)
    if (list.wanted()) tellItIsOff(this)
    list.save(false, list.apps())
    keepChecking(this, false)
    super.onRevoke()
  }

  override fun onDestroy() {
    unregisterReceiver(gone)
    tunnel?.close()
    tunnel = null
    super.onDestroy()
  }
}

/** Puts the block back after a restart, and after an update of Ultron. */
class NetBlockStarter : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val turn = goAsync()
    putBack(context) { turn.finish() }
  }
}

class NetBlockCheck : JobService() {
  override fun onStartJob(job: JobParameters): Boolean {
    putBack(this) { jobFinished(job, false) }
    return true
  }

  override fun onStopJob(job: JobParameters) = false
}
