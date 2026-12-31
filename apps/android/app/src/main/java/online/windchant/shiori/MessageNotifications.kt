package online.windchant.shiori

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.PowerManager
import android.view.View
import android.widget.RemoteViews

/** Neither a lit lock screen nor an off display with a delayed keyguard counts as unlocked. */
internal fun Context.notificationUnlocked(): Boolean {
    val keyguard = getSystemService(KeyguardManager::class.java)
    return getSystemService(PowerManager::class.java).isInteractive && !keyguard.isKeyguardLocked && !keyguard.isDeviceLocked
}

/** One stable OS slot per grant and role. Only a random lookup key leaves the app in the tap intent. */
internal class MessageNotifications(private val context: Context, owner: CompanionTarget) {
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val prefix = "$PREFIX${ConnectionPolicy.profileName(owner.preferenceKey)}:"
    private fun tag(role: String) = prefix + ConnectionPolicy.profileName(role)

    init {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "角色消息", NotificationManager.IMPORTANCE_HIGH))
    }

    fun posted(role: String, token: String): Boolean {
        val tag = tag(role)
        return manager.activeNotifications.any {
            it.id == ID && it.tag == tag && it.notification.extras.getString(TOKEN) == token
        }
    }

    fun cancel(role: String) = manager.cancel(tag(role), ID)

    /** One OS snapshot per reconciliation. Remove orphaned slots after submit-before-save crashes. */
    fun reconcilePosted(groups: Map<String, NotificationGroup>): Set<String> {
        val expected = groups.keys.associateBy(::tag)
        val posted = mutableSetOf<String>()
        for (notice in manager.activeNotifications) {
            if (notice.id != ID || notice.tag?.startsWith(PREFIX) != true) continue
            val role = expected[notice.tag]
            if (role != null && groups.getValue(role).token == notice.notification.extras.getString(TOKEN)) {
                posted.add(role)
            } else manager.cancel(notice.tag, ID)
        }
        return posted
    }

    /** The banner and folded templates never receive the CG, including while the device is unlocked. */
    fun show(group: NotificationGroup, items: List<NotificationItem>, fresh: Boolean, avatar: Bitmap?, cg: Bitmap?) {
        val latest = items.last()
        val role = latest.key.scope.role
        val intent = Intent(context, MainActivity::class.java).setAction(OPEN)
            .setData(Uri.fromParts("shiori-notification", group.token, null))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = PendingIntent.getActivity(context, ID, intent, PendingIntent.FLAG_IMMUTABLE)
        val picture = cg?.takeIf { latest.kind == "cg" && context.notificationUnlocked() }
        val summary = latest.summary()
        val folded = template(latest.name, summary, avatar)
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.shiori_notification).setColor(context.getColor(R.color.shiori_accent))
            .setCategory(Notification.CATEGORY_MESSAGE).setLocalOnly(true)
            .setContentTitle(latest.name).setContentText(summary).setContentIntent(open)
            .setOnlyAlertOnce(!fresh).setStyle(Notification.DecoratedCustomViewStyle())
            .setCustomContentView(folded).setCustomHeadsUpContentView(folded)
            .apply {
                extras.putString(TOKEN, group.token)
                when {
                    picture != null -> {
                        // SECRET is the OS-level backstop even if the process dies before SCREEN_OFF.
                        setVisibility(Notification.VISIBILITY_SECRET)
                        setCustomBigContentView(template(latest.name, latest.preview.ifBlank { summary }, avatar).apply {
                            setImageViewBitmap(R.id.expanded_cg, picture)
                            setViewVisibility(R.id.expanded_cg, View.VISIBLE)
                        })
                    }
                    items.size > 1 -> {
                        setVisibility(Notification.VISIBILITY_PRIVATE)
                        val lines = items.takeLast(3).joinToString("\n") { it.summary().replace('\n', ' ') }
                        setCustomBigContentView(template(latest.name, "${items.size} 条新消息\n$lines", avatar).apply {
                            setInt(R.id.message_summary, "setMaxLines", 4)
                        })
                    }
                    else -> setVisibility(Notification.VISIBILITY_PRIVATE)
                }
            }.build()
        if (!CompanionNotice.allowed(context)) throw SecurityException()
        if (picture != null && !context.notificationUnlocked()) return show(group, items, fresh, avatar, null)
        manager.notify(tag(role), ID, notification)
    }

    private fun NotificationItem.summary() = when {
        kind == "text" -> preview
        preview.isBlank() || preview == "[图片]" || preview == "[CG]" -> "发来了一张图片"
        else -> preview
    }

    private fun template(name: String, summary: String, avatar: Bitmap?) =
        RemoteViews(context.packageName, R.layout.notification_message).apply {
            setTextViewText(R.id.role_name, name)
            setTextViewText(R.id.message_summary, summary)
            setInt(R.id.message_summary, "setMaxLines", 1)
            // SystemUI may reapply RemoteViews to an existing row instead of inflating a new one.
            setViewVisibility(R.id.expanded_cg, View.GONE)
            setImageViewBitmap(R.id.expanded_cg, null)
            setViewVisibility(R.id.role_avatar, View.GONE)
            setImageViewBitmap(R.id.role_avatar, null)
            if (avatar != null) {
                setImageViewBitmap(R.id.role_avatar, avatar)
                setViewVisibility(R.id.role_avatar, View.VISIBLE)
            }
        }

    companion object {
        const val CHANNEL = "shiori_messages"
        const val OPEN = "online.windchant.shiori.OPEN_NOTIFICATION"
        private const val PREFIX = "shiori:message:"
        private const val ID = 1056
        private const val TOKEN = "online.windchant.shiori.notificationToken"

        /** Remove even a post made immediately before a crash, not just entries in the last checkpoint. */
        fun clear(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            for (notice in manager.activeNotifications) {
                if (notice.id == ID && notice.tag?.startsWith(PREFIX) == true) manager.cancel(notice.tag, ID)
            }
        }
    }
}
