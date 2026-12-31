package online.windchant.shiori

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Each replacement that changes the destination invalidates the preceding PendingIntent. */
internal data class NotificationGroup(val token: String, val keys: List<NotificationKey>) {
    val latest get() = keys.last()

    companion object {
        const val LIMIT = 32

        fun create(previous: NotificationGroup?, items: List<NotificationItem>): NotificationGroup {
            val keys = items.takeLast(LIMIT).map { it.key }
            val token = previous?.takeIf { it.latest == keys.last() }?.token ?: UUID.randomUUID().toString()
            return NotificationGroup(token, keys)
        }
    }
}

/** One durable checkpoint for the exact origin, instance, grant and opt-in interval. */
internal data class NotificationLedger(
    val since: Long, val cursors: Map<NotificationScope, Long>, val groups: Map<String, NotificationGroup> = emptyMap(),
) {
    fun encode(): String = JSONObject().put("since", since)
        .put("cursors", JSONArray(cursors.map { (scope, seq) -> scope.json().put("after", seq) }))
        .put("groups", JSONArray(groups.values.map { group ->
            JSONObject().put("token", group.token).put("keys", JSONArray(group.keys.map { it.json() }))
        })).toString()

    fun resolve(token: String): NotificationKey? = groups.values.singleOrNull { it.token == token }?.latest

    companion object {
        fun decode(raw: String?, since: Long): NotificationLedger? {
            if (raw == null || since <= 0) return null
            val value = JSONObject(raw)
            if (value.sequence("since", 1) != since) return null
            val cursors = value.rows("cursors").associate { NotificationScope.parse(it) to it.sequence("after") }
            val groups = value.rows("groups").associate { group ->
                val keys = group.rows("keys", NotificationGroup.LIMIT).map { NotificationKey.parse(it) }
                require(keys.isNotEmpty() && keys.all { it.scope.role == keys.first().scope.role && it.scope in cursors })
                keys.first().scope.role to NotificationGroup(group.identifier("token"), keys)
            }
            return NotificationLedger(since, cursors, groups)
        }
    }
}

/** A tap remains exact across process loss and further arrivals until the foreground client acknowledges it. */
internal data class NotificationTap(val token: String, val key: NotificationKey, val since: Long) {
    fun encode() = key.json().put("token", token).put("since", since).toString()

    fun target(owner: CompanionTarget) = JSONObject().put("id", token).put("instanceId", owner.instance)
        .put("deviceId", owner.device).put("roleId", key.scope.role).put("sessionKey", key.scope.session)
        .put("generation", key.scope.generation).put("messageId", key.id)

    companion object {
        fun decode(raw: String?, since: Long): NotificationTap? {
            if (raw == null || since <= 0) return null
            val value = JSONObject(raw)
            if (value.sequence("since", 1) != since) return null
            return NotificationTap(value.identifier("token"), NotificationKey.parse(value), since)
        }
    }
}
