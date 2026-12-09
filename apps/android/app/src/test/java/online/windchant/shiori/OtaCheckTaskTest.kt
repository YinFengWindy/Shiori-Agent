package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.URL
import java.nio.file.Files
import java.security.cert.Certificate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

class OtaCheckTaskTest {
    @Test fun `exit cancels a preparing release without waiting for local IO or staging it`() {
        cancelDuringStateWrite(pointerClaimed = false)
    }

    @Test fun `exit does not wait for the durable write of an already claimed pointer`() {
        cancelDuringStateWrite(pointerClaimed = true)
    }

    private fun cancelDuringStateWrite(pointerClaimed: Boolean) {
        val directory = Files.createTempDirectory("ota-cancel-disk").toFile()
        val persistence = OtaFixtures.BlockingStateFile()
        val owner = OtaStore(directory, OtaFixtures.config, OtaFixtures.embedded, persistence)
        val live = owner.beginSession(); owner.confirm(live.id)
        val bytes = OtaFixtures.zip()
        val manifest = OtaFixtures.manifest(bytes)
        // With an accepted offer, the next write is the final staged pointer. Otherwise
        // the blocked write is still preparation and cancellation must defeat the claim.
        if (pointerClaimed) owner.acceptOffer(manifest)
        val task = OtaCheckTask(OtaFixtures.config, owner.temporaryFile().apply { writeBytes(bytes) })
        persistence.blockNext = true
        val local = Executors.newSingleThreadExecutor()
        val ui = Executors.newSingleThreadExecutor()
        try {
            val staged = local.submit<Boolean> { owner.stage(task.temporary, manifest, task::commit) }
            assertTrue(persistence.writing.await(5, TimeUnit.SECONDS))
            ui.submit { task.cancel() }.get(1, TimeUnit.SECONDS)
            assertFalse("exit must return while the write is still blocked", staged.isDone)
            persistence.release.countDown()
            assertEquals(pointerClaimed, staged.get(5, TimeUnit.SECONDS))
            if (pointerClaimed) assertEquals(manifest.hash, owner.stagedDescriptor()!!.id)
            else {
                assertNull(owner.stagedDescriptor())
                assertTrue(OtaStore(directory, OtaFixtures.config, OtaFixtures.embedded, persistence).beginSession().source.descriptor.embedded)
            }
        } finally {
            persistence.release.countDown()
            local.shutdownNow(); ui.shutdownNow()
        }
    }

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
