package online.windchant.shiori

import java.io.InputStream
import java.io.InterruptedIOException
import java.io.OutputStream

/** Recheck ownership after each read, before any bytes can enter a device document. */
internal fun copyWhileAuthorized(input: InputStream, output: OutputStream, authorized: () -> Boolean) {
    fun checkOwnership() { if (!authorized()) throw InterruptedIOException("File operation was cancelled") }
    val buffer = ByteArray(65536)
    while (true) {
        checkOwnership()
        val count = input.read(buffer)
        if (count < 0) break
        checkOwnership()
        output.write(buffer, 0, count)
    }
    checkOwnership()
}
