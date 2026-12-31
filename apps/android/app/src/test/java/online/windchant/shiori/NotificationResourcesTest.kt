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

    @Test fun `bounded authenticated fetch rejects redirects locked returns and revoked grants`() {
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
            val ref = checkNotNull(NotificationResource.parse(image(path)))
            fun fetch(response: MockResponse, unlocked: () -> Boolean = { true }): String? {
                server.enqueue(response)
                val result = CompletableFuture<String?>()
                resources.fetch(ref, 6L, unlocked, { result.complete("revoked") }) { result.complete(it?.decodeToString()) }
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
            assertNull(fetch(picture("too large")))
            assertEquals("revoked", fetch(MockResponse().setResponseCode(401)))
            assertNull(fetch(MockResponse().setResponseCode(302).setHeader("Location", "$origin/wrong")))
            assertEquals(5, server.requestCount)
        }
    }
}
