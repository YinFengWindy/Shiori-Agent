package online.windchant.shiori

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import java.util.concurrent.ConcurrentHashMap

/** The explicit PendingIntent target records a user-selected share destination. */
class ShareTargetReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val target = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_CHOSEN_COMPONENT, ComponentName::class.java)
            else @Suppress("DEPRECATION") (intent.getParcelableExtra(Intent.EXTRA_CHOSEN_COMPONENT) as? ComponentName)
        if (target != null) ShareSelection.complete(intent.getStringExtra("share_token") ?: return)
    }
}

internal object ShareSelection {
    private val callbacks = ConcurrentHashMap<String, () -> Unit>()
    fun register(token: String, selected: () -> Unit) { callbacks[token] = selected }
    fun remove(token: String) { callbacks.remove(token) }
    fun complete(token: String) { callbacks.remove(token)?.invoke() }
}
