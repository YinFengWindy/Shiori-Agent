package online.windchant.shiori

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream

/** Native window and transport boundary for the repository's shared business client. */
class MainActivity : Activity() {
    companion object { private const val PREFERENCE = "selected_origin" }
    private data class PendingUpload(val requestCode: Int, val callback: ValueCallback<Array<Uri>>)
    lateinit var transfers: FileTransfers
        private set
    private lateinit var root: FrameLayout
    private val preferences by lazy { getSharedPreferences("connection", MODE_PRIVATE) }
    private var browser: WebView? = null
    private var bridge: NativeBridge? = null
    private var documentReady = false
    private var documentGeneration = 0L
    private var upload: PendingUpload? = null
    private var requestSerial = 1

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestSerial = savedInstanceState?.getInt("systemRequestSerial", 1) ?: 1
        WindowCompat.setDecorFitsSystemWindows(window, false)
        root = FrameLayout(this).apply { setBackgroundColor(Color.rgb(249, 247, 255)) }
        setContentView(root)
        WindowCompat.getInsetsController(window, root).isAppearanceLightNavigationBars = true
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val area = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.setPadding(area.left, area.top, area.right, area.bottom)
            insets
        }
        transfers = FileTransfers(this)
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT
        ) { back() }
        if (!consumeConnectionIntent(intent)) {
            val saved = preferences.getString(PREFERENCE, null)
            if (saved == null) showConnection() else try { openInstance(ConnectionPolicy.parse(saved)) }
            catch (_: Exception) { showConnection("保存的地址不可用，请重新输入。") }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        consumeConnectionIntent(intent)
    }

    private fun consumeConnectionIntent(intent: Intent?): Boolean {
        val raw = when (intent?.action) {
            Intent.ACTION_VIEW -> intent.dataString
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            else -> null
        } ?: return false
        intent?.data = null
        intent?.removeExtra(Intent.EXTRA_TEXT)
        chooseConnection(raw)
        return true
    }

    fun showConnection(error: String? = null) {
        destroyBrowser()
        root.removeAllViews()
        root.addView(ConnectionScreen(this, preferences.getString(PREFERENCE, "").orEmpty(), error,
            ::chooseConnection, ::webViewSettings), FrameLayout.LayoutParams(-1, -1))
    }

    private fun chooseConnection(value: String) {
        val target = try { ConnectionPolicy.parse(value) }
        catch (_: Exception) {
            val message = "请粘贴有效的 HTTPS 实例地址或电脑端配对链接。"
            if (browser == null) showConnection(message) else notify(message)
            return
        }
        if (browser == null) showConnection()
        AlertDialog.Builder(this).setTitle(if (target.ticket == null) "连接实例" else "使用配对链接")
            .setMessage(target.origin + if (browser != null) "\n\n当前页面将关闭，请先保存需要保留的修改。" else "")
            .setNegativeButton("取消", null)
            .setPositiveButton("连接") { _, _ -> openInstance(target) }
            .show()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun openInstance(target: ConnectionTarget) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            showConnection("请更新 Android System WebView 后重试。当前版本无法提供所需的实例隔离与安全消息通道。")
            return
        }
        val bundlePresent = try { assets.open("client/index.html").close(); true } catch (_: Exception) { false }
        if (!bundlePresent) { showConnection("安装包缺少共享客户端，请安装完整构建。"); return }
        destroyBrowser()
        val origin = target.origin
        val web = WebView(this)
        // Profiles must be set before loading URLs or touching this WebView's cookie store.
        val profileName = ConnectionPolicy.profileName(origin)
        ProfileStore.getInstance().getOrCreateProfile(profileName)
        WebViewCompat.setProfile(web, profileName)
        browser = web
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
                if (ConnectionPolicy.externalUrl(url)) try { openExternal(url) } catch (_: Exception) { notify("无法打开这个链接。") }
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
                return try {
                    val stream = assets.open("client/$path")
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
                        mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff", "Referrer-Policy" to "no-referrer"), stream)
                } catch (_: Exception) { missingAsset() }
            }

            // The shared client may request info before load completion. Only this
            // APK entry can become the main document, and callbacks still check its URL.
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (documentReady) cancelFileOperations()
                documentGeneration++
                documentReady = view === browser && ConnectionPolicy.isEntry(url, origin)
            }
            override fun onPageFinished(view: WebView, url: String?) { documentReady = view === browser && ConnectionPolicy.isEntry(url, origin) }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                notify("证书验证失败，已拒绝不安全连接。")
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) { documentReady = false; notify("客户端页面未能加载，请重新连接。") }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) { request.deny() }
            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: android.webkit.GeolocationPermissions.Callback) {
                callback.invoke(origin, false, false)
            }
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                upload?.callback?.onReceiveValue(null)
                upload = null
                if (!trustedDocument(view)) { callback.onReceiveValue(null); return true }
                val mimeTypes = params.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.mapNotNull { type ->
                    if (type.startsWith('.')) MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.removePrefix("."))
                    else type.takeIf { it.matches(Regex("[a-zA-Z0-9.+_-]+/([a-zA-Z0-9.+_-]+|\\*)")) }
                }.distinct()
                val chooser = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(if (mimeTypes.size == 1) mimeTypes[0] else "*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                if (mimeTypes.size > 1) chooser.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
                try {
                    val requestCode = reserveSystemRequestCode()
                    upload = PendingUpload(requestCode, callback)
                    startActivityForResult(chooser, requestCode)
                }
                catch (_: Exception) { upload = null; callback.onReceiveValue(null); notify("无法打开系统文件选择器。") }
                return true
            }
        }
        web.setDownloadListener { _, _, _, _, _ -> notify("请使用页面中的保存或分享操作。") }
        bridge = NativeBridge(this, web, origin).also { it.attach() }
        preferences.edit().putString(PREFERENCE, origin).apply()
        root.removeAllViews()
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        web.loadUrl(target.entryUrl())
    }

    fun trustedDocument(view: WebView): Boolean = view === browser && documentReady
    fun documentIdentity(view: WebView): Long? = documentGeneration.takeIf { trustedDocument(view) }

    /** Never recycle a request code while an old system picker may still return it. */
    fun reserveSystemRequestCode(): Int {
        check(requestSerial <= 65535) { "系统文件请求过多，请重启应用。" }
        return requestSerial++
    }

    fun cancelFileOperations() {
        transfers.cancelForConnection()
        upload?.callback?.onReceiveValue(null)
        upload = null
    }

    fun openExternal(url: String) {
        require(ConnectionPolicy.externalUrl(url)) { "不支持这个链接类型。" }
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
    }

    private fun missingAsset() = WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
        mapOf("X-Content-Type-Options" to "nosniff"), ByteArrayInputStream("Bundled resource not found".toByteArray()))

    private fun webViewSettings() {
        val provider = WebView.getCurrentWebViewPackage()?.packageName ?: "com.google.android.webview"
        try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$provider"))) }
        catch (_: Exception) { notify("请在系统设置中更新 Android System WebView。"); }
    }

    @Deprecated("Handled by the platform back dispatcher on Android 13 and newer")
    override fun onBackPressed() { back() }

    private fun back() {
        val web = browser
        if (web?.canGoBack() == true) { web.goBack(); return }
        if (web == null) { finish(); return }
        AlertDialog.Builder(this).setTitle("离开 Shiori？")
            .setPositiveButton("退出") { _, _ -> finish() }
            .setNeutralButton("连接设置") { _, _ -> showConnection() }
            .setNegativeButton("继续使用", null).show()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (transfers.onActivityResult(requestCode, resultCode, data)) return
        if (requestCode == upload?.requestCode) {
            val callback = upload?.callback ?: return
            upload = null
            val uris = if (resultCode == RESULT_OK) {
                val clip = data?.clipData
                if (clip != null) (0 until clip.itemCount).map { clip.getItemAt(it).uri }
                else listOfNotNull(data?.data)
            } else emptyList()
            callback.onReceiveValue(uris.filter { it.scheme == "content" }.distinct().takeIf { it.isNotEmpty() }?.toTypedArray())
        }
    }

    override fun onPause() {
        browser?.let { WebViewCompat.getProfile(it).cookieManager.flush(); it.onPause() }
        super.onPause()
    }
    override fun onResume() { super.onResume(); browser?.onResume() }
    override fun onDestroy() { destroyBrowser(); transfers.close(); super.onDestroy() }
    override fun onSaveInstanceState(outState: Bundle) {
        outState.putInt("systemRequestSerial", requestSerial)
        super.onSaveInstanceState(outState)
    }

    private fun destroyBrowser() {
        documentReady = false
        documentGeneration++
        cancelFileOperations()
        bridge?.close()
        bridge = null
        browser?.let { web ->
            WebViewCompat.getProfile(web).cookieManager.flush()
            web.stopLoading()
            root.removeView(web)
            web.removeAllViews()
            web.destroy()
        }
        browser = null
    }

    private fun notify(message: String) = runOnUiThread { Toast.makeText(this, message, Toast.LENGTH_SHORT).show() }
}
