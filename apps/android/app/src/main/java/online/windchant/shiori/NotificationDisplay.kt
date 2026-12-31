package online.windchant.shiori

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock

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
        val avatarLoad = NotificationDownload()
        val pictureLoad = NotificationDownload()
        var epoch = 0L

        fun cancel() {
            epoch++
            avatarLoad.cancel()
            pictureLoad.cancel()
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
        if (card.avatar == null && latest.avatar != null) load(card, latest.avatar, card.avatarLoad)
        if (card.picture == null && latest.cg != null) load(card, latest.cg, card.pictureLoad)
    }

    private fun load(card: Card, resource: NotificationResource, slot: NotificationDownload) {
        val role = card.group.latest.scope.role
        val epoch = card.epoch
        slot.start(SystemClock.elapsedRealtime()) {
            resources.fetch(resource, context::notificationUnlocked, {
                dispatch { if (cards[role] === card) revoked() }
            }) { bytes, retryable ->
                val bitmap = bytes?.let { notificationBitmap(it, avatar = !resource.thumbnail) }
                dispatch {
                    if (cards[role] !== card || card.epoch != epoch) return@dispatch
                    if (!context.notificationUnlocked()) {
                        slot.cancel()
                        return@dispatch
                    }
                    slot.finish(SystemClock.elapsedRealtime(), retryable)
                    if (resource.thumbnail) card.picture = bitmap else card.avatar = bitmap
                    if (bitmap != null) revalidate()
                }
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
