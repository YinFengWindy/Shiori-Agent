package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.URL
import java.nio.file.Files
import java.security.cert.Certificate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

class OtaCheckTaskTest {
    @Test fun `cancelled slow download cannot block a local new session or publish its late result`() {
        val directory = Files.createTempDirectory("ota-cancel").toFile()
        val owner = OtaStore(directory, OtaFixtures.config, OtaFixtures.embedded, OtaFixtures.StateFile())
        val first = owner.beginSession(); owner.confirm(first.id)
        val bytes = OtaFixtures.zip()
        val reading = CountDownLatch(1)
        val disconnected = CountDownLatch(1)
        val completed = CountDownLatch(1)
        val task = OtaCheckTask(OtaFixtures.config, owner.temporaryFile()) { address ->
            val metadata = address.endsWith("latest.json")
            val body = if (metadata) OtaFixtures.envelope(bytes) else bytes
            object : HttpsURLConnection(URL(address)) {
                override fun connect() = Unit
                override fun usingProxy() = false
                override fun disconnect() { if (!metadata) disconnected.countDown() }
                override fun getResponseCode() = 200
                override fun getContentLengthLong() = body.size.toLong()
                override fun getInputStream(): InputStream = if (metadata) ByteArrayInputStream(body) else object : ByteArrayInputStream(body) {
                    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                        reading.countDown()
                        check(disconnected.await(5, TimeUnit.SECONDS))
                        // A delayed body may still return bytes after disconnection. Its job lease
                        // must prevent those bytes from becoming a staged release.
                        return super.read(buffer, offset, length)
                    }
                }
                override fun getCipherSuite() = "test"
                override fun getLocalCertificates(): Array<Certificate>? = null
                override fun getServerCertificates(): Array<Certificate> = emptyArray()
            }
        }
        task.start { completed.countDown() }
        assertTrue(reading.await(5, TimeUnit.SECONDS))
        task.cancel()
        owner.endSession()
        val reopened = owner.beginSession()
        assertTrue(reopened.source.descriptor.embedded)
        assertNotEquals(first.id, reopened.id)
        assertTrue(completed.await(5, TimeUnit.SECONDS))
        assertFalse(task.commit { OtaFixtures.stage(owner) })
        assertNull(owner.stagedDescriptor())
    }
}
