package online.windchant.shiori

import okhttp3.OkHttpClient
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import online.windchant.shiori.CompanionHandshake.Result

/** Exercise the real HTTPS → WSS boundary without an external tunnel or a WebView. */
class CompanionLinkTest {
    private val server = MockWebServer()
    private val dispatch = LinkedBlockingQueue<() -> Unit>()
    private val results = mutableListOf<Result>()
    private lateinit var link: CompanionLink
    private lateinit var origin: String
    private val cookie = "__Host-shiori-device=abcdefghijklmnopqrstuvwxyz"
    private val session = """{"protocol":1,"instance_id":"pc","device":{"id":"phone"}}"""
    private lateinit var client: OkHttpClient

    @Before fun setup() {
        val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        val host = HandshakeCertificates.Builder().heldCertificate(cert).build()
        val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        server.useHttps(host.sslSocketFactory(), false)
        server.start()
        origin = "https://localhost:${server.port}"
        client = CompanionLink.http.newBuilder().sslSocketFactory(trust.sslSocketFactory(), trust.trustManager).build()
        link = CompanionLink(CompanionTarget(origin, "pc", "phone"), cookie, { dispatch.add(it) }, { results.add(it) }, client)
    }

    @After fun close() {
        link.cancel()
        server.shutdown()
    }

    private fun next() = checkNotNull(dispatch.poll(6, TimeUnit.SECONDS)) { "No transport callback" }.invoke()

    @Test fun `only the matching ready starts the heartbeat and cancellation silences a queued reply`() {
        server.enqueue(MockResponse().setBody(session))
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                webSocket.send("""{"type":"ready","protocol":1,"instance_id":"pc","device_id":"phone"}""")
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text == """{"type":"ping"}""") webSocket.send("""{"type":"pong"}""")
            }
        }))
        link.connect()
        next()
        assertTrue(results.isEmpty())
        assertFalse(link.ping())
        next()
        assertEquals(listOf(Result.CONNECTED), results)
        for (path in listOf("/api/session", "/api/notifications/ws")) {
            val request = checkNotNull(server.takeRequest(2, TimeUnit.SECONDS))
            assertEquals(path, request.path)
            assertEquals(origin, request.getHeader("Origin"))
            assertEquals(cookie, request.getHeader("Cookie"))
        }
        assertTrue(link.ping())
        assertFalse(link.ping())
        next()
        assertEquals(listOf(Result.CONNECTED, Result.CONNECTED), results)
        assertTrue(link.ping())
        val pending = checkNotNull(dispatch.poll(4, TimeUnit.SECONDS))
        link.cancel()
        pending()
        assertEquals(2, results.size)
        assertFalse(link.ping())
    }

    @Test fun `wrong pairing stops before the notification socket opens`() {
        server.enqueue(MockResponse().setBody(session.replace("phone", "other")))
        link.connect()
        next()
        assertEquals(listOf(Result.WRONG_DEVICE), results)
        assertEquals(1, server.requestCount)
    }

    @Test fun `redirect does not forward the device grant even to another path on the same host`() {
        server.enqueue(MockResponse().setResponseCode(302).setHeader("Location", "$origin/redirected"))
        server.enqueue(MockResponse().setBody(session))
        link.connect()
        next()
        assertEquals(listOf(Result.RETRY), results)
        assertEquals(1, server.requestCount)
    }
}
