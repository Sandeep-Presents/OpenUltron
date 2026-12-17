package expo.modules.phonecare

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.concurrent.CancellationException

private const val DAY = 24L * 3600 * 1000

class CleaningTest {
  @get:Rule val temp = TemporaryFolder()
  private lateinit var root: File
  private val now = 1_800_000_000_000

  @Before fun setUp() { root = temp.newFolder("sdcard") }

  private fun file(path: String, kb: Int = 1, days: Int = 0, seed: Int = path.hashCode()) = File(root, path).apply {
    parentFile!!.mkdirs()
    writeBytes(ByteArray(kb * 1024) { (seed * 31 + it * (seed or 1)).toByte() })
    setLastModified(now - days * DAY)
  }
  private fun scan(installed: Set<String>? = setOf("com.here")) = Scanner(listOf(root), installed, now).run()
  private fun Scan.of(kind: String) = found.filter { kind in it.kinds }.map { it.file.relativeTo(root).invariantSeparatorsPath }.toSet()

  @Test fun `sorts files into the right kinds`() {
    file("Download/film.mp4.crdownload", days = 8)
    file("Download/new.mp4.crdownload", days = 1) // may still be downloading
    file("DCIM/Thumbs.db")
    file("Download/app.APK")
    file("Download/old.pdf", days = 91)
    file("Download/recent.pdf", days = 89)
    file("Documents/old.pdf", days = 900)
    val s = scan()
    assertEquals(setOf("Download/film.mp4.crdownload", "DCIM/Thumbs.db"), s.of(JUNK))
    assertEquals(setOf("Download/app.APK"), s.of(APK))
    assertEquals(setOf("Download/old.pdf"), s.of(DOWNLOAD))
    assertEquals(7, s.files)
    assertEquals(3 * 1024L, s.bytesByType["documents"])
  }

  @Test fun `large files are found once and can have several kinds`() {
    File(root, "Download").mkdirs()
    java.io.RandomAccessFile(File(root, "Download/game.apk"), "rw").use { it.setLength(60L * 1024 * 1024) }
    val one = scan().found.single()
    assertEquals(setOf(APK, LARGE), one.kinds.toSet())
  }

  @Test fun `keeps the copy in the camera folder`() {
    file("Download/IMG.jpg", kb = 200, days = 50, seed = 7)
    file("DCIM/Camera/IMG.jpg", kb = 200, days = 1, seed = 7)
    file("Pictures/other.jpg", kb = 200, seed = 8) // same size, other content
    val s = scan()
    assertEquals(setOf("Download/IMG.jpg", "DCIM/Camera/IMG.jpg"), s.of(DUPLICATE))
    assertEquals("Camera", s.found.single { it.keep }.file.parentFile!!.name)
  }

  @Test fun `a difference in the middle is not a copy`() {
    file("a.bin", kb = 400, seed = 3)
    val b = file("b.bin", kb = 400, seed = 3)
    java.io.RandomAccessFile(b, "rw").use { it.seek(200 * 1024); it.write(byteArrayOf(1, 2, 3, 4, 5)) }
    b.setLastModified(now)
    assertTrue(scan().of(DUPLICATE).isEmpty())
  }

  @Test fun `only removed apps leave leftovers, and never chats`() {
    file("Android/media/com.gone/x.jpg")
    file("Android/media/com.here/y.jpg")
    file("Android/data/com.gone.two/cache/z")
    file("Android/data/com.here/cache/z")
    file("Android/media/com.whatsapp/WhatsApp/Media/photo.jpg")
    file("Android/media/notapackage/y.jpg")
    assertEquals(setOf("Android/media/com.gone", "Android/data/com.gone.two"), scan().of(LEFTOVER))
    assertTrue(scan(installed = null).of(LEFTOVER).isEmpty())
  }

  @Test fun `never lists chat backups or trash`() {
    file("Android/media/com.whatsapp/WhatsApp/Databases/msgstore.tmp", days = 99)
    file("WhatsApp/Backups/a.tmp", days = 99)
    file(".trashed-123-a.tmp", days = 99)
    file(".ultron-trash/a.tmp", days = 99)
    val s = scan()
    assertEquals(0, s.files)
    assertTrue(s.found.isEmpty())
  }

