// The categories, the "keep one copy" rule and the re-check before a file is
// touched follow OpenSweep (https://github.com/dinesh-devkota/OpenSweep),
// Copyright (c) 2026 OpenSweep contributors, MIT License. See modules/phone-care/NOTICE.
package expo.modules.phonecare

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.CancellationException

/** A file, or the whole folder of a removed app, as it was when it was found. */
class Found(val id: Int, val root: File, val file: File, val size: Long, val modified: Long) {
  val kinds = sortedSetOf<String>()
  /** Files with the same number have the same content. */
  var group = 0
  var keep = false

  /** Still the same thing that was shown to the owner. */
  fun unchanged(): Boolean = when {
    LEFTOVER in kinds -> file.isDirectory
    else -> file.isFile && file.length() == size && file.lastModified() == modified
  }
}

class Scan(val found: List<Found>, val files: Int, val bytesByType: Map<String, Long>, val unreadable: Int) {
  private val byId = found.associateBy { it.id }
  fun get(id: Int): Found? = byId[id]
  /** The other copies of *one* that are still there. */
  fun otherCopies(one: Found): List<Found> =
    if (one.group == 0) emptyList() else found.filter { it.group == one.group && it.id != one.id && it.unchanged() }
}

const val JUNK = "junk"
const val LEFTOVER = "leftover"
const val DUPLICATE = "duplicate"
const val APK = "apk"
const val DOWNLOAD = "download"
const val LARGE = "large"
val KINDS = listOf(JUNK, LEFTOVER, DUPLICATE, APK, DOWNLOAD, LARGE)

private const val DAY = 24L * 3600 * 1000
private const val LARGE_BYTES = 50L * 1024 * 1024
private const val COPY_BYTES = 100L * 1024 // smaller copies free too little to be worth reading
private const val EDGE = 64 * 1024
private const val CHUNK = 512 * 1024 // fewer trips through Android's storage layer

