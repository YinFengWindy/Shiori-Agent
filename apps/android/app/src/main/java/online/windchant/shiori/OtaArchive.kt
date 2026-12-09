package online.windchant.shiori

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FilterInputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipFile

/** A complete immutable resource source; a miss never falls through to another version. */
interface BundleSource {
    val descriptor: BundleDescriptor
    fun open(path: String): InputStream?
}

/** Direct ZIP serving avoids filesystem extraction and symlink traversal entirely. */
class OtaArchive private constructor(
    private val file: File, private val entries: Set<String>, override val descriptor: BundleDescriptor,
) : BundleSource {
    override fun open(path: String): InputStream? {
        if (path !in entries) return null
        val zip = ZipFile(file)
        try {
            val entry = zip.getEntry(path) ?: throw IllegalStateException("更新资源已损坏。")
            return object : FilterInputStream(zip.getInputStream(entry)) {
                private var count = 0L
                override fun read(): Int = super.read().also { if (it >= 0) add(1) }
                override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
                    `in`.read(buffer, offset, length).also { if (it > 0) add(it) }
                private fun add(amount: Int) { count += amount; check(count <= MAX_ENTRY && count <= entry.size) }
                override fun close() { try { super.close() } finally { zip.close() } }
            }
        } catch (error: Exception) { zip.close(); throw error }
    }

    companion object {
        const val MAX_EXPANDED = 128L * 1024 * 1024
        const val MAX_ENTRY = 64L * 1024 * 1024
        const val MAX_FILES = 512

        /** Hash and fully read every entry before any WebView can see this archive. */
        fun validate(file: File, manifest: OtaManifest, config: OtaConfig): OtaArchive {
            require(file.length() == manifest.bytes) { "更新文件长度不正确。" }
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { stream ->
                val buffer = ByteArray(32768)
                while (true) { val size = stream.read(buffer); if (size < 0) break; digest.update(buffer, 0, size) }
            }
            require(OtaManifest.hex(digest.digest()) == manifest.hash) { "更新文件摘要不正确。" }
            val files = mutableSetOf<String>()
            val directories = mutableSetOf<String>()
            val named = mutableSetOf<String>()
            var expanded = 0L
            var metadata: ByteArray? = null
            ZipFile(file).use { zip ->
                val entries = zip.entries()
                var count = 0
                while (entries.hasMoreElements()) {
                    require(++count <= MAX_FILES) { "更新文件数量过多。" }
                    val entry = entries.nextElement()
                    val name = entry.name.removeSuffix("/").takeIf { entry.isDirectory } ?: entry.name
                    require(validPath(name) && named.add(name)) { "更新资源路径不正确或重复。" }
                    require(entry.method in setOf(ZipEntry.STORED, ZipEntry.DEFLATED))
                    var parent = name.substringBeforeLast('/', "")
                    while (parent.isNotEmpty()) {
                        require(parent !in files) { "更新目录与文件冲突。" }
                        directories.add(parent)
                        parent = parent.substringBeforeLast('/', "")
                    }
                    if (entry.isDirectory) {
                        require(name !in files && entry.size == 0L)
                        directories.add(name)
                        continue
                    }
                    require(name !in directories) { "更新目录与文件冲突。" }
                    files.add(name)
                    require(entry.size in 0..MAX_ENTRY)
                    val crc = CRC32()
                    var actual = 0L
                    val info = if (name == "bundle-info.json") ByteArrayOutputStream() else null
                    zip.getInputStream(entry).use { stream ->
                        val buffer = ByteArray(32768)
                        while (true) {
                            val size = stream.read(buffer)
                            if (size < 0) break
                            actual += size; expanded += size
                            require(actual <= MAX_ENTRY && expanded <= MAX_EXPANDED && actual <= entry.size) { "更新解压预算超限。" }
                            crc.update(buffer, 0, size)
                            if (info != null) { require(actual <= OtaManifest.MAX_ENVELOPE); info.write(buffer, 0, size) }
                        }
                    }
                    require(actual == entry.size && crc.value == entry.crc) { "更新资源校验失败。" }
                    if (name == "index.html") require(actual > 0)
                    if (info != null) metadata = info.toByteArray()
                }
            }
            require("index.html" in files && metadata != null) { "更新缺少客户端入口或元数据。" }
            val revision = readBundleInfo(metadata!!, config)
            require(revision == manifest.sourceRevision) { "更新源码标识不一致。" }
            return OtaArchive(file, files, BundleDescriptor(manifest.hash, revision, manifest.sequence, false))
        }

        fun readBundleInfo(bytes: ByteArray, config: OtaConfig): String {
            require(bytes.size <= OtaManifest.MAX_ENVELOPE)
            val value = OtaJson.parse(OtaManifest.utf8(bytes))
            OtaJson.keys(value, setOf("schema", "runtime", "clientApi", "storageEpoch", "sourceRevision"))
            require(OtaJson.integer(value, "schema") == 1L)
            OtaManifest.checkLane(value, config)
            return OtaJson.string(value, "sourceRevision").also { require(it.matches(OtaManifest.REVISION)) }
        }

        private fun validPath(path: String): Boolean = ConnectionPolicy.assetPath(
            "https://bundle.invalid${ConnectionPolicy.PREFIX}$path", "https://bundle.invalid",
        ) == path
    }
}
