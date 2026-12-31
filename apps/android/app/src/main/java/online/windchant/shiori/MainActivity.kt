package online.windchant.shiori

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewFeature
import android.widget.LinearLayout
import com.journeyapps.barcodescanner.ScanOptions
import com.google.zxing.client.android.Intents

/** Owns the selected instance and keeps it alive until another login succeeds. */
class MainActivity : Activity() {
    internal val companionControls by lazy { CompanionControls(this) }
    internal val notificationBridge by lazy { NotificationBridge(this) }
    internal val notificationForeground get() = resumed && hasWindowFocus() && !isFinishing && !isDestroyed
    private data class PendingUpload(val requestCode: Int, val callback: ValueCallback<Array<Uri>>)
    lateinit var transfers: FileTransfers
        private set
    private lateinit var root: FrameLayout
    private var editor: ConnectionScreen? = null
    private var confirmation: AlertDialog? = null
    private lateinit var pages: LinearLayout
    private lateinit var documents: FrameLayout
    private var cancelBar: View? = null
    private val sessions = LoginSessions<InstanceBrowser> { session ->
        (session.root.parent as? android.view.ViewGroup)?.removeView(session.root)
        session.close()
    }
    private var scanRequest: Int? = null
    private var connectionRequest = 0L
    private var deferredOrigin: ConnectionTarget? = null
    private var resumed = false
    private var upload: PendingUpload? = null
    private var requestSerial = 1
    private val ota by lazy { OtaRuntime.get(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestSerial = savedInstanceState?.getInt("systemRequestSerial", 1) ?: 1
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= 28) window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.shiori_paper)) }
        pages = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        documents = FrameLayout(this)
        pages.addView(documents, LinearLayout.LayoutParams(-1, 0, 1f))
        root.addView(pages)
        setContentView(root)
        WindowCompat.getInsetsController(window, root).isAppearanceLightNavigationBars = true
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            val handled = bars or WindowInsetsCompat.Type.ime()
            val safe = insets.getInsets(bars)
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            // Keep landscape cutouts outside hit targets and resize the whole viewport for the IME.
            view.setPadding(maxOf(safe.left, ime.left), ime.top, maxOf(safe.right, ime.right), ime.bottom)
            val top = (safe.top - ime.top).coerceAtLeast(0)
            val bottom = (safe.bottom - ime.bottom).coerceAtLeast(0)
            editor?.setPadding(0, top, 0, bottom)
            cancelBar?.let { it.setPadding(it.paddingLeft, top, it.paddingRight, 0) }
            sessions.visible?.applySafeArea(if (cancelBar == null) top else 0, bottom)
            WindowInsetsCompat.Builder(insets).setInsets(handled, Insets.NONE)
                .setInsetsIgnoringVisibility(bars, Insets.NONE).setDisplayCutout(null).build()
        }
        transfers = FileTransfers(this)
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT
        ) { back() }
        companionControls.reportPreviousExit()
        deferredOrigin = savedOrigin()?.let { runCatching { ConnectionPolicy.parse(it) }.getOrNull() }
        if (savedInstanceState == null) notificationBridge.accept(intent)
        if (!consumeConnectionIntent(intent)) restoreOrigin()
    }

    /** A page or native header can change while the system bars stay still. */
    internal fun refreshSafeArea() = ViewCompat.requestApplyInsets(root)

    private fun savedOrigin() = companionControls.selectedOrigin

    private fun restoreOrigin() {
        val target = deferredOrigin
        if (target == null) showConnection() else openInstance(target, restoring = true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!notificationBridge.accept(intent)) consumeConnectionIntent(intent)
    }

    private fun consumeConnectionIntent(intent: Intent?): Boolean {
        val raw = when (intent?.action) {
            Intent.ACTION_VIEW -> intent.dataString
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            else -> null
        } ?: return false
        intent?.data = null
        intent?.removeExtra(Intent.EXTRA_TEXT)
        showConnection()
        chooseConnection(raw)
        return true
    }

    fun showConnection(error: String? = null, needsWebViewUpdate: Boolean = false) {
        NotificationViewing.clear()
        connectionRequest++
        confirmation?.dismiss()
        confirmation = null
        scanRequest = null
        if (sessions.candidate != null) cancelFileOperations()
        sessions.cancel()
        removeCancelBar()
        val previous = sessions.current
        if (previous != null) {
            cancelFileOperations()
            previous.pause()
            previous.root.visibility = View.GONE
        }
        editor?.let { it.showError(error, needsWebViewUpdate); return }
        val cancel = if (previous != null || deferredOrigin != null) ::cancelLogin else null
        editor = ConnectionScreen(this, previous?.origin ?: savedOrigin().orEmpty(), ::chooseConnection,
            ::scan, ::webViewSettings, ::back, cancel).also {
            root.addView(it, FrameLayout.LayoutParams(-1, -1))
            it.showError(error, needsWebViewUpdate)
        }
        refreshSafeArea()
    }

    private fun cancelLogin() {
        connectionRequest++
        scanRequest = null
        cancelFileOperations()
        sessions.cancel()
        removeCancelBar()
        editor?.let(root::removeView)
        editor = null
        val previous = sessions.current
        if (previous == null) { restoreOrigin(); return }
        previous.root.visibility = View.VISIBLE
        if (resumed) previous.resume()
    }

    private fun scan() {
        connectionRequest++
        val code = reserveSystemRequestCode()
        val options = ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setOrientationLocked(false).setBeepEnabled(false).setBarcodeImageEnabled(false)
            .setPrompt("扫描电脑端的 Shiori 配对二维码")
        try {
            scanRequest = code
            startActivityForResult(options.createScanIntent(this), code)
        } catch (_: android.content.ActivityNotFoundException) {
            scanRequest = null
            editor?.showError("无法打开相机，请粘贴配对链接。")
        }
    }

    private fun chooseConnection(value: String) {
        connectionRequest++
        val target = try { ConnectionPolicy.parse(value) } catch (_: Exception) {
            editor?.showError("请输入 HTTPS 实例地址或电脑端的配对链接。")
            return
        }
        confirmation?.dismiss()
        confirmation = AlertDialog.Builder(this).setTitle("连接到这台电脑？").setMessage(target.origin)
            .setNegativeButton("取消", null).setPositiveButton("连接") { _, _ -> openInstance(target) }
            .setOnDismissListener { dialog -> if (dialog === confirmation) confirmation = null }.show()
    }

    private fun openInstance(target: ConnectionTarget, restoring: Boolean = false) {
        fun openFailed(message: String, needsWebViewUpdate: Boolean = false) {
            if (restoring) deferredOrigin = null
            showConnection(message, needsWebViewUpdate)
        }
        val supported = try {
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
        } catch (_: RuntimeException) { false }
        if (!supported) {
            openFailed("请更新 Android System WebView 后重试。", needsWebViewUpdate = true)
            return
        }
        val request = ++connectionRequest
        ota.acquireSession { selected, error ->
            if (isDestroyed || isFinishing || request != connectionRequest) return@acquireSession
            if (selected == null) { openFailed(error ?: "安装包缺少共享客户端，请安装完整构建。"); return@acquireSession }
            val instance = InstanceBrowser(this, target.origin)
            sessions.start(instance)
            if (restoring) {
                sessions.confirm(instance)
                deferredOrigin = null
            }
            editor?.let(root::removeView)
            editor = null
            if (!restoring) {
                cancelBar = ConnectionScreen.cancelBar(this, target.origin, sessions.current != null || deferredOrigin != null, ::cancelLogin).also { pages.addView(it, 0) }
            }
            documents.addView(instance.root, FrameLayout.LayoutParams(-1, -1))
            refreshSafeArea()
            try {
                instance.open(target, selected)
                if (resumed) instance.resume()
            } catch (_: RuntimeException) {
                browserFailed(instance, "无法打开此实例，请检查 Android System WebView 后重试。", needsWebViewUpdate = true)
            }
        }
    }

    internal fun isVisible(instance: InstanceBrowser) = editor == null && sessions.visible === instance

    internal fun confirmLogin(instance: InstanceBrowser, target: CompanionTarget) {
        if (sessions.confirm(instance)) {
            deferredOrigin = null
            removeCancelBar()
        } else if (sessions.current !== instance || !isVisible(instance)) return
        // A restored browser is already current, but its grant may have changed after pairing again.
        companionControls.confirm(target, resumed)
    }

    internal fun isSelected(instance: InstanceBrowser) = sessions.current === instance && isVisible(instance)

    private fun removeCancelBar() {
        cancelBar?.let(pages::removeView)
        cancelBar = null
        refreshSafeArea()
    }

    internal fun browserFailed(instance: InstanceBrowser, error: String, needsWebViewUpdate: Boolean = false) {
        if (instance !== sessions.visible) {
            if (instance === sessions.current) deferredOrigin = ConnectionTarget(instance.origin)
            sessions.forget(instance)
            return
        }
        cancelFileOperations()
        sessions.forget(instance)
        showConnection(error, needsWebViewUpdate)
    }

    fun chooseFiles(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        upload?.callback?.onReceiveValue(null)
        upload = null
        val mimeTypes = params.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.mapNotNull { type ->
            if (type.startsWith('.')) MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.removePrefix("."))
            else type.takeIf { it.matches(Regex("[a-zA-Z0-9.+_-]+/([a-zA-Z0-9.+_-]+|\\*)")) }
        }.distinct()
        val chooser = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(if (mimeTypes.size == 1) mimeTypes[0] else "*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
        if (mimeTypes.size > 1) chooser.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
        try {
            val requestCode = reserveSystemRequestCode()
            upload = PendingUpload(requestCode, callback)
            startActivityForResult(chooser, requestCode)
        }
        catch (_: Exception) { upload = null; callback.onReceiveValue(null); notify("无法打开系统文件选择器。") }
        return true
    }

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

    private fun webViewSettings() {
        val provider = WebView.getCurrentWebViewPackage()?.packageName ?: "com.google.android.webview"
        try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$provider"))) }
        catch (_: Exception) { notify("请在系统设置中更新 Android System WebView。"); }
    }

    @Deprecated("Handled by the platform back dispatcher on Android 13 and newer")
    override fun onBackPressed() { back() }

    private fun back() {
        if (editor?.backToMethods() == true) { connectionRequest++; return }
        if (sessions.candidate != null || (editor != null && sessions.current != null)) { cancelLogin(); return }
        if (editor != null && deferredOrigin != null) { cancelLogin(); return }
        if (editor == null && sessions.current?.goBack() == true) return
        if (sessions.current == null) { ota.endSession(); finish(); return }
        AlertDialog.Builder(this).setTitle("离开 Shiori？")
            .setPositiveButton("退出") { _, _ -> ota.endSession(); finish() }
            .setNeutralButton("实例登录") { _, _ -> showConnection() }
            .setNegativeButton("继续使用", null).show()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == scanRequest) {
            scanRequest = null
            val raw = data?.getStringExtra(Intents.Scan.RESULT)
            if (resultCode == RESULT_OK && raw != null) chooseConnection(raw)
            else if (data?.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false) == true)
                editor?.showError("未获得相机权限。可在系统设置中允许相机访问，或粘贴配对链接。")
            return
        }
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

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        companionControls.permissionResult(requestCode)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) NotificationViewing.clear()
    }

    override fun onPause() {
        resumed = false
        NotificationViewing.clear()
        sessions.visible?.pause()
        super.onPause()
    }
    override fun onResume() {
        super.onResume()
        resumed = true
        companionControls.restore()
        if (editor == null) sessions.visible?.resume()
    }
    override fun onDestroy() {
        NotificationViewing.clear()
        companionControls.cancelPermission()
        connectionRequest++
        cancelFileOperations()
        sessions.close()
        transfers.close()
        super.onDestroy()
    }
    override fun onSaveInstanceState(outState: Bundle) {
        outState.putInt("systemRequestSerial", requestSerial)
        super.onSaveInstanceState(outState)
    }

    internal fun notify(message: String) = runOnUiThread { Toast.makeText(this, message, Toast.LENGTH_SHORT).show() }
}
