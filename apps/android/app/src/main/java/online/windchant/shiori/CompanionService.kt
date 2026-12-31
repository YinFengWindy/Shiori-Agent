package online.windchant.shiori

import android.app.Service
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewFeature
import online.windchant.shiori.CompanionHandshake.Result
import kotlin.random.Random

/** Owns a single paired connection independently of the Activity, browser and OTA lease. */
internal class CompanionService : Service() {
    companion object {
        // Service and controls run on the same main looper. Keep no static reference to either owner.
        var status: Pair<CompanionTarget, CompanionState>? = null
            private set
    }

    private val preferences by lazy { CompanionPreferences(this) }
    private val handler = Handler(Looper.getMainLooper())
    private var target: CompanionTarget? = null
    private var link: CompanionLink? = null
    private var displayed: CompanionState? = null
    private var backoff = 1000L
    private val timeout = Runnable { retry() }
    private val heartbeat = Runnable {
        if (!authorized()) return@Runnable
        if (link?.ping() == true) handler.postDelayed(timeout, 12000) else retry()
    }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val selected = preferences.selected
        if (selected == null || !preferences.enabled(selected) || !CompanionNotice.allowed(this)) {
            stop(null)
            return START_NOT_STICKY
        }
        if (selected == target && link != null) return START_STICKY
        clearConnection()
        target = selected
        displayed = null
        backoff = 1000L
        if (!display(CompanionState.CONNECTING)) return START_NOT_STICKY
        connect()
        return if (target != null) START_STICKY else START_NOT_STICKY
    }

    private fun authorized(): Boolean {
        val current = target ?: return false
        if (preferences.selected != current || !preferences.enabled(current)) stop(null)
        else if (!CompanionNotice.allowed(this)) stop(CompanionState.PERMISSION)
        else return true
        return false
    }

    private fun connect() {
        if (!authorized()) return
        val current = target ?: return
        // ProfileStore runs on the main looper and does not require a live WebView or Activity.
        val header = try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return stop(CompanionState.UNAVAILABLE)
            ProfileStore.getInstance().getProfile(ConnectionPolicy.profileName(current.origin))
                ?.cookieManager?.getCookie(current.origin + "/api/session")
        } catch (_: RuntimeException) { return stop(CompanionState.UNAVAILABLE) }
        val cookie = CompanionTarget.deviceCookie(header) ?: return stop(CompanionState.UNAUTHORIZED)
        link = CompanionLink(current, cookie, { handler.post(it) }, ::receive).also { it.connect() }
        handler.postDelayed(timeout, 25000)
    }

    private fun receive(result: Result) {
        if (!authorized()) return
        handler.removeCallbacks(timeout)
        when (result) {
            Result.WRONG_DEVICE -> stop(CompanionState.UNAUTHORIZED)
            Result.UNSUPPORTED -> stop(CompanionState.UNAVAILABLE)
            Result.RETRY -> retry()
            Result.CONNECTED -> {
                backoff = 1000L
                if (display(CompanionState.CONNECTED)) handler.postDelayed(heartbeat, 25000)
            }
        }
    }

    private fun retry() {
        clearConnection()
        if (!authorized() || !display(CompanionState.RECONNECTING)) return
        handler.postDelayed(::connect, backoff + Random.nextLong(backoff / 4))
        backoff = minOf(60000L, backoff * 2)
    }

    private fun display(state: CompanionState): Boolean {
        val current = target ?: return false
        if (displayed == state) return true
        try {
            startForeground(CompanionNotice.ID, CompanionNotice.build(this, state))
        } catch (_: SecurityException) { stop(CompanionState.PERMISSION); return false }
          catch (_: IllegalStateException) { stop(CompanionState.UNAVAILABLE); return false }
        displayed = state
        status = current to state
        return true
    }

    private fun clearConnection() {
        handler.removeCallbacksAndMessages(null)
        link?.cancel()
        link = null
    }

    private fun stop(reason: CompanionState?) {
        clearConnection()
        status = target?.let { current -> reason?.let { current to it } }
        target = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        clearConnection()
        if (target != null && target == status?.first) status = null
        target = null
        super.onDestroy()
    }
}
