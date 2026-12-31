package online.windchant.shiori

import android.content.Intent
import android.os.SystemClock
import org.json.JSONObject
import java.util.UUID

/** A short main-looper lease with no reference to an Activity, WebView or service. Never a read receipt. */
internal object NotificationViewing {
    private data class Lease(val target: CompanionTarget, val role: String, val session: String, val at: Long)
    private var lease: Lease? = null

    fun set(target: CompanionTarget, payload: JSONObject, at: Long) {
        clear()
        if (payload.length() == 0) return
        lease = Lease(target, payload.identifier("roleId"), payload.identifier("sessionKey"), at)
    }

    fun clear() { lease = null }

    fun matches(target: CompanionTarget, scope: NotificationScope, now: Long, unlocked: Boolean): Boolean {
        val current = lease ?: return false
        return unlocked && current.target == target && current.role == scope.role && current.session == scope.session &&
            now - current.at in 0L until 15000L
    }
}

/** Only the selected, boot-acknowledged and authenticated document may consume the tap mailbox. */
internal class NotificationBridge(private val activity: MainActivity) {
    private val preferences = CompanionPreferences(activity)

    fun accept(intent: Intent): Boolean {
        if (intent.action != MessageNotifications.OPEN) return false
        val data = intent.data
        intent.data = null
        intent.action = null
        val token = data?.takeIf { it.scheme == "shiori-notification" }?.schemeSpecificPart
        val owner = preferences.selected
        val ledger = owner?.let(preferences::ledger)
        val key = token?.takeIf { it.length == 36 }?.let { ledger?.resolve(it) }
        if (owner == null || ledger == null || key == null ||
            !MessageNotifications(activity, owner).posted(key.scope.role, token) ||
            !preferences.tapped(owner, NotificationTap(UUID.randomUUID().toString(), key, ledger.since))) {
            activity.notify("这条通知已失效，无法打开原消息。")
        }
        return true
    }

    fun request(method: String, payload: JSONObject, session: InstanceBrowser): JSONObject {
        val owner = session.confirmedTarget
        // Web login can finish before the second paint confirms this document. Never expose a
        // previous grant or report a bogus failure during this short cold-start window.
        if (method == "pendingNotification" && (owner == null || !activity.isSelected(session))) {
            return JSONObject().put("target", JSONObject.NULL)
        }
        require(owner != null && activity.isSelected(session) && owner == preferences.selected) { "请先完成实例登录。" }
        val visible = activity.notificationForeground && activity.notificationUnlocked()
        return when (method) {
            "notificationView" -> {
                if (visible) NotificationViewing.set(owner, payload, SystemClock.elapsedRealtime())
                else NotificationViewing.clear()
                JSONObject()
            }
            "pendingNotification" -> {
                val tap = if (visible) preferences.pending(owner) else null
                JSONObject().put("target", tap?.target(owner) ?: JSONObject.NULL)
            }
            "acknowledgeNotification" -> {
                preferences.acknowledge(owner, payload.identifier("id"))
                JSONObject()
            }
            else -> throw IllegalArgumentException("不支持的通知操作。")
        }
    }
}
