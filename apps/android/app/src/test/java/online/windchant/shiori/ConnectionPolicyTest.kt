package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test

class ConnectionPolicyTest {
    private val origin = "https://shiori.example.com"
    private val ticket = "test-pairing-ticket-1234567890"

    @Test fun `production pairing links retain ticket only in initial navigation`() {
        val target = ConnectionPolicy.parse("$origin/pair#$ticket")
        assertEquals(origin, target.origin)
        assertFalse(target.origin.contains(ticket))
        assertEquals("$origin${ConnectionPolicy.ENTRY}#ticket=$ticket", target.entryUrl())
        assertEquals(target, ConnectionPolicy.parse("shiori://connect?url=https%3A%2F%2Fshiori.example.com%2Fpair%23$ticket"))
        assertEquals(target, ConnectionPolicy.parse("$origin/#ticket=$ticket"))
    }

    @Test fun `canonical instance names preserve port isolation`() {
        val first = ConnectionPolicy.parse("https://SHIORI.example.com:443/")
        val alternate = ConnectionPolicy.parse("https://shiori.example.com:8443/")
        assertEquals(origin, first.origin)
        assertNotEquals(ConnectionPolicy.profileName(first.origin), ConnectionPolicy.profileName(alternate.origin))
        assertEquals(ConnectionPolicy.profileName(origin), ConnectionPolicy.profileName(first.origin))
    }

    @Test fun `unsafe instance and credential-bearing URLs are rejected`() {
        listOf("http://shiori.example.com", "https://name:secret@shiori.example.com", "file:///tmp/page", "https://shiori.example.com/admin",
            "$origin/?ticket=$ticket", "$origin/pair#bad", "shiori://connect?url=https%3A%2F%2Fshiori.example.com&url=https%3A%2F%2Fevil.example").forEach {
            assertThrows(IllegalArgumentException::class.java) { ConnectionPolicy.parse(it) }
        }
    }

    @Test fun `only bundled main frame receives native capability`() {
        val entry = origin + ConnectionPolicy.ENTRY
        assertTrue(ConnectionPolicy.allowsMessage(origin, true, "$entry?view=chat", origin))
        assertFalse(ConnectionPolicy.allowsMessage(origin, false, entry, origin))
        assertFalse(ConnectionPolicy.allowsMessage("https://evil.example", true, entry, origin))
        assertFalse(ConnectionPolicy.allowsMessage(origin, true, "$origin/admin", origin))
        assertFalse(ConnectionPolicy.allowsMessage("$origin:8443", true, entry, origin))
    }

    @Test fun `asset traversal and lookalike origins cannot reach APK files`() {
        assertEquals("assets/client-123.js", ConnectionPolicy.assetPath("$origin${ConnectionPolicy.PREFIX}assets/client-123.js?v=1", origin))
        listOf("${ConnectionPolicy.PREFIX}../private.txt", "${ConnectionPolicy.PREFIX}%2e%2e/private.txt", "${ConnectionPolicy.PREFIX}assets%2ffile.js",
            "${ConnectionPolicy.PREFIX}assets\\file.js", "/api/session").forEach {
            assertNull(ConnectionPolicy.assetPath(origin + it, origin))
        }
        assertNull(ConnectionPolicy.assetPath("https://shiori.example.com.evil.test${ConnectionPolicy.ENTRY}", origin))
        assertTrue(ConnectionPolicy.isBundledNamespace("$origin${ConnectionPolicy.PREFIX}%2e%2e/file", origin))
    }

    @Test fun `external intents have a narrow protocol allowlist`() {
        assertTrue(ConnectionPolicy.externalUrl("https://example.com/path"))
        assertTrue(ConnectionPolicy.externalUrl("mailto:hello@example.com"))
        listOf("javascript:alert(1)", "intent://anything", "content://private/file", "file:///sdcard/file", "https://user:pass@example.com").forEach {
            assertFalse(ConnectionPolicy.externalUrl(it))
        }
    }
}
