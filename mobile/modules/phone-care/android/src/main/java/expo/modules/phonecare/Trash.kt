package expo.modules.phonecare

import java.io.File
import java.io.IOException
import java.util.Properties
import java.util.UUID

class Trashed(val id: String, val root: File, val original: File, val size: Long, val at: Long)

/**
 * A hidden folder on the same storage, so moving a file there is a rename: instant,
 * needs no free space, and can be undone. The note beside each file says where it
 * came from; it is written first, so no file is ever there without one.
 */
class Trash(private val roots: List<File>) {
  private fun folder(root: File) = File(root, FOLDER)

  fun put(root: File, file: File, size: Long, now: Long = System.currentTimeMillis()): String {
    val folder = folder(root)
    if (!folder.isDirectory && !folder.mkdirs()) throw IOException("The trash folder could not be made.")
    File(folder, ".nomedia").createNewFile() // keeps trashed photos out of the gallery
    val id = UUID.randomUUID().toString()
    val note = File(folder, "$id.note")
    val words = Properties()
    words["path"] = file.relativeTo(root).invariantSeparatorsPath
    words["size"] = size.toString()
    words["at"] = now.toString()
    note.outputStream().use { words.store(it, null) }
    if (!file.renameTo(File(folder, id))) {
      note.delete()
      throw IOException("Android did not let it be moved.")
    }
    return id
  }

  fun list(): List<Trashed> = roots.flatMap { root ->
    folder(root).listFiles { f -> f.extension == "note" }.orEmpty().mapNotNull { read(root, it) }
  }.sortedByDescending { it.at }

  private fun read(root: File, note: File): Trashed? {
    val words = Properties()
    try {
      note.inputStream().use { words.load(it) }
    } catch (_: Exception) {
      return null
    }
    val path = words.getProperty("path") ?: return null
    val original = File(root, path)
    // A note is only a file that other apps could write: never follow it out of the storage.
    if (path.split('/').any { it == ".." } || !File(note.parentFile, note.nameWithoutExtension).exists()) return null
    return Trashed(note.nameWithoutExtension, root, original, words.getProperty("size")?.toLongOrNull() ?: 0, words.getProperty("at")?.toLongOrNull() ?: 0)
  }

  private fun one(id: String) = list().firstOrNull { it.id == id } ?: throw IOException("It is no longer in the trash.")

  /** Put it back; beside, never over, a new file with the same name. */
  fun restore(id: String): File {
    val item = one(id)
    var target = item.original
    var n = 1
    while (target.exists()) {
      val ext = item.original.extension
      target = File(item.original.parentFile, "${item.original.nameWithoutExtension} (${n++})" + if (ext.isEmpty()) "" else ".$ext")
    }
    target.parentFile?.mkdirs()
    if (!File(folder(item.root), id).renameTo(target)) throw IOException("Android did not let it be put back.")
    File(folder(item.root), "$id.note").delete()
    return target
  }

  /** Gone for good. Returns the bytes this freed. */
  fun delete(id: String): Long {
    val item = one(id)
    if (!File(folder(item.root), id).deleteRecursively()) throw IOException("Android did not let it be deleted.")
    File(folder(item.root), "$id.note").delete()
    return item.size
  }

  /** Returns what it deleted. */
  fun deleteOlderThan(days: Int, now: Long = System.currentTimeMillis()): List<Trashed> =
    list().filter { it.at < now - days * 24L * 3600 * 1000 && runCatching { delete(it.id) }.isSuccess }

  companion object {
    const val FOLDER = ".ultron-trash"
    const val DAYS = 30
  }
}

/** What was done, newest first, for the owner to look back at. */
class History(private val file: File) {
  @Synchronized fun add(what: String, names: List<String>, bytes: Long, now: Long = System.currentTimeMillis(), app: String = "", permissions: List<String> = emptyList()) {
    if (names.isEmpty()) return
    val some = names.take(3).joinToString(", ") { it.replace(BREAKS, " ") } + if (names.size > 3) " and ${names.size - 3} more" else ""
    file.writeText((listOf("$now\t$what\t$bytes\t$some\t$app\t${permissions.joinToString(",")}") + lines()).take(LINES).joinToString("\n"))
  }

  /** Time, what, bytes, names, then the app and its permissions for a change that can be undone. */
  fun list(): List<List<String>> = lines().map { it.split('\t') }.filter { it.size >= 4 }.map { (it + listOf("", "")).take(6) }.filter { it[0].toLongOrNull() != null && it[2].toLongOrNull() != null }

  private fun lines() = if (file.exists()) file.readLines() else emptyList()

  private companion object {
    const val LINES = 200
    val BREAKS = Regex("\\p{Cntrl}")
  }
}

/**
 * Move what the owner picked to the trash. Only things from the last scan can be
 * named, each is checked again first, and the last copy of a duplicate always stays.
 */
fun discard(scan: Scan, ids: List<Int>, trash: Trash, installed: Set<String> = emptySet()): Triple<List<String>, Long, Map<Int, String>> {
  val moved = ArrayList<String>()
  val failed = LinkedHashMap<Int, String>()
  var bytes = 0L
  for (id in ids.distinct()) {
    val one = scan.get(id)
    when {
      one == null -> failed[id] = "Scan again first."
      !one.unchanged() -> failed[id] = "It changed since the scan."
      LEFTOVER in one.kinds && one.file.name in installed -> failed[id] = "This app is installed again."
      one.group != 0 && scan.otherCopies(one).isEmpty() -> failed[id] = "This is the last copy."
      else -> try {
        moved += trash.put(one.root, one.file, one.size)
        bytes += one.size
      } catch (e: IOException) {
        failed[id] = e.message ?: "It could not be moved."
      }
    }
  }
  return Triple(moved, bytes, failed)
}
