package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files

class OtaBootTicketTest {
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
