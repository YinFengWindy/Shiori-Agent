package online.windchant.shiori

import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import online.windchant.shiori.CompanionHandshake.Result

/** One cancellable, native-only session check followed by a notification-only WSS connection. */
internal class CompanionLink(
    private val target: CompanionTarget,
    cookie: String,
    private val dispatch: (() -> Unit) -> Unit,
    private val report: (Result) -> Unit,
    private val client: OkHttpClient = http,
    private val changed: () -> Unit = {},
    private val response: (JSONObject) -> Unit = {},
) : WebSocketListener() {
    private val handshake = CompanionHandshake(target)
    private val request = Request.Builder().url(target.origin + "/api/session")
        .header("Origin", target.origin).header("Cookie", cookie).build()
    private val session = client.newCall(request)
    private var socket: WebSocket? = null
    private var cancelled = false
    private var serial = 0L
    private var outstanding: NotificationRequest? = null

    /** Dispatch and cancellation are serialized by the service, including late HTTP callbacks. */
    fun connect() {
        session.timeout().timeout(15, TimeUnit.SECONDS)
        session.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = deliver(Result.RETRY)
            override fun onResponse(call: Call, response: Response) {
                val result = try {
                    response.use {
                        when {
                            it.code == 401 -> Result.WRONG_DEVICE
                            !it.isSuccessful -> Result.RETRY
                            else -> {
                                val json = JSONObject(it.peekBody(8192).string())
                                when {
                                    json.opt("protocol") != 1 -> Result.UNSUPPORTED
                                    !target.acceptsSession(json) -> Result.WRONG_DEVICE
                                    else -> null
                                }
                            }
                        }
                    }
                } catch (_: IOException) { Result.RETRY }
                  catch (_: JSONException) { Result.RETRY }
                dispatch {
                    if (!cancelled) {
                        if (result != null) report(result)
                        else socket = client.newWebSocket(request.newBuilder()
                            .url(target.origin + "/api/notifications/ws").build(), this@CompanionLink)
                    }
                }
            }
        })
    }

    private fun deliver(result: Result) = dispatch { if (!cancelled) report(result) }

    /** Match one in-flight page independently of the heartbeat. Hints never complete either request. */
    fun send(request: NotificationRequest): Boolean {
        if (cancelled || !handshake.ready || outstanding != null) return false
        if (socket?.send(request.frame((++serial).toString())) != true) return false
        outstanding = request
        return true
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
        if (text.length > 4 * 1024 * 1024) return deliver(Result.UNSUPPORTED)
        val frame = try { JSONObject(text) } catch (_: JSONException) { return deliver(Result.UNSUPPORTED) }
        dispatch {
            if (cancelled) return@dispatch
            if (!handshake.ready) report(handshake.receive(text))
            else when (frame.opt("type")) {
                "pong" -> report(handshake.receive(text))
                "changed" -> changed()
                "response" -> {
                    val pending = outstanding
                    outstanding = null
                    val body = frame.optJSONObject("payload")
                    when {
                        pending == null || frame.opt("id") != serial.toString() ||
                            frame.opt("method") != pending.method || !frame.has("error") -> report(Result.UNSUPPORTED)
                        // A generation may have changed; a fresh handshake and sync are authoritative.
                        !frame.isNull("error") -> report(Result.RETRY)
                        body == null -> report(Result.UNSUPPORTED)
                        pending is NotificationRequest.Sync && body.opt("instance_id") !is String ->
                            report(Result.UNSUPPORTED)
                        pending is NotificationRequest.Sync && body.opt("instance_id") != target.instance ->
                            report(Result.WRONG_DEVICE)
                        else -> response(body)
                    }
                }
                else -> report(Result.UNSUPPORTED)
            }
        }
    }
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) = deliver(Result.UNSUPPORTED)
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = deliver(Result.RETRY)
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
        deliver(when (response?.code) {
            401 -> Result.WRONG_DEVICE
            404 -> Result.UNSUPPORTED
            else -> Result.RETRY
        })

    fun ping() = !cancelled && handshake.ping() && socket?.send("""{"type":"ping"}""") == true

    fun cancel() {
        cancelled = true
        session.cancel()
        socket?.cancel()
    }

    companion object {
        // Neither a redirect nor a shared cookie jar may carry an owner's token to another origin.
        val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
            .retryOnConnectionFailure(false).build()
    }
}
