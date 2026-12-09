package online.windchant.shiori

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InterruptedIOException
import org.junit.Assert.*
import org.junit.Test

class AuthorizedCopyTest {
    @Test fun `revocation during a read prevents those bytes reaching the destination`() {
        var authorized = true
        val input = object : ByteArrayInputStream(ByteArray(12) { 7 }) {
            override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                val count = super.read(buffer, offset, length)
                authorized = false
                return count
            }
        }
        val output = ByteArrayOutputStream()
        assertThrows(InterruptedIOException::class.java) { copyWhileAuthorized(input, output) { authorized } }
        assertEquals(0, output.size())
    }

    @Test fun `revocation after the first block stops remaining file content`() {
        var authorized = true
        val input = ByteArrayInputStream(ByteArray(100000) { 7 })
        val output = object : ByteArrayOutputStream() {
            override fun write(buffer: ByteArray, offset: Int, length: Int) {
                super.write(buffer, offset, length)
                authorized = false
            }
        }
        assertThrows(InterruptedIOException::class.java) { copyWhileAuthorized(input, output) { authorized } }
        assertEquals(65536, output.size())
        assertEquals(100000 - 65536, input.available())
    }
}
