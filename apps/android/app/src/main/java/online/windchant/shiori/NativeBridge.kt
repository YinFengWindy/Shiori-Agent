package online.windchant.shiori

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import org.json.JSONObject

/** A fixed message protocol injected only for the selected HTTPS origin. */
internal class NativeBridge(private val session: InstanceBrowser, private val webView: WebView, private val origin: String) {
    private val activity get() = session.activity
    private var active = true

    fun attach() {
        WebViewCompat.addWebMessageListener(webView, "ShioriAndroid", setOf(origin)) { view, message, source, mainFrame, reply ->
            if (!active ||
                !ConnectionPolicy.allowsMessage(source.toString(), mainFrame, view.url, origin)) return@addWebMessageListener
            val document = session.documentIdentity(view) ?: return@addWebMessageListener
            val text = message.data ?: return@addWebMessageListener
            if (text.length > FilePayloadPolicy.MAX_MESSAGE_CHARS) return@addWebMessageListener
            val request = try { JSONObject(text) } catch (_: Exception) { return@addWebMessageListener }
            val id = request.optString("id")
            if (id.isBlank() || id.length > 128) return@addWebMessageListener
            val respond: NativeReply = { result, error ->
                activity.runOnUiThread {
                    if (active && session.documentIdentity(webView) == document && ConnectionPolicy.isEntry(webView.url, origin)) {
                        val response = JSONObject().put("id", id)
                        if (error != null) response.put("error", JSONObject().put("message", error))
                        else response.put("result", result ?: JSONObject())
                        reply.postMessage(response.toString())
                    }
                }
            }
            try {
                val payload = request.optJSONObject("payload") ?: JSONObject()
                when (request.getString("method")) {
                    "info" -> respond(JSONObject().put("version", BuildConfig.VERSION_NAME).put("platform", "android")
                        .put("protocol", 1).put("ota", session.otaInfo())
                        .put("capabilities", JSONObject().put("connectionReady", true).put("companion", true)
                            .put("notifications", true)), null)
                    "notificationView", "pendingNotification", "acknowledgeNotification" ->
                        respond(activity.notificationBridge.request(request.getString("method"), payload, session), null)
                    "otaCheck" -> session.checkOta(respond)
                    "bundleReady" -> session.bundleReady(payload, respond)
                    "bundleFailed" -> session.bundleFailed(payload, respond)
                    "connectionReady" -> {
                        session.connectionReady(CompanionTarget(origin, payload.getString("instanceId"), payload.getString("deviceId")))
                        respond(JSONObject().put("accepted", true), null)
                    }
                    "companionStatus", "setCompanion", "openCompanionSettings" -> {
                        activity.companionControls.request(request.getString("method"), payload, origin, {
                            active && activity.isSelected(session) && session.documentIdentity(webView) == document &&
                                ConnectionPolicy.isEntry(webView.url, origin)
                        }, respond)
                    }
                    "saveFile" -> activity.transfers.prepare(payload, share = false, respond)
                    "shareFile" -> activity.transfers.prepare(payload, share = true, respond)
                    "cancelFileOperations" -> {
                        activity.cancelFileOperations()
                        respond(JSONObject(), null)
                    }
                    "copyText" -> {
                        val value = payload.getString("text")
                        require(value.length <= 1024 * 1024) { "复制内容过长。" }
                        (activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                            .setPrimaryClip(ClipData.newPlainText("Shiori", value))
                        respond(JSONObject(), null)
                    }
                    "openExternal" -> {
                        activity.openExternal(payload.getString("url"))
                        respond(JSONObject(), null)
                    }
                    "openConnection" -> {
                        respond(JSONObject(), null)
                        Handler(Looper.getMainLooper()).postDelayed({
                            if (active && session.trustedDocument(webView)) activity.showConnection()
                        }, 100)
                    }
                    else -> respond(null, "不支持的原生操作。")
                }
            } catch (error: IllegalArgumentException) {
                respond(null, error.message ?: "请求参数不正确。")
            } catch (_: Exception) {
                respond(null, "原生操作未完成，请重试。")
            }
        }
    }

    fun close() {
        active = false
        WebViewCompat.removeWebMessageListener(webView, "ShioriAndroid")
    }
}

/** Replies are delivered only to the document that initiated the operation. */
typealias NativeReply = (JSONObject?, String?) -> Unit
