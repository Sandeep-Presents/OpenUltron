package expo.modules.phonecare

/*
 * Who uses the processor, memory and battery: what Android's own tools print, added up per app. An app is its uid here.
 * What doesn't look as expected gives null, never a guess: the idea, and what to look for in these texts, is from
 * ProcessLens (MIT), see NOTICE. No Android classes here, so it can be tested.
 */

/** Everything that isn't an app of this owner: Android itself, and other users of the phone. */
const val ANDROID = 0
/** Whoever works for Shizuku or a computer: here, that is the measuring itself. */
const val SHELL = 2000
private const val PER_USER = 100_000
private const val FIRST_APP = 10_000

private val APP = Regex("^u(\\d+)_a(\\d+)")
private val ALONE = Regex("^u\\d+_(i|ai)\\d+")
private val TOTAL = Regex("^\\s*(\\d+)%cpu\\s.*?\\s(\\d+)%idle")
private val SPACE = Regex("\\s+")

private fun mine(uid: Int, user: Int) = if (uid / PER_USER == user && uid % PER_USER >= FIRST_APP) uid else ANDROID

/** "u0_a143" is app 10143. A browser's page runs under a throwaway name, "u0_i12": only its process name tells whose it is. */
fun appOf(name: String, process: String, user: Int, owner: (String) -> Int?): Int {
  if (name == "shell") return SHELL
  APP.find(name)?.let { m ->
    val (u, id) = m.destructured
    return mine((u.toIntOrNull() ?: return ANDROID) * PER_USER + FIRST_APP + (id.toIntOrNull() ?: return ANDROID), user)
  }
  return if (ALONE.containsMatchIn(name)) owner(process.substringBefore(':')) ?: ANDROID else ANDROID
}

/** The packages in a list that may have other lines in it. */
fun ids(said: String) = said.lines().map { it.trim() }.filter { '.' in it && ' ' !in it }

/** In percent of the whole processor, all its cores together. */
class Load(val busy: Double, val apps: Map<Int, Double>)

/** `top -b -n 2`: the first round counts from the start of each process, so only the second one is about now. */
fun processor(said: String, app: (name: String, process: String) -> Int): Load? {
  val lines = said.lines()
  val heads = lines.indices.filter { TOTAL.containsMatchIn(lines[it]) }
  if (heads.size < 2) return null
  val (all, idle) = TOTAL.find(lines[heads.last()])!!.destructured.toList().map { it.toDouble() }
  if (all <= 0) return null
  val apps = HashMap<Int, Double>()
  for (line in lines.drop(heads.last() + 1)) {
    val part = line.trim().split(SPACE, 4)
    if (part.size < 4 || part[0].toIntOrNull() == null) continue
    val use = part[2].toDoubleOrNull() ?: continue
    if (use > 0) apps.merge(app(part[1], part[3]), use * 100 / all, Double::plus)
  }
  return Load(((all - idle) * 100 / all).coerceIn(0.0, 100.0), apps)
}

/** In bytes. *ready*: held by what isn't running, so Android takes it back as soon as it needs it. */
class Held(val all: Double, val ready: Double)

/**
 * `ps -A -o PID,USER` and `dumpsys meminfo -c`, whose lines are: proc, how needed, name, pid, kB, swapped kB, …
 * Newer Android versions list every process twice. The first list counts memory that processes share in full for each
 * of them, which adds up to more than the phone has; the last one divides it, so that one counts.
 */
fun memory(processes: String, said: String, app: (name: String, process: String) -> Int): Map<Int, Held>? {
  val names = processes.lines().mapNotNull { line -> line.trim().split(SPACE).takeIf { it.size == 2 && it[0].toIntOrNull() != null } }.associate { it[0] to it[1] }
  val apps = HashMap<Int, Held>()
  val last = said.lines().map { it.trim().split(',') }.filter { it.size >= 6 && it[0] == "proc" }.associateBy { it[3] }
  for (part in last.values) {
    val bytes = (part[4].toDoubleOrNull() ?: continue) * 1024
    val name = names[part[3]] ?: continue // it ended in between
    apps.merge(app(name, part[2]), Held(bytes, if (part[1] == "cached") bytes else 0.0)) { a, b -> Held(a.all + b.all, a.ready + b.ready) }
  }
  return apps.ifEmpty { null }
}

/** *share*: in percent of what all apps and Android used. *awake*: ms that it kept the phone from sleeping with the screen off. */
class Drain(val share: Double, val awake: Double)
/** *on*: ms on battery since the last full charge. */
class Battery(val on: Double, val apps: Map<Int, Drain>)

/**
 * `dumpsys batterystats -c`. Lines are: version, uid, "l" for since the last charge, what it is about, its figures.
 * "awl" counts only while the screen is off. Its second figure leaves out apps that run behind a notification, like music.
 */
fun battery(said: String, user: Int): Battery? {
  var on: Double? = null
  val used = HashMap<Int, Double>()
  val awake = HashMap<Int, Double>()
  for (line in said.lines()) {
    val part = line.trim().split(',')
    if (part.size < 6 || part[2] != "l") continue
    val app = mine(part[1].toIntOrNull() ?: continue, user)
    when {
      part[3] == "bt" -> on = part[5].toDoubleOrNull()
      part[3] == "pwi" && part[4] == "uid" -> used.merge(app, part[5].toDoubleOrNull() ?: continue, Double::plus)
      part[3] == "awl" && app != ANDROID -> awake[app] = part[4].toDoubleOrNull() ?: continue
    }
  }
  val all = used.values.sum()
  if (on == null || all <= 0) return null
  return Battery(on, (used.keys + awake.keys).associateWith { Drain((used[it] ?: 0.0) * 100 / all, awake[it] ?: 0.0) })
}
