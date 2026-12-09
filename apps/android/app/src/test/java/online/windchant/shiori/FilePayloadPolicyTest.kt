package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test

class FilePayloadPolicyTest {
    @Test fun `valid binary encodings preserve byte length`() {
        assertEquals(0L, FilePayloadPolicy.decodedLength(""))
        assertEquals(1L, FilePayloadPolicy.decodedLength("AA=="))
        assertEquals(2L, FilePayloadPolicy.decodedLength("AAE="))
        assertEquals(3L, FilePayloadPolicy.decodedLength("AAEC"))
    }

    @Test fun `malformed input is rejected before opening a device file`() {
        listOf("=AAA", "A===", "AA A", "AAA", "AA\nA", "AA-_").forEach {
            assertThrows(IllegalArgumentException::class.java) { FilePayloadPolicy.decodedLength(it) }
        }
        listOf("../file", "a/b", "a\\b", ".", "..", "name\nvalue").forEach {
            assertThrows(IllegalArgumentException::class.java) { FilePayloadPolicy.filename(it) }
        }
        assertEquals("角色卡.png", FilePayloadPolicy.filename("角色卡.png"))
        assertThrows(IllegalArgumentException::class.java) { FilePayloadPolicy.mime("text/plain\nX-Header: x") }
    }
}
