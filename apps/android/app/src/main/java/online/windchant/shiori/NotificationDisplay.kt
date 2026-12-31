package online.windchant.shiori

import android.content.Context
import android.graphics.Bitmap
import okhttp3.Call

/**
 * Keep pixels ephemeral. A successful download only schedules another sync: it cannot update an OS
 * notification. Only reprojecting that exact active message and resource version can publish it.
 */
internal class NotificationDisplay(
    private val context: Context,
    owner: CompanionTarget,
    cookie: String,
    private val dispatch: (() -> Unit) -> Unit,
    private val revalidate: () -> Unit,
    private val revoked: () -> Unit,
) : NotificationSink {
    private val notices = MessageNotifications(context, owner)
    private val resources = NotificationResources(owner, cookie)
    private val cards = mutableMapOf<String, Card>()

    private class Card(val group: NotificationGroup, val items: List<NotificationItem>) {
        var avatar: Bitmap? = null
        var picture: Bitmap? = null
        var shownAvatar: Bitmap? = null
        var shownPicture: Bitmap? = null
        var avatarCall: Call? = null
        var pictureCall: Call? = null
        var epoch = 0L

        fun cancel() {
            epoch++
            avatarCall?.cancel()
            pictureCall?.cancel()
            avatarCall = null
            pictureCall = null
            picture = null
        }
    }

    override fun posted(groups: Map<String, NotificationGroup>) = notices.reconcilePosted(groups)

    override fun withdraw(role: String) {
        cards.remove(role)?.cancel()
        notices.cancel(role)
    }

    override fun publish(group: NotificationGroup, items: List<NotificationItem>, fresh: Boolean) {
        val role = group.latest.scope.role
        val old = cards[role]
        val latest = items.last()
        val card = if (old?.group == group && old.items == items) old else {
            old?.cancel()
            Card(group, items).also {
                if (latest.avatar != null && latest.avatar == old?.items?.last()?.avatar) it.avatar = old.avatar
                cards[role] = it
            }
        }
        val unlocked = context.notificationUnlocked()
        if (!unlocked) card.cancel()
        if (card !== old || card.avatar !== card.shownAvatar || card.picture !== card.shownPicture) {
            notices.show(group, items, fresh, card.avatar, card.picture)
            card.shownAvatar = card.avatar
            card.shownPicture = card.picture
        }
        if (!unlocked) return
        if (card.avatar == null && card.avatarCall == null && latest.avatar != null) {
            card.avatarCall = load(card, latest.avatar, avatar = true)
        }
        if (card.picture == null && card.pictureCall == null && latest.cg != null) {
            card.pictureCall = load(card, latest.cg, avatar = false)
        }
    }

    private fun load(card: Card, resource: NotificationResource, avatar: Boolean): Call {
        val role = card.group.latest.scope.role
        val epoch = card.epoch
        val limit = if (avatar) 4L * 1024 * 1024 else 12L * 1024 * 1024
        return resources.fetch(resource, limit, context::notificationUnlocked, {
            dispatch { if (cards[role] === card) revoked() }
        }) { bytes ->
            val bitmap = bytes?.let { notificationBitmap(it, avatar) }
            dispatch {
                if (cards[role] !== card || card.epoch != epoch || !context.notificationUnlocked()) return@dispatch
                val call = if (avatar) card.avatarCall else card.pictureCall
                if (call == null || call.isCanceled()) return@dispatch
                if (avatar) card.avatar = bitmap else card.picture = bitmap
                if (bitmap != null) revalidate()
            }
        }
    }

    /** Drop the expanded view immediately on re-lock; no network round trip is needed to redact. */
    fun redact() {
        for ((role, card) in cards) {
            card.cancel()
            if (card.shownPicture == null) continue
            card.shownPicture = null
            if (notices.posted(role, card.group.token)) {
                try {
                    notices.show(card.group, card.items, false, card.shownAvatar, null)
                } catch (_: RuntimeException) {
                    // Never keep the image as a fallback if a text-only replacement failed.
                    notices.cancel(role)
                }
            }
        }
    }

    fun close(stillEnabled: Boolean) {
        if (stillEnabled) redact() else cards.values.forEach { it.cancel() }
        cards.clear()
    }
}
