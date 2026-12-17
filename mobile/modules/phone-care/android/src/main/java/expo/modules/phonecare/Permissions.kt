package expo.modules.phonecare

private fun names(vararg short: String) = short.map { "android.permission.$it" }

/** What an owner would call it, and Android's own names for it. Only these can be given or taken away. */
val PERMISSION_GROUPS: Map<String, List<String>> = linkedMapOf(
  // Background location last: Android gives it only to an app that already has the others.
  "location" to names("ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION"),
  "camera" to names("CAMERA"),
  "microphone" to names("RECORD_AUDIO"),
  "contacts" to names("READ_CONTACTS", "WRITE_CONTACTS", "GET_ACCOUNTS"),
  "sms" to names("READ_SMS", "RECEIVE_SMS", "SEND_SMS", "RECEIVE_MMS", "RECEIVE_WAP_PUSH"),
  "call_log" to names("READ_CALL_LOG", "WRITE_CALL_LOG", "PROCESS_OUTGOING_CALLS"),
  "phone" to names("READ_PHONE_STATE", "READ_PHONE_NUMBERS", "CALL_PHONE", "ANSWER_PHONE_CALLS", "ACCEPT_HANDOVER", "USE_SIP"),
  "files" to names(
    "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "READ_MEDIA_IMAGES", "READ_MEDIA_VIDEO", "READ_MEDIA_AUDIO",
    "READ_MEDIA_VISUAL_USER_SELECTED", "ACCESS_MEDIA_LOCATION",
  ),
  "calendar" to names("READ_CALENDAR", "WRITE_CALENDAR"),
  "nearby" to names("BLUETOOTH_SCAN", "BLUETOOTH_CONNECT", "BLUETOOTH_ADVERTISE", "NEARBY_WIFI_DEVICES", "UWB_RANGING"),
  "activity" to names("ACTIVITY_RECOGNITION"),
  "body" to names("BODY_SENSORS", "BODY_SENSORS_BACKGROUND"),
  "notifications" to names("POST_NOTIFICATIONS"),
)
val PERMISSIONS: Set<String> = PERMISSION_GROUPS.values.flatten().toSet()

/** Not part of simply switching a permission on: all-the-time access, and Android's "only these photos". */
private val EXTRA = names("ACCESS_BACKGROUND_LOCATION", "BODY_SENSORS_BACKGROUND", "READ_MEDIA_VISUAL_USER_SELECTED").toSet()
fun toGive(asked: List<String>) = asked.filter { it !in EXTRA }
