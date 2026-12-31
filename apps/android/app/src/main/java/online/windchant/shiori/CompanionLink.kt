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
) : WebSocketListener() {
    private val handshake = CompanionHandshake(target)
    private val request = Request.Builder().url(target.origin + "/api/session")
        .header("Origin", target.origin).header("Cookie", cookie).build()
    private val session = client.newCall(request)
    private var socket: WebSocket? = null
    private var cancelled = false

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

    override fun onMessage(webSocket: WebSocket, text: String) = dispatch {
        if (!cancelled) report(handshake.receive(text))
    }
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) = deliver(Result.UNSUPPORTED)
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = deliver(Result.RETRY)
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
        deliver(if (response?.code == 404) Result.UNSUPPORTED else Result.RETRY)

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
