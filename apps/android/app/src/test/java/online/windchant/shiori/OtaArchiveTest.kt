package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files
import java.nio.ByteBuffer
import java.nio.ByteOrder

class OtaArchiveTest {
    private fun validate(bytes: ByteArray): OtaArchive {
        val path = Files.createTempFile("ota-archive", ".zip").toFile().apply { deleteOnExit(); writeBytes(bytes) }
        return OtaArchive.validate(path, OtaFixtures.manifest(bytes), OtaFixtures.config)
    }

    @Test fun `signed archives cannot introduce traversal or file-directory aliases`() {
        for (path in listOf("../outside.txt", "/absolute", "assets\\code.js", "assets/%2e%2e/code.js")) {
            assertThrows(IllegalArgumentException::class.java) { validate(OtaFixtures.zip(extra = listOf(path to byteArrayOf(1)))) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            validate(OtaFixtures.zip(extra = listOf("assets" to byteArrayOf(1), "assets/file.js" to byteArrayOf(2))))
        }
    }

    @Test fun `duplicate ZIP entry names are rejected before resource serving`() {
        val zip = OtaFixtures.zip(extra = listOf("first.js" to byteArrayOf(1), "other.js" to byteArrayOf(2)))
        val altered = zip.toString(Charsets.ISO_8859_1).replace("other.js", "first.js").toByteArray(Charsets.ISO_8859_1)
        assertThrows(IllegalArgumentException::class.java) { validate(altered) }
    }

    @Test fun `valid envelope does not excuse corrupted CRC or truncated archive`() {
        val bytes = OtaFixtures.zip("original-data")
        val changed = bytes.toString(Charsets.ISO_8859_1).replace("original-data", "tampered-data").toByteArray(Charsets.ISO_8859_1)
        assertThrows(IllegalArgumentException::class.java) { validate(changed) }
        assertThrows(Exception::class.java) { validate(bytes.copyOf(bytes.size - 22)) }
    }

    @Test fun `a resource missing in the complete selected bundle never falls through`() {
        val archive = validate(OtaFixtures.zip("selected version"))
        assertEquals("selected version", archive.open("index.html")!!.bufferedReader().use { it.readText() })
        assertNull(archive.open("missing.js"))
        assertNull(archive.open("../index.html"))
    }

    @Test fun `signed archive with an oversized expanded entry is rejected before allocating it`() {
        val bytes = OtaFixtures.zip()
        val marker = byteArrayOf(0x50, 0x4b, 0x01, 0x02)
        val central = (0..bytes.size - 4).first { offset -> marker.indices.all { bytes[offset + it] == marker[it] } }
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).putInt(central + 24, (OtaArchive.MAX_ENTRY + 1).toInt())
        assertThrows(IllegalArgumentException::class.java) { validate(bytes) }
    }
}
