package online.windchant.shiori

import org.json.JSONArray
import org.json.JSONObject

/** A generation, not the display name or a connection watermark, identifies a saved conversation. */
internal data class NotificationScope(val role: String, val session: String, val generation: String) {
    fun json() = JSONObject().put("role_id", role).put("session_key", session).put("generation", generation)

    companion object {
        fun parse(value: JSONObject) = NotificationScope(
            value.identifier("role_id"), value.identifier("session_key"), value.identifier("generation"),
        )
    }
}

/** The only message data retained across restarts. No previews, media, paths or credentials. */
internal data class NotificationKey(val scope: NotificationScope, val id: String, val seq: Long) {
    fun json() = scope.json().put("message_id", id).put("seq", seq)

    companion object {
        fun parse(value: JSONObject, scope: NotificationScope = NotificationScope.parse(value)) =
            NotificationKey(scope, value.identifier("message_id"), value.sequence("seq", 0))
    }
}

/** Only canonical, same-server references are usable. Never resolve a server-supplied URL. */
@ConsistentCopyVisibility
internal data class NotificationResource private constructor(
    val id: String, val version: String, val thumbnail: Boolean,
) {
    companion object {
        private val opaque = Regex("[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*")

        fun parse(value: JSONObject?, thumbnail: Boolean = false): NotificationResource? {
            if (value?.opt("kind") != "image" || value.opt("availability") != "available") return null
            val id = value.opt("id") as? String ?: return null
            val version = value.opt("version") as? String ?: return null
            if (id.length > 4096 || !opaque.matches(id) || version.isBlank() || version.length > 256) return null
            val path = "/api/resources/$id"
            return if (value.opt("url") == path) NotificationResource(id, version, thumbnail) else null
        }
    }
}

/** Projection kept only while rendering a currently unread message. */
internal data class NotificationItem(
    val key: NotificationKey, val name: String, val preview: String, val kind: String,
    val avatar: NotificationResource?, val cg: NotificationResource?,
) {
    companion object {
        fun parse(scope: NotificationScope, value: JSONObject): NotificationItem {
            val kind = value.identifier("kind")
            require(kind == "text" || kind == "image" || kind == "cg")
            val preview = value.opt("preview") as? String ?: throw IllegalArgumentException()
            require(preview.codePointCount(0, preview.length) <= 160)
            // A user-supplied display name is not an opaque identifier. Bound it like the Windows title.
            val name = value.opt("role_name") as? String ?: throw IllegalArgumentException()
            val title = name.substring(0, name.offsetByCodePoints(0, minOf(100, name.codePointCount(0, name.length))))
                .replace(Regex("[\\p{Cc}]"), " ")
            return NotificationItem(
                NotificationKey.parse(value, scope), title, preview, kind,
                NotificationResource.parse(value.optJSONObject("avatar")),
                if (kind == "cg") NotificationResource.parse(value.optJSONObject("image"), thumbnail = true) else null,
            )
        }
    }
}

/** A page must refer to the exact head obtained in this round, even when only refreshing old alerts. */
internal data class NotificationHead(val scope: NotificationScope, val through: Long, val read: Long, val revision: Long) {
    companion object {
        fun parse(value: JSONObject) = NotificationHead(
            NotificationScope.parse(value), value.sequence("head_seq"), value.sequence("read_through_seq"),
            value.sequence("revision", 0),
        )
    }
}

/** Closed set: a background socket cannot mark a message read or call a business API. */
internal sealed class NotificationRequest(val method: String, val payload: JSONObject) {
    class Sync : NotificationRequest("notifications.sync", JSONObject())
    class Page(val head: NotificationHead, val after: Long, val active: List<NotificationKey>) : NotificationRequest(
        "notifications.page", head.scope.json().put("after_seq", after).put("through_seq", head.through)
            .put("active_ids", JSONArray(active.map { it.id })),
    )

    fun frame(id: String) = JSONObject().put("type", "request").put("id", id)
        .put("method", method).put("payload", payload).toString()
}

/** Reject coercions such as a decimal cursor silently truncated by JSONObject.getLong. */
internal fun JSONObject.sequence(field: String, minimum: Long = -1): Long {
    val number = opt(field)
    require(number is Int || number is Long)
    return (number as Number).toLong().also { require(it in minimum..9007199254740991L) }
}

internal fun JSONObject.identifier(field: String): String {
    val value = opt(field)
    require(value is String && value.length <= 1024 && value.isNotBlank() && value.none(Char::isISOControl))
    return value
}

internal fun JSONObject.rows(field: String, limit: Int = Int.MAX_VALUE): List<JSONObject> {
    val array = getJSONArray(field)
    require(array.length() <= limit)
    return List(array.length(), array::getJSONObject)
}
