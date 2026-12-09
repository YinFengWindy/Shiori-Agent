package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class OtaBootTicketTest {
    @Test fun `document teardown does not wait for a claimed startup confirmation to persist`() {
        closeDuringStateWrite(confirm = true)
    }

    @Test fun `document teardown does not wait for a claimed failure recovery to persist`() {
        closeDuringStateWrite(confirm = false)
    }

    private fun closeDuringStateWrite(confirm: Boolean) {
        val directory = Files.createTempDirectory("ota-boot-disk").toFile()
        val persistence = OtaFixtures.BlockingStateFile()
        val owner = OtaStore(directory, OtaFixtures.config, OtaFixtures.embedded, persistence)
        OtaFixtures.stage(owner)
        val session = owner.beginSession()
        val ticket = OtaBootTicket(session.id)
        persistence.blockNext = true
        val local = Executors.newSingleThreadExecutor()
        val ui = Executors.newSingleThreadExecutor()
        try {
            val committed = local.submit<Boolean> {
                if (confirm) ticket.ready(ticket.token) { owner.confirm(session.id) }
                else ticket.fail(ticket.token) { owner.fail(session.id) }
            }
            assertTrue(persistence.writing.await(5, TimeUnit.SECONDS))
            ui.submit { ticket.close() }.get(1, TimeUnit.SECONDS)
            assertFalse("teardown must return while the write is still blocked", committed.isDone)
            persistence.release.countDown()
            assertTrue(committed.get(5, TimeUnit.SECONDS))
            assertFalse(ticket.ready(ticket.token) { owner.confirm(session.id) })
            assertFalse(ticket.fail(ticket.token) { owner.fail(session.id) })
            val next = OtaStore(directory, OtaFixtures.config, OtaFixtures.embedded, persistence).beginSession()
            assertEquals(!confirm, next.source.descriptor.embedded)
        } finally {
            persistence.release.countDown()
            local.shutdownNow(); ui.shutdownNow()
        }
    }

    @Test fun `closed document or old token cannot confirm a later documents candidate`() {
        val persistence = OtaFixtures.StateFile()
        val directory = Files.createTempDirectory("ota-ticket").toFile()
        val owner = OtaStore(directory, OtaFixtures.config, OtaFixtures.embedded, persistence)
        OtaFixtures.stage(owner)
        val session = owner.beginSession()
        val old = OtaBootTicket(session.id)
        old.close()
        val current = OtaBootTicket(session.id)
        assertFalse(old.ready(old.token) { owner.confirm(session.id) })
        assertFalse(current.ready(old.token) { owner.confirm(session.id) })
        assertFalse(session.confirmed)
        assertTrue(current.ready(current.token) { owner.confirm(session.id) })
        assertTrue(session.confirmed)
        assertTrue(current.ready(current.token) { owner.confirm(session.id) })
    }

    @Test fun `fatal signal wins over a late ready acknowledgement`() {
        val ticket = OtaBootTicket("session")
        assertTrue(ticket.fail(ticket.token) {})
        assertFalse(ticket.ready(ticket.token) { true })
        assertFalse(ticket.fail(ticket.token) {})
    }
}
