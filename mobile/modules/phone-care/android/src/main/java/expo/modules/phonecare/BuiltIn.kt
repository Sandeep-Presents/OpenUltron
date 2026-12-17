package expo.modules.phonecare

import android.os.Build
import android.util.JsonReader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** Never stopped, frozen, removed, or cut off from the internet, whatever a list says. */
val CORE = setOf(
  "android", "com.android.systemui", "com.android.settings", "com.android.phone", "com.android.server.telecom", "com.android.shell",
  "com.google.android.gms", "com.google.android.gsf", "com.android.vending",
  "com.android.webview", "com.google.android.webview",
  "com.android.packageinstaller", "com.google.android.packageinstaller", "com.android.permissioncontroller", "com.google.android.permissioncontroller",
)

const val SAFE = "Recommended"
const val CAREFUL = "Advanced"

/** What the list says about one app. *neededBy*: apps that stop working without it. */
class BuiltIn(val rating: String, val about: String, val neededBy: List<String>)

/** Why a built-in app stays as it is, or null when it may go. An app the list doesn't clear is left alone. */
fun whyNot(entry: BuiltIn?, action: String, name: String, inUse: (String) -> String?): String? {
  if (entry == null || entry.rating != SAFE && entry.rating != CAREFUL) return "$name came with your phone, so I leave it alone."
  entry.neededBy.firstNotNullOfOrNull(inUse)?.let { return "$it needs $name, so I leave it alone." }
  return if (action == "remove" && entry.rating != SAFE) "$name is safer frozen than removed." else null
}

/**
 * Which built-in apps a phone can do without, from Universal Android Debloater
 * Next Generation. That list is GPL-3.0, so it isn't part of Ultron: the owner
 * fetches it from its makers. One fixed release, checked by its fingerprint.
 * Nothing about the phone is sent, and only the apps that are on it are kept.
 */
class BuiltInList(private val file: File) {
  private var known: Map<String, BuiltIn>? = null

  /** Null until it was fetched. A new Android version can bring new apps, so then it has to be fetched again. */
  @Synchronized fun get(): Map<String, BuiltIn>? {
    if (known == null) known = runCatching { read() }.getOrNull()
    return known
  }

  private fun read(): Map<String, BuiltIn>? {
    if (!file.exists()) return null
    val saved = JSONObject(file.readText())
    if (saved.getString("build") != Build.FINGERPRINT) return null
    val apps = saved.getJSONObject("apps")
    return apps.keys().asSequence().associateWith { id ->
      val one = apps.getJSONObject(id)
      val by = one.getJSONArray("by")
      BuiltIn(one.getString("rating"), one.getString("about"), List(by.length()) { by.getString(it) })
    }
  }

  fun fetch(onPhone: Set<String>) {
    val bytes = try {
      download()
    } catch (_: IOException) {
      throw CareException("I couldn't get the list. Check your internet connection.")
    }
    val print = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    if (print != FINGERPRINT) throw CareException("The list isn't the one I know, so I didn't use it.")
    val apps = JSONObject()
    JsonReader(bytes.inputStream().reader()).use { json ->
      json.beginObject()
      while (json.hasNext()) {
        val id = json.nextName()
        val entry = if (id in onPhone) entry(json) else null
        if (id !in onPhone) json.skipValue()
        if (entry != null && (entry.rating == SAFE || entry.rating == CAREFUL)) {
          apps.put(id, JSONObject().put("rating", entry.rating).put("about", entry.about).put("by", JSONArray(entry.neededBy)))
        }
      }
    }
    synchronized(this) {
      file.writeText(JSONObject().put("build", Build.FINGERPRINT).put("apps", apps).toString())
      known = null
    }
  }

  private fun download(): ByteArray {
    val http = URL(ADDRESS).openConnection() as HttpURLConnection
    http.connectTimeout = 20_000
    http.readTimeout = 30_000
    try {
      if (http.responseCode != 200) throw IOException("HTTP ${http.responseCode}")
      return http.inputStream.use { it.readBytes() }
    } finally {
      http.disconnect()
    }
  }

  private fun entry(json: JsonReader): BuiltIn {
    var rating = ""
    var about = ""
    val by = ArrayList<String>()
    json.beginObject()
    while (json.hasNext()) when (json.nextName()) {
      "removal" -> rating = json.nextString()
      "description" -> about = json.nextString().trim()
      "neededBy" -> {
        json.beginArray()
        while (json.hasNext()) by += json.nextString()
        json.endArray()
      }
      else -> json.skipValue()
    }
    json.endObject()
    return BuiltIn(rating, about, by)
  }

  private companion object {
    const val ADDRESS = "https://raw.githubusercontent.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/v1.3.1/resources/assets/uad_lists.json"
    const val FINGERPRINT = "a1815bdcadb9a08431138af491d2bcec83eebd89ff4df67318c681ca8ff44eb8"
  }
}
