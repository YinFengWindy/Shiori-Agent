package online.windchant.shiori

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.os.Build

/** One silent service channel, separate from alerts about actual messages. */
internal object CompanionNotice {
    const val ID = 1055
    const val CHANNEL = "yinfeng_companion"

    fun allowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) return false
        val manager = context.getSystemService(NotificationManager::class.java)
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE &&
            manager.getNotificationChannel(MessageNotifications.CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    fun build(context: Context, state: CompanionState): Notification {
        val connected = state == CompanionState.CONNECTED
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "吟风陪伴", NotificationManager.IMPORTANCE_LOW)
            .apply { setShowBadge(false) })
        val open = PendingIntent.getActivity(context, ID, Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PendingIntent.FLAG_IMMUTABLE)
        val face = if (connected) R.drawable.yinfeng_online else R.drawable.yinfeng_waiting
        return Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.shiori_notification)
            .setColor(context.getColor(R.color.shiori_accent))
            .setLargeIcon(BitmapFactory.decodeResource(context.resources, face))
            .setContentTitle(when (state) {
                CompanionState.CONNECTED -> "吟风正在陪伴你"
                CompanionState.CONNECTING -> "吟风正在连接"
                else -> "吟风正在等待重连"
            })
            .setContentText(when (state) {
                CompanionState.CONNECTED -> "已连接到电脑"
                CompanionState.CONNECTING -> "正在连接到电脑"
                else -> "暂时无法连接到电脑"
            })
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setCategory(Notification.CATEGORY_SERVICE)
            .apply { if (Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }
            .build()
    }
}