private val TYPES = mapOf(
  "photos" to setOf("jpg", "jpeg", "png", "webp", "heic", "heif", "avif", "gif", "dng", "raw"),
  "videos" to setOf("mp4", "m4v", "mkv", "webm", "mov", "3gp", "avi", "mpeg", "mpg", "ts"),
  "audio" to setOf("mp3", "m4a", "aac", "ogg", "opus", "flac", "wav", "amr"),
  "documents" to setOf("pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "epub"),
  "archives and installers" to setOf("zip", "rar", "7z", "tar", "gz", "apk", "apks", "apkm", "xapk", "obb", "iso"),
)
private val APKS = setOf("apk", "apks", "apkm", "xapk")
private val HALF_DONE = setOf("tmp", "temp", "crdownload", "part", "partial")

/** Chats leave photos and backups behind that are the owner's, not rubbish. */
private val CHATS = listOf("whatsapp", "telegram", "securesms", "signal", "viber", "imoim", "facebook.orca", "tencent.mm", "line.android", "snapchat", "discord")

/**
 * Walks shared storage once and sorts what it finds. Plain Java files only, so it
 * runs on every Android version and in tests. Shared storage has no links to follow.
 */
class Scanner(
  private val roots: List<File>,
  /** Every package on the phone; null when unknown, and then nothing is called a leftover. */
  private val installed: Set<String>?,
  private val now: Long = System.currentTimeMillis(),
  private val cancelled: () -> Boolean = { false },
  private val progress: (files: Int, stage: String) -> Unit = { _, _ -> },
) {
  private val found = ArrayList<Found>()
  private val candidates = HashMap<Long, MutableList<Found>>()
  private val bytes = LinkedHashMap<String, Long>()
  private var files = 0
  private var unreadable = 0
  private var lastId = 0

  fun run(): Scan {
    for (root in roots) walk(root)
    copies()
    return Scan(found.sortedByDescending { it.size }, files, bytes, unreadable)
  }

  private fun check() {
    if (cancelled()) throw CancellationException()
  }

  private fun walk(root: File) {
    val todo = ArrayDeque<Pair<File, List<String>>>()
    todo.add(root to emptyList())
    while (todo.isNotEmpty()) {
      check()
      val (folder, path) = todo.removeLast()
      val children = folder.listFiles()
      if (children == null) {
        unreadable++
        continue
      }
      for (child in children) {
        val name = child.name
        val here = path + name
        if (hidden(name)) continue
        if (child.isDirectory) {
          when {
            path.isEmpty() && name.equals("Android", true) -> android(root, child, todo)
            backup(here) -> Unit
            else -> todo.add(child to here)
          }
        } else if (child.isFile) file(root, child, here)
      }
    }
  }

  /** Android/ belongs to the apps. Only the media of installed apps is looked into. */
  private fun android(root: File, folder: File, todo: ArrayDeque<Pair<File, List<String>>>) {
    for (part in listOf("data", "obb", "media")) {
      for (app in File(folder, part).listFiles() ?: continue) {
        check()
        if (!app.isDirectory || hidden(app.name)) continue
        val gone = installed != null && app.name !in installed && PACKAGE.matches(app.name)
        if (gone && !chat(app.name)) {
          val size = sizeOf(app)
          if (size > 0) add(root, app, size, LEFTOVER)
        } else if (part == "media") todo.add(app to listOf("Android", "media", app.name))
      }
    }
  }

  private fun file(root: File, file: File, path: List<String>) {
    val size = file.length()
    val modified = file.lastModified()
    val ext = file.extension.lowercase(Locale.ROOT)
    files++
    if (files % 200 == 0) {
      check()
      progress(files, "looking")
    }
    val type = TYPES.entries.firstOrNull { ext in it.value }?.key ?: "other files"
    bytes[type] = (bytes[type] ?: 0) + size
    if (size == 0L) return

    val age = now - modified
    val kinds = buildList {
      if (junk(file.name, ext, age)) add(JUNK)
      if (ext in APKS) add(APK)
      if (path.size > 1 && path[0].lowercase(Locale.ROOT) in DOWNLOADS && !file.name.startsWith(".") && age > 90 * DAY) add(DOWNLOAD)
      if (size >= LARGE_BYTES) add(LARGE)
    }
    if (kinds.isNotEmpty()) add(root, file, size, *kinds.toTypedArray())
    if (size >= COPY_BYTES && JUNK !in kinds) {
      val one = if (kinds.isEmpty()) Found(++lastId, root, file, size, modified) else found.last()
      candidates.getOrPut(size) { ArrayList(1) }.add(one)
    }
  }

  private fun add(root: File, file: File, size: Long, vararg kinds: String) {
    found += Found(++lastId, root, file, size, file.lastModified()).also { it.kinds += kinds }
  }

  /** Same size, then same first and last 64 KB, then the same SHA-256 of everything. */
  private fun copies() {
    val known = found.mapTo(HashSet()) { it.id }
    var group = 0
    val same = candidates.values.filter { it.size > 1 }
    candidates.clear()
    progress(files, "comparing")
    for (bySize in same) {
      for (byEdges in bySize.groupBy { digest(it, whole = false) }) {
        if (byEdges.key == null || byEdges.value.size < 2) continue
        for (equal in byEdges.value.groupBy { digest(it, whole = true) }) {
          if (equal.key == null || equal.value.size < 2) continue
          group++
          val best = equal.value.minWith(compareBy({ rank(it.file) }, { it.modified }, { it.file.path.length }, { it.file.path }))
          for (one in equal.value) {
            one.group = group
            one.keep = one === best
            one.kinds += DUPLICATE
            if (known.add(one.id)) found += one
          }
        }
      }
    }
  }

  private fun digest(one: Found, whole: Boolean): String? {
    check()
    return try {
      val sha = MessageDigest.getInstance("SHA-256")
      val buffer = ByteArray(if (whole) CHUNK else EDGE)
      if (whole) {
        one.file.inputStream().use { input ->
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            check()
            sha.update(buffer, 0, n)
          }
        }
      } else {
        java.io.RandomAccessFile(one.file, "r").use { input ->
          sha.update(buffer, 0, input.read(buffer).coerceAtLeast(0))
          input.seek((one.size - EDGE).coerceAtLeast(0))
          sha.update(buffer, 0, input.read(buffer).coerceAtLeast(0))
        }
      }
      if (one.unchanged()) sha.digest().joinToString("") { "%02x".format(it) } else null
    } catch (_: IOException) {
      null
    }
  }

  companion object {
    private val PACKAGE = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")
    private val DOWNLOADS = setOf("download", "downloads")

    /** Trash, ours and Android's, and files still being written. */
    private fun hidden(name: String): Boolean {
      val n = name.lowercase(Locale.ROOT)
      return n.startsWith(".trash") || n.startsWith(".pending-") || n == Trash.FOLDER || n == ".android_secure" || n == ".transforms"
    }

    private fun chat(name: String) = CHATS.any { name.contains(it, ignoreCase = true) }

    /** Chat backups look like large old files, but losing one loses the chats. */
    private fun backup(path: List<String>) =
      path.last().lowercase(Locale.ROOT) in setOf("databases", "backups") && path.any(::chat)

    private fun junk(name: String, ext: String, age: Long) =
      name.equals("Thumbs.db", true) || name == ".DS_Store" || name.startsWith(".thumbdata") || (ext in HALF_DONE && age > 7 * DAY)

    /** Keep the copy in the camera folder or gallery, rather than one in Downloads. */
    private fun rank(file: File): Int {
      val path = file.path.lowercase(Locale.ROOT)
      return when {
        "/dcim/" in path.replace('\\', '/') -> 0
        "/pictures/" in path.replace('\\', '/') || "/documents/" in path.replace('\\', '/') -> 1
        "/download" in path.replace('\\', '/') -> 3
        else -> 2
      }
    }

    fun sizeOf(file: File): Long = file.walkTopDown().filter { it.isFile }.sumOf { it.length() }
  }
}
