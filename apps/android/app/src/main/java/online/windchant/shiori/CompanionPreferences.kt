package online.windchant.shiori

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/** The origin and the identity that confirmed it form a single durable selection. */
internal class CompanionPreferences(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("connection", Context.MODE_PRIVATE)
    val origin get() = prefs.getString("selected_origin", null)
    val selected: CompanionTarget? get() {
        val host = origin ?: return null
        val instance = prefs.getString("selected_instance", null) ?: return null
        val device = prefs.getString("selected_device", null) ?: return null
        return try { CompanionTarget(host, instance, device) } catch (_: IllegalArgumentException) { null }
    }

    fun select(target: CompanionTarget) {
        val previous = selected
        prefs.edit {
            if (previous != null) remove(tapKey(previous))
            putString("selected_origin", target.origin)
            putString("selected_instance", target.instance)
            putString("selected_device", target.device)
        }
    }

    fun enabledSince(target: CompanionTarget) = prefs.getLong(target.preferenceKey, 0L)
    fun enabled(target: CompanionTarget) = enabledSince(target) > 0L
    fun requested(target: CompanionTarget) = prefs.contains(target.preferenceKey)
    fun revoked(target: CompanionTarget) = prefs.getBoolean("revoked:${target.preferenceKey}", false)

    private fun ledgerKey(target: CompanionTarget) = "notifications:${target.preferenceKey}"
    private fun tapKey(target: CompanionTarget) = "tap:${target.preferenceKey}"

    fun ledger(target: CompanionTarget) =
        NotificationLedger.decode(prefs.getString(ledgerKey(target), null), enabledSince(target))

    fun checkpoint(target: CompanionTarget, ledger: NotificationLedger) {
        check(selected == target && enabledSince(target) == ledger.since)
        check(prefs.edit().putString(ledgerKey(target), ledger.encode()).commit())
    }

    fun pending(target: CompanionTarget) =
        NotificationTap.decode(prefs.getString(tapKey(target), null), enabledSince(target))

    fun tapped(target: CompanionTarget, tap: NotificationTap): Boolean = selected == target &&
        enabledSince(target) == tap.since && prefs.edit().putString(tapKey(target), tap.encode()).commit()

    fun acknowledge(target: CompanionTarget, token: String) {
        if (pending(target)?.token == token) check(prefs.edit().remove(tapKey(target)).commit())
    }

    /** Persist OFF before releasing the service so a sticky restart cannot undo it. */
    // The KTX edit helper discards the commit result; the switch must report a failed write.
    fun setEnabled(target: CompanionTarget, enabled: Boolean, revoked: Boolean = false): Boolean {
        if (enabled && enabled(target)) return true
        return prefs.edit().putLong(target.preferenceKey, if (enabled) System.currentTimeMillis() else 0L)
            .putBoolean("revoked:${target.preferenceKey}", revoked)
            .remove(ledgerKey(target)).remove(tapKey(target)).commit()
    }
}

/** Runtime health is never restored from disk. */
internal enum class CompanionState { OFF, CONNECTING, CONNECTED, RECONNECTING, PERMISSION, UNAUTHORIZED, UNAVAILABLE }
