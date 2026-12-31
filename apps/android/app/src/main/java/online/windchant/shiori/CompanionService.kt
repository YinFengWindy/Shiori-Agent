package online.windchant.shiori

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewFeature
import online.windchant.shiori.CompanionHandshake.Result
import org.json.JSONException
import org.json.JSONObject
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
    private var since = 0L
    private var link: CompanionLink? = null
    private var consumer: NotificationConsumer? = null
    private var messages: NotificationDisplay? = null
    private var changedDuringPull = false
    private var scheduled = false
    private val pageTimeout = Runnable { retry() }
    private val refresh = Runnable { pull() }
    private var displayed: CompanionState? = null
    private var backoff = 1000L
    private val timeout = Runnable { retry() }
    private val heartbeat = Runnable {
        if (!authorized()) return@Runnable
        if (link?.ping() == true) handler.postDelayed(timeout, 12000) else retry()
    }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!authorized()) return
            if (intent.action == Intent.ACTION_SCREEN_OFF || !notificationUnlocked()) {
                NotificationViewing.clear()
                messages?.redact()
            } else changed()
        }
    }

    override fun onCreate() {
        super.onCreate()
        ContextCompat.registerReceiver(this, screen, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val selected = preferences.selected
        if (selected == null || !preferences.enabled(selected) || !CompanionNotice.allowed(this)) {
            stop(null)
            return START_NOT_STICKY
        }
        if (selected == target && since == preferences.enabledSince(selected) && link != null) return START_STICKY
        clearConnection()
        target = selected
        since = preferences.enabledSince(selected)
        displayed = null
        backoff = 1000L
        if (!display(CompanionState.CONNECTING)) return START_NOT_STICKY
        connect()
        return if (target != null) START_STICKY else START_NOT_STICKY
    }

    private fun authorized(): Boolean {
        val current = target ?: return false
        if (preferences.selected != current || preferences.enabledSince(current) != since) stop(null)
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
        val sink = NotificationDisplay(this, current, cookie, { handler.post(it) }, ::changed, {
            if (authorized()) stop(CompanionState.UNAUTHORIZED)
        })
        messages = sink
        val ledger = try { preferences.ledger(current) }
            catch (_: JSONException) { return stop(CompanionState.UNAVAILABLE) }
            catch (_: IllegalArgumentException) { return stop(CompanionState.UNAVAILABLE) }
        consumer = NotificationConsumer(current, since, ledger, sink, { scope ->
            NotificationViewing.matches(current, scope, SystemClock.elapsedRealtime(), notificationUnlocked())
        }, { preferences.checkpoint(current, it) })
        link = CompanionLink(current, cookie, { handler.post(it) }, ::receive,
            changed = ::changed, response = ::response).also { it.connect() }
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
                if (!display(CompanionState.CONNECTED)) return
                handler.postDelayed(heartbeat, 25000)
                // Reconcile on ready and pong, even if the server's invalidation hint was lost.
                pull()
            }
        }
    }

    private fun changed() {
        if (displayed != CompanionState.CONNECTED || !authorized()) return
        if (consumer?.busy == true) changedDuringPull = true
        else if (!scheduled) scheduled = handler.postDelayed(refresh, 100)
    }

    private fun pull() {
        val current = consumer ?: return
        if (current.busy || !authorized()) return
        handler.removeCallbacks(refresh)
        scheduled = false
        changedDuringPull = false
        send(current.start())
    }

    private fun send(request: NotificationRequest) {
        if (link?.send(request) == true) handler.postDelayed(pageTimeout, 20000) else retry()
    }

    private fun response(body: JSONObject) {
        if (!authorized()) return
        handler.removeCallbacks(pageTimeout)
        val current = consumer ?: return
        val next = try { current.receive(body, changedDuringPull) }
            catch (_: JSONException) { return stop(CompanionState.UNAVAILABLE) }
            catch (_: SecurityException) { return stop(CompanionState.PERMISSION) }
            catch (_: IllegalArgumentException) { return stop(CompanionState.UNAVAILABLE) }
            catch (_: RuntimeException) { return retry() }
        when {
            next != null -> send(next)
            changedDuringPull -> pull()
            else -> backoff = 1000L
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
        scheduled = false
        link?.cancel()
        link = null
        consumer = null
        messages?.close(target?.let { preferences.selected == it && preferences.enabledSince(it) == since } == true)
        messages = null
    }

    private fun stop(reason: CompanionState?) {
        val current = target
        if (current != null && preferences.selected == current && preferences.enabledSince(current) == since) {
            if (reason == CompanionState.UNAUTHORIZED) preferences.setEnabled(current, false, revoked = true)
            if (reason == CompanionState.UNAUTHORIZED || reason == CompanionState.PERMISSION) MessageNotifications.clear(this)
        }
        clearConnection()
        status = target?.let { current -> reason?.let { current to it } }
        target = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        unregisterReceiver(screen)
        clearConnection()
        if (target != null && target == status?.first) status = null
        target = null
        super.onDestroy()
    }
}
