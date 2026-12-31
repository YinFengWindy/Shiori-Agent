package online.windchant.shiori

import okhttp3.Protocol
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

class NotificationResourcesTest {
    private val path = "/api/resources/signed-id.digest"
    private fun image(url: String, id: String = "signed-id.digest") = JSONObject()
        .put("id", id).put("version", "1:6").put("kind", "image").put("availability", "available").put("url", url)

    @Test fun `untrusted references are not followed and ordinary images never become CG`() {
        assertNull(NotificationResource.parse(image("https://other.example$path")))
        assertNull(NotificationResource.parse(image("/api/resources/..", "..")))
        assertNull(NotificationResource.parse(image("/api/resources/%2fsecret", "%2fsecret")))
        assertNull(NotificationResource.parse(image("$path?ticket=bad")))
        val item = JSONObject("""{"message_id":"id","seq":0,"role_name":"Joye","kind":"image","preview":"safe"}""")
            .put("avatar", image(path)).put("image", image(path))
        val scope = NotificationScope("joye", "main", "1")
        assertNull(NotificationItem.parse(scope, item).cg)
        assertNotNull(NotificationItem.parse(scope, item.put("kind", "cg")).cg)
        val missing = NotificationItem.parse(scope, item.put("image", image("file:///private")))
        assertNotNull(missing.avatar)
        assertNull(missing.cg)
        assertEquals("safe", missing.preview)
    }

    private fun withServer(block: (MockWebServer, NotificationResources, String, String) -> Unit) {
        val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        val host = HandshakeCertificates.Builder().heldCertificate(cert).build()
        val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        MockWebServer().use { server ->
            server.useHttps(host.sslSocketFactory(), false)
            // MockWebServer's chunk framing is specific to HTTP/1.1, not HTTP/2 DATA frames.
            server.protocols = listOf(Protocol.HTTP_1_1)
            server.start()
            val origin = "https://localhost:${server.port}"
            val client = CompanionLink.http.newBuilder().sslSocketFactory(trust.sslSocketFactory(), trust.trustManager).build()
            val cookie = "__Host-shiori-device=abcdefghijklmnopqrstuvwxyz"
            val resources = NotificationResources(CompanionTarget(origin, "pc", "phone"), cookie, client)
            block(server, resources, origin, cookie)
        }
    }

    @Test fun `a transient CG failure waits for a later sync and never fetches the original`() {
        withServer { server, resources, _, cookie ->
            val item = JSONObject("""{"message_id":"id","seq":0,"role_name":"Joye","kind":"cg","preview":"[CG]"}""")
                .put("image", image(path))
            val ref = checkNotNull(NotificationItem.parse(NotificationScope("joye", "main", "1"), item).cg)
            val slot = NotificationDownload()
            fun sync(now: Long, expectedRequest: Boolean = true): ByteArray? {
                var started = false
                val result = CompletableFuture<Pair<ByteArray?, Boolean>>()
                slot.start(now) {
                    started = true
                    resources.fetch(ref, { true }, { fail("unexpected revocation") }) { bytes, retry ->
                        result.complete(bytes to retry)
                    }
                }
                assertEquals(expectedRequest, started)
                if (!started) return null
                val (bytes, retry) = result.get(5, TimeUnit.SECONDS)
                slot.finish(now, retry)
                return bytes
            }
            server.enqueue(MockResponse().setResponseCode(503))
            assertNull(sync(0))
            server.enqueue(MockResponse().setHeader("Content-Type", "image/jpeg").setBody("small"))
            sync(100, expectedRequest = false)
            assertEquals("small", sync(25000)?.decodeToString())
            repeat(2) {
                val request = server.takeRequest(5, TimeUnit.SECONDS)!!
                assertEquals("/api/notification-thumbnails/signed-id.digest", request.requestUrl?.encodedPath)
                assertEquals("1:6", request.requestUrl?.queryParameter("version"))
                assertEquals(cookie, request.getHeader("Cookie"))
            }
            slot.cancel()
            server.enqueue(MockResponse().setHeader("Content-Type", "image/jpeg").setChunkedBody("a".repeat(256 * 1024 + 1), 8192))
            assertNull(sync(50000))
            sync(75000, expectedRequest = false)
            assertEquals(3, server.requestCount)
        }
    }

    @Test fun `bounded authenticated fetch rejects redirects locked returns and revoked grants`() {
        withServer { server, resources, origin, cookie ->
            val ref = checkNotNull(NotificationResource.parse(image(path)))
            fun fetch(response: MockResponse, unlocked: () -> Boolean = { true }): String? {
                server.enqueue(response)
                val result = CompletableFuture<String?>()
                resources.fetch(ref, unlocked, { result.complete("revoked") }) { bytes, _ -> result.complete(bytes?.decodeToString()) }
                return result.get(5, TimeUnit.SECONDS)
            }
            fun picture(text: String) = MockResponse().setHeader("Content-Type", "image/webp").setChunkedBody(text, 2)
            assertEquals("pixels", fetch(picture("pixels")))
            val request = server.takeRequest()
            assertEquals(path, request.path)
            assertEquals(origin, request.getHeader("Origin"))
            assertEquals(cookie, request.getHeader("Cookie"))
            var checks = 0
            assertNull(fetch(picture("pixels")) { ++checks == 1 })
            assertNull(fetch(MockResponse().setHeader("Content-Type", "image/png").setHeader("Content-Length", 5 * 1024 * 1024)))
            assertEquals("revoked", fetch(MockResponse().setResponseCode(401)))
            assertNull(fetch(MockResponse().setResponseCode(302).setHeader("Location", "$origin/wrong")))
            assertEquals(5, server.requestCount)
        }
    }
}
