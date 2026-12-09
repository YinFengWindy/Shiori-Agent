package online.windchant.shiori

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HttpsURLConnection

/** A cancellable download runs independently of the local boot/state executor. */
class OtaCheckTask(
    private val config: OtaConfig, val temporary: File,
    private val connectionFactory: (String) -> HttpsURLConnection = { URL(it).openConnection() as HttpsURLConnection },
) {
    companion object {
        private val network = Executors.newSingleThreadExecutor { task -> Thread(task, "Shiori-OTA-network").apply { isDaemon = true } }
        private val disconnects = Executors.newSingleThreadExecutor { task -> Thread(task, "Shiori-OTA-cancel").apply { isDaemon = true } }
    }
    private enum class State { ACTIVE, CANCELLED, COMMITTING }
    private val lock = Any()
    private val state = AtomicReference(State.ACTIVE)
    private val cancelled: Boolean get() = state.get() == State.CANCELLED
    private var connection: HttpsURLConnection? = null

    fun start(alreadyPresent: (OtaManifest) -> Boolean = { false }, reply: (Result<OtaManifest>) -> Unit) {
        network.execute {
            val result = runCatching {
                val envelope = ByteArrayOutputStream()
                download(config.discoveryUrl, OtaManifest.MAX_ENVELOPE.toLong(), null) { bytes, count -> envelope.write(bytes, 0, count) }
                val manifest = OtaManifest.verify(envelope.toByteArray(), config)
                require(manifest.sequence > config.apkBuildSequence) { "该更新早于安装包，已保留当前客户端。" }
                if (alreadyPresent(manifest)) return@runCatching manifest
                FileOutputStream(temporary).use { output ->
                    download(config.archiveUrl(manifest.hash), OtaManifest.MAX_ARCHIVE, manifest.bytes) { bytes, count -> output.write(bytes, 0, count) }
                    output.fd.sync()
                }
                check(!cancelled) { "更新下载已取消。" }
                manifest
            }
            reply(result)
            if (result.isFailure || cancelled) temporary.delete()
        }
    }

    /** Cancellation never waits for validation, socket shutdown or a claimed durable write. */
    fun cancel() {
        state.compareAndSet(State.ACTIVE, State.CANCELLED)
        val active = synchronized(lock) { connection.also { connection = null } }
        active?.let { disconnects.execute { it.disconnect() } }
    }

    /** Claim only the final pointer transaction; a winning claim may finish after cancellation. */
    fun commit(action: () -> Unit): Boolean {
        if (!state.compareAndSet(State.ACTIVE, State.COMMITTING)) return false
        action()
        return true
    }

    private fun download(url: String, limit: Long, expected: Long?, consume: (ByteArray, Int) -> Unit) {
        val next = connectionFactory(url)
        synchronized(lock) { check(!cancelled) { "更新下载已取消。" }; connection = next }
        next.instanceFollowRedirects = false
        next.connectTimeout = 15000
        next.readTimeout = 15000
        next.useCaches = false
        next.setRequestProperty("Accept-Encoding", "identity")
        next.setRequestProperty("Cookie", "")
        val started = System.nanoTime()
        try {
            require(next.responseCode == 200) { "更新服务器暂时不可用（${next.responseCode}）。" }
            require(next.contentLengthLong < 0 || next.contentLengthLong <= limit)
            if (expected != null && next.contentLengthLong >= 0) require(next.contentLengthLong == expected)
            var received = 0L
            next.inputStream.use { input ->
                val buffer = ByteArray(32768)
                while (true) {
                    check(!cancelled && !Thread.currentThread().isInterrupted) { "更新下载已取消。" }
                    check(System.nanoTime() - started <= 120_000_000_000L) { "更新下载超时。" }
                    val count = input.read(buffer)
                    if (count < 0) break
                    received += count
                    require(received <= limit && (expected == null || received <= expected)) { "更新文件超过允许大小。" }
                    consume(buffer, count)
                }
            }
            require(received > 0 && (expected == null || received == expected)) { "更新下载不完整。" }
        } finally {
            synchronized(lock) { if (connection === next) connection = null }
            next.disconnect()
        }
    }
}