  @Test fun `trash puts a file back where it was`() {
    val f = file("Download/app.apk", kb = 3)
    val was = f.readBytes()
    val trash = Trash(listOf(root))
    val s = scan()
    val (moved, bytes, failed) = discard(s, listOf(s.found.single().id), trash)
    assertFalse(f.exists())
    assertEquals(3 * 1024L, bytes)
    assertTrue(failed.isEmpty())
    assertTrue(File(root, ".ultron-trash/.nomedia").exists())
    assertEquals("Download/app.apk", trash.list().single().original.relativeTo(root).invariantSeparatorsPath)
    assertEquals(f, trash.restore(moved.single()))
    assertTrue(was.contentEquals(f.readBytes()))
    assertTrue(trash.list().isEmpty())
  }

  @Test fun `restoring never overwrites`() {
    val f = file("Download/app.apk")
    val trash = Trash(listOf(root))
    val id = trash.put(root, f, f.length())
    f.writeText("new")
    assertEquals("app (1).apk", trash.restore(id).name)
    assertEquals("new", f.readText())
  }

  @Test fun `the last copy always stays`() {
    val all = listOf("DCIM/a.jpg", "Pictures/a.jpg", "Download/a.jpg").map { file(it, kb = 150, seed = 5) }
    val s = scan()
    val (moved, _, failed) = discard(s, s.found.map { it.id }, Trash(listOf(root)))
    assertEquals(2, moved.size)
    assertEquals(listOf("This is the last copy."), failed.values.toList())
    assertEquals(1, all.count { it.exists() })
  }

  @Test fun `a changed file is left alone`() {
    val f = file("Download/app.apk")
    val s = scan()
    f.appendText("more")
    val (moved, _, failed) = discard(s, listOf(s.found.single().id, 999), Trash(listOf(root)))
    assertTrue(moved.isEmpty())
    assertEquals(2, failed.size)
    assertTrue(f.exists())
  }

  @Test fun `leftover folders go and come back whole`() {
    file("Android/media/com.gone/a/b.txt", kb = 2)
    val trash = Trash(listOf(root))
    val s = scan()
    val again = discard(s, listOf(s.found.single().id), trash, setOf("com.gone"))
    assertEquals(listOf("This app is installed again."), again.third.values.toList())
    val (moved) = discard(s, listOf(s.found.single().id), trash)
    assertFalse(File(root, "Android/media/com.gone").exists())
    trash.restore(moved.single())
    assertTrue(File(root, "Android/media/com.gone/a/b.txt").exists())
  }

  @Test fun `forged notes and ids reach nothing outside`() {
    val outside = File(temp.root, "secret").apply { writeText("x") }
    val trash = Trash(listOf(root))
    trash.put(root, file("a.apk"), 1)
    File(root, ".ultron-trash/evil").writeText("x")
    File(root, ".ultron-trash/evil.note").writeText("path=../secret2\nsize=1\nat=1\n")
    assertEquals(1, trash.list().size)
    for (id in listOf("evil", "../../secret", "")) {
      assertTrue(runCatching { trash.delete(id) }.exceptionOrNull() is IOException)
    }
    assertTrue(outside.exists())
  }

  @Test fun `old trash is emptied`() {
    val trash = Trash(listOf(root))
    trash.put(root, file("old.apk"), 1, now - 31 * DAY)
    trash.put(root, file("new.apk"), 1, now - 29 * DAY)
    trash.deleteOlderThan(30, now)
    assertEquals("new.apk", trash.list().single().original.name)
  }

  @Test fun `history is short, newest first, and one line per action`() {
    val history = History(File(temp.root, "history"))
    assertTrue(history.list().isEmpty())
    history.add("moved", emptyList(), 0)
    repeat(250) { history.add("moved", listOf("a$it"), it.toLong(), now) }
    history.add("deleted", listOf("b\tb\n", "c", "d", "e", "f"), 9, now)
    assertEquals(200, history.list().size)
    assertEquals(listOf("$now", "deleted", "9", "b b , c, d and 2 more", "", ""), history.list().first())
    history.add("revoke", listOf("Candy"), 0, now, app = "com.candy", permissions = listOf("a.CAMERA", "a.SMS"))
    assertEquals(listOf("com.candy", "a.CAMERA,a.SMS"), history.list().first().drop(4))
  }

  @Test fun `history from before changes could be undone is still read`() {
    val file = File(temp.root, "history").apply { writeText("5\tfreeze\t0\tCandy\nbroken\n") }
    assertEquals(listOf(listOf("5", "freeze", "0", "Candy", "", "")), History(file).list())
  }

  @Test fun `a scan can be stopped`() {
    file("a.txt")
    try {
      Scanner(listOf(root), null, now, cancelled = { true }).run()
      fail("should have stopped")
    } catch (_: CancellationException) {
    }
    assertNull(scan().get(12345))
  }
}
