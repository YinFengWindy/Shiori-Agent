package online.windchant.shiori

import android.Manifest
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.net.toUri
import org.json.JSONObject

/** Activity-owned permission requests, scoped to the exact selected login and initiating document. */
internal class CompanionControls(private val activity: MainActivity) {
    private companion object { var exitChecked = false }
    private val preferences = CompanionPreferences(activity)
    private val service get() = Intent(activity, CompanionService::class.java)
    private data class PermissionRequest(
        val code: Int, val target: CompanionTarget, val current: () -> Boolean, val reply: NativeReply,
    )
    private var pending: PermissionRequest? = null
    private var startError: CompanionState? = null
    val selectedOrigin get() = preferences.origin

    fun confirm(target: CompanionTarget, resumed: Boolean) {
        if (preferences.selected != target) {
            cancelPermission()
            preferences.select(target)
            activity.stopService(service)
            MessageNotifications.clear(activity)
            startError = null
        }
        if (resumed) restore()
    }

    /** A user-requested process exit is observable on recent Android; it does not prove a force-stop. */
    fun reportPreviousExit() {
        if (exitChecked || Build.VERSION.SDK_INT < 30) return
        exitChecked = true
        val target = preferences.selected ?: return
        val since = preferences.enabledSince(target)
        if (since <= 0L) return
        val exit = try {
            activity.getSystemService(ActivityManager::class.java)
                .getHistoricalProcessExitReasons(activity.packageName, 0, 1).firstOrNull()
        } catch (_: SecurityException) { null } ?: return
        if (exit.processName == activity.packageName && exit.timestamp >= since &&
            exit.reason == ApplicationExitInfo.REASON_USER_REQUESTED) {
            activity.notify("上次 Shiori 进程已停止，吟风陪伴曾中断。")
        }
    }

    /** Restore only a previously confirmed and explicitly enabled grant when the UI is visible. */
    fun restore(newEnrollment: Boolean = false) {
        val target = preferences.selected ?: return
        if (!preferences.enabled(target) || pending != null) return
        if (!CompanionNotice.allowed(activity)) {
            activity.stopService(service)
            MessageNotifications.clear(activity)
            return
        }
        val state = CompanionService.status
        if (!newEnrollment && state?.first == target && state.second in setOf(CompanionState.CONNECTING,
                CompanionState.CONNECTED, CompanionState.RECONNECTING)) return
        startError = try {
            activity.startForegroundService(service)
            null
        } catch (_: SecurityException) { CompanionState.UNAVAILABLE }
          catch (_: IllegalStateException) { CompanionState.UNAVAILABLE }
    }

    private fun snapshot(target: CompanionTarget): JSONObject {
        val enabled = preferences.enabled(target)
        val state = when {
            preferences.revoked(target) -> CompanionState.UNAUTHORIZED
            preferences.requested(target) && !CompanionNotice.allowed(activity) -> CompanionState.PERMISSION
            !enabled -> CompanionState.OFF
            else -> startError ?: CompanionService.status?.takeIf { it.first == target }?.second ?: CompanionState.CONNECTING
        }
        return JSONObject().put("enabled", enabled).put("state", state.name.lowercase())
    }

    fun request(method: String, payload: JSONObject, origin: String, current: () -> Boolean, reply: NativeReply) {
        val target = preferences.selected
        require(target != null && target.origin == origin && current()) { "请先完成实例登录。" }
        when (method) {
            "companionStatus" -> reply(snapshot(target), null)
            "openCompanionSettings" -> {
                val intent = when (payload.opt("section")) {
                    "notifications" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                    "battery" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${activity.packageName}".toUri())
                    else -> throw IllegalArgumentException("设置入口无效。")
                }
                activity.startActivity(intent)
                reply(JSONObject(), null)
            }
            "setCompanion" -> {
                val enabled = payload.opt("enabled") as? Boolean ?: throw IllegalArgumentException("开关值无效。")
                if (enabled && Build.VERSION.SDK_INT >= 33 &&
                    activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    require(pending == null) { "正在等待通知权限。" }
                    val code = activity.reserveSystemRequestCode()
                    pending = PermissionRequest(code, target, current, reply)
                    try { activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), code) }
                    catch (error: RuntimeException) { pending = null; throw error }
                } else {
                    cancelPermission()
                    apply(target, enabled, reply)
                }
            }
        }
    }

    fun permissionResult(code: Int) {
        val request = pending?.takeIf { it.code == code } ?: return
        pending = null
        if (!request.current() || preferences.selected != request.target) {
            request.reply(null, "登录已改变，通知授权未应用。")
            return
        }
        apply(request.target, true, request.reply)
    }

    fun cancelPermission() {
        val request = pending ?: return
        pending = null
        request.reply(null, "授权已取消。")
    }

    private fun apply(target: CompanionTarget, requested: Boolean, reply: NativeReply) {
        val wasEnabled = preferences.enabled(target)
        // Permission revocation stops delivery but does not turn a previous enrollment into an OFF interval.
        val enabled = requested && (wasEnabled || CompanionNotice.allowed(activity))
        val saved = preferences.setEnabled(target, enabled)
        if (!enabled || !saved) {
            activity.stopService(service)
            MessageNotifications.clear(activity)
        }
        if (!saved) {
            if (enabled) preferences.setEnabled(target, false)
            reply(null, "陪伴设置保存失败，请检查存储空间。")
            return
        }
        startError = null
        if (enabled) restore(newEnrollment = !wasEnabled)
        reply(snapshot(target), null)
    }
}
