package online.windchant.shiori

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import org.json.JSONObject

/** One isolated instance document, including its WebView profile and OTA boot lease. */
internal class InstanceBrowser(val activity: MainActivity, val origin: String) {
    val root = FrameLayout(activity)
    private val ota = OtaRuntime.get(activity)
    private var browser: WebView? = null
    private var bridge: NativeBridge? = null
    private var documentReady = false
    @Volatile private var documentGeneration = 0L
    private var bootTicket: OtaBootTicket? = null
    private var bootSession: BundleSession? = null
    private var bootCover: TextView? = null
    private val bootHandler = Handler(Looper.getMainLooper())
    private var bootRemaining = 30000L
    private var bootStarted = 0L
    private var resumed = false
    private var bootAcknowledged = false
    private val bootTimeout = Runnable {
        bootStarted = 0L
        bootRemaining = 0L
        bootSession?.bootRemainingMillis = 0L
        bootTicket?.let { failBundle(it) }
    }
    private var authenticated: CompanionTarget? = null
    val confirmedTarget get() = authenticated?.takeIf { bootAcknowledged && documentReady }
    private var drawsBehindBars = false
    private var pageInsets: Pair<Int, Int>? = null

    /** Old OTA bundles use native padding. Opted-in documents paint their own bar surfaces. */
    fun applySafeArea(top: Int, bottom: Int) {
        if (!drawsBehindBars) {
            root.setPadding(0, top, 0, bottom)
            return
        }
        root.setPadding(0, 0, 0, 0)
        val next = top to bottom
        if (pageInsets == next) return
        pageInsets = next
        browser?.evaluateJavascript("""(() => {
            const style = document.documentElement.style;
            style.setProperty('--mobile-safe-top', ($top / devicePixelRatio) + 'px');
            style.setProperty('--mobile-safe-bottom', ($bottom / devicePixelRatio) + 'px');
        })()""", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun open(target: ConnectionTarget, selected: BundleSession) {
        close()
        val source = selected.source // Every request captures this complete immutable version.

        val web = WebView(activity)
        browser = web // The owner can dispose even if profile setup fails.
        // Profiles must be set before loading URLs or touching this WebView's cookie store.
        val profileName = ConnectionPolicy.profileName(origin)
        ProfileStore.getInstance().getOrCreateProfile(profileName)
        WebViewCompat.setProfile(web, profileName)
        web.isSaveEnabled = false
        web.setBackgroundColor(Color.WHITE)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = true // SAF content URIs are required for user-selected uploads.
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = true
            safeBrowsingEnabled = true
        }
        WebViewCompat.getProfile(web).cookieManager.setAcceptCookie(true)
        WebViewCompat.getProfile(web).cookieManager.setAcceptThirdPartyCookies(web, false)
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return !ConnectionPolicy.isEntry(request.url.toString(), origin)
                val url = request.url.toString()
                if (ConnectionPolicy.isEntry(url, origin)) return false
                if (activity.isVisible(this@InstanceBrowser) && ConnectionPolicy.externalUrl(url)) try { activity.openExternal(url) } catch (_: Exception) { notify("无法打开这个链接。") }
                return true
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                // SAF grants are consumed by the file chooser/upload mechanism,
                // never by arbitrary web subresource URLs (including after a switch).
                if (request.url.scheme == "content" || request.url.scheme == "file") return missingAsset()
                val url = request.url.toString()
                if (!ConnectionPolicy.isBundledNamespace(url, origin)) return null
                val path = ConnectionPolicy.assetPath(url, origin)
                if (path == null || request.method != "GET") return missingAsset()
                val resourceDocument = documentGeneration
                return try {
                    val stream = source.open(path) ?: throw java.io.FileNotFoundException(path)
                    val guarded = object : FilterInputStream(stream) {
                        override fun read(): Int = try { super.read() } catch (error: Exception) { resourceFailed(web, path, resourceDocument); throw error }
                        override fun read(bytes: ByteArray, offset: Int, length: Int): Int = try { `in`.read(bytes, offset, length) }
                            catch (error: Exception) { resourceFailed(web, path, resourceDocument); throw error }
                    }
                    val mime = when (path.substringAfterLast('.').lowercase()) {
                        "js", "mjs" -> "application/javascript"
                        "css" -> "text/css"
                        "html" -> "text/html"
                        "svg" -> "image/svg+xml"
                        "json" -> "application/json"
                        "woff2" -> "font/woff2"
                        else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(path.substringAfterLast('.')) ?: "application/octet-stream"
                    }
                    WebResourceResponse(mime, "UTF-8", 200, "OK",
                        mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff", "Referrer-Policy" to "no-referrer"), guarded)
                } catch (_: Exception) { resourceFailed(web, path, resourceDocument); missingAsset() }
            }

            // The shared client may request info before load completion. Only this
            // APK entry can become the main document, and callbacks still check its URL.
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (view !== browser) return
                if (activity.isSelected(this@InstanceBrowser)) NotificationViewing.clear()
                if (documentReady) cancelVisibleFileOperations()
                documentGeneration++
                documentReady = view === browser && ConnectionPolicy.isEntry(url, origin)
                if (documentReady) beginDocumentBoot(selected)
            }
            override fun onPageFinished(view: WebView, url: String?) { if (view === browser) documentReady = ConnectionPolicy.isEntry(url, origin) }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                notify("证书验证失败，已拒绝不安全连接。")
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (view === browser && request.isForMainFrame && ConnectionPolicy.isEntry(request.url.toString(), origin)) {
                    documentReady = false; bootTicket?.let { failBundle(it) } ?: failed("客户端未能启动，请重试。")
                }
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (view === browser) {
                    if (activity.isSelected(this@InstanceBrowser)) NotificationViewing.clear()
                    // Only destroy a dead renderer. Keep its boot lease for recovery if still pending.
                    documentReady = false
                    documentGeneration++
                    cancelVisibleFileOperations()
                    browser = null
                    bridge = null
                    root.removeView(view)
                    view.destroy()
                    val pending = bootTicket?.takeUnless { bootAcknowledged }
                    if (pending != null) failBundle(pending) else failed("客户端显示进程已停止，请重新连接。")
                }
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) { request.deny() }
            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: android.webkit.GeolocationPermissions.Callback) {
                callback.invoke(origin, false, false)
            }
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (trustedDocument(view)) return activity.chooseFiles(callback, params)
                callback.onReceiveValue(null)
                return true
            }
        }
        web.setDownloadListener { _, _, _, _, _ -> notify("请使用页面中的保存或分享操作。") }
        bridge = NativeBridge(this, web, origin).also { it.attach() }
        root.removeAllViews()
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        web.loadUrl(target.entryUrl())
    }

    fun trustedDocument(view: WebView): Boolean = activity.isVisible(this) && documentIdentity(view) != null
    fun documentIdentity(view: WebView): Long? = documentGeneration.takeIf { view === browser && documentReady }

    /** Authentication and a healthy bundle can arrive in either order. */
    fun connectionReady(target: CompanionTarget) {
        authenticated = target
        if (bootAcknowledged) activity.confirmLogin(this, target)
    }

    /** Only the current document receives its own startup token. */
    fun otaInfo(): JSONObject = ota.snapshot(bootTicket)

    fun checkOta(respond: NativeReply) { ota.check { respond(it, null) } }

    fun bundleReady(payload: JSONObject, respond: NativeReply) {
        val ticket = bootTicket
        val token = payload.opt("bootToken") as? String
        if (ticket == null || token == null || payload.opt("runtime") != ota.config.runtime ||
            payload.opt("clientApi") != ota.config.clientApi || payload.opt("storageEpoch") != ota.config.storageEpoch) {
            respond(JSONObject().put("accepted", false), null); return
        }
        ota.ready(ticket, token) { accepted ->
            if (accepted && bootTicket === ticket) {
                bootAcknowledged = true
                drawsBehindBars = payload.opt("drawsBehindBars") == true
                activity.refreshSafeArea()
                stopBootClock()
                authenticated?.let { activity.confirmLogin(this, it) }
                bootCover?.let { root.removeView(it) }; bootCover = null
            }
            respond(JSONObject().put("accepted", accepted), null)
        }
    }

    fun bundleFailed(payload: JSONObject, respond: NativeReply) {
        val ticket = bootTicket
        if (ticket == null || payload.opt("bootToken") != ticket.token) {
            respond(JSONObject().put("accepted", false), null); return
        }
        failBundle(ticket, respond)
    }

    private fun beginDocumentBoot(selected: BundleSession) {
        closeDocumentBoot()
        drawsBehindBars = false
        pageInsets = null
        activity.refreshSafeArea()
        authenticated = null
        bootSession = selected
        bootTicket = OtaBootTicket(selected.id)
        bootAcknowledged = false
        bootRemaining = selected.bootRemainingMillis
        // A fresh trial cannot accept user edits until success is durably recorded.
        if (!selected.confirmed) {
            bootCover = TextView(activity).apply {
                text = "正在启动客户端…"; gravity = Gravity.CENTER
                setBackgroundColor(activity.getColor(R.color.shiori_canvas)); isClickable = true; isFocusable = true
            }.also { root.addView(it, FrameLayout.LayoutParams(-1, -1)) }
            resumeBootClock()
        }
    }

    private fun resourceFailed(view: WebView, path: String, generation: Long) {
        if (path != "index.html" && path.substringAfterLast('.') !in setOf("js", "mjs", "css")) return
        activity.runOnUiThread { if (browser === view && generation == documentGeneration) bootTicket?.let { failBundle(it) } }
    }

    private fun failBundle(ticket: OtaBootTicket, respond: NativeReply? = null) {
        stopBootClock()
        ota.failed(ticket, ticket.token) { accepted, replacement, error ->
            respond?.invoke(JSONObject().put("accepted", accepted), null)
            if (!accepted || bootTicket !== ticket || activity.isDestroyed) return@failed
            if (replacement != null) {
                open(ConnectionTarget(origin), replacement)
            } else if (error != null || !bootAcknowledged) {
                failed(error ?: "客户端未能启动，请关闭应用后重试或安装完整 APK。")
            } else {
                notify("客户端出现错误，下次启动将恢复可用版本。")
            }
        }
    }

    private fun resumeBootClock() {
        if (!resumed || bootCover == null || bootAcknowledged || bootStarted != 0L) return
        bootStarted = SystemClock.elapsedRealtime()
        bootHandler.postDelayed(bootTimeout, bootRemaining.coerceAtLeast(1))
    }
    private fun stopBootClock() {
        bootHandler.removeCallbacks(bootTimeout)
        if (bootStarted != 0L) bootRemaining = (bootRemaining - (SystemClock.elapsedRealtime() - bootStarted)).coerceAtLeast(0)
        bootSession?.bootRemainingMillis = bootRemaining
        bootStarted = 0L
    }
    private fun closeDocumentBoot() {
        stopBootClock(); bootTicket?.close(); bootTicket = null
        bootSession = null
        bootCover?.let { root.removeView(it) }; bootCover = null
    }

    fun pause() {
        resumed = false
        stopBootClock()
        browser?.let { WebViewCompat.getProfile(it).cookieManager.flush(); it.onPause() }
    }

    fun resume() { resumed = true; browser?.onResume(); resumeBootClock() }

    fun goBack(): Boolean {
        val web = browser ?: return false
        if (!web.canGoBack()) return false
        web.goBack()
        return true
    }

    private fun cancelVisibleFileOperations() { if (activity.isVisible(this)) activity.cancelFileOperations() }
    private fun notify(message: String) { if (activity.isVisible(this)) activity.notify(message) }
    private fun failed(message: String) { activity.browserFailed(this, message) }

    private fun missingAsset() = WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
        mapOf("X-Content-Type-Options" to "nosniff"), ByteArrayInputStream("Bundled resource not found".toByteArray()))

    fun close() {
        if (activity.isSelected(this)) NotificationViewing.clear()
        closeDocumentBoot()
        documentReady = false
        documentGeneration++
        cancelVisibleFileOperations()
        bridge?.close()
        bridge = null
        browser?.let { web ->
            web.stopLoading()
            root.removeView(web)
            web.removeAllViews()
            web.destroy()
        }
        browser = null
    }
}
