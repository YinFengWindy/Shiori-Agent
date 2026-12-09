package online.windchant.shiori

import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID

/** Public version identity exposed to the shared Android client. */
data class BundleDescriptor(val id: String, val sourceRevision: String, val sequence: Long, val embedded: Boolean) {
    fun json(): JSONObject = JSONObject().put("id", id).put("sourceRevision", sourceRevision).put("sequence", sequence).put("embedded", embedded)
    companion object {
        fun read(value: JSONObject): BundleDescriptor {
            OtaJson.keys(value, setOf("id", "sourceRevision", "sequence", "embedded"))
            val id = OtaJson.string(value, "id")
            val revision = OtaJson.string(value, "sourceRevision")
            val sequence = OtaJson.integer(value, "sequence")
            val embedded = value.get("embedded") as? Boolean ?: throw IllegalArgumentException("更新状态不正确。")
            require(revision.matches(OtaManifest.REVISION))
            require(if (embedded) id == "embedded" && sequence == 0L else id.matches(OtaManifest.HASH) && sequence > 0)
            return BundleDescriptor(id, revision, sequence, embedded)
        }
    }
}

/** Atomic persistence is injected so recovery tests exercise the real state transitions. */
interface OtaStateFile {
    fun read(): ByteArray?
    fun write(bytes: ByteArray)
}

/** One selected source remains pinned until explicit exit, process death or guarded boot failure. */
class BundleSession(val source: BundleSource, val trial: Boolean, val id: String = UUID.randomUUID().toString()) {
    @Volatile var confirmed: Boolean = false
        internal set
    var bootRemainingMillis: Long = 30000
}

/** Synchronous disk owner. The runtime calls it exclusively on its serial IO executor. */
class OtaStore(
    private val directory: File, private val config: OtaConfig, private val embedded: BundleSource,
    private val stateFile: OtaStateFile,
) {
    private var current = embedded.descriptor
    private var previous: BundleDescriptor? = null
    private var staged: BundleDescriptor? = null
    private var trial: BundleDescriptor? = null
    private var highestSequence = 0L
    private var highestDigest = ""
    private val quarantined = mutableSetOf<String>()
    private val attempted = mutableSetOf<String>()
    private var session: BundleSession? = null
    private var pruned = false
    var enabled = true
        private set
    var recoveryError: String? = null
        private set

    init {
        directory.mkdirs()
        try {
            stateFile.read()?.let { bytes ->
                require(bytes.size <= 256 * 1024)
                val value = OtaJson.parse(OtaManifest.utf8(bytes))
                require(OtaJson.integer(value, "schema") == 1L)
                if (OtaJson.string(value, "lane") != config.lane) {
                    recoveryError = "APK 更新后已恢复内置客户端。"
                    return@let
                }
                current = BundleDescriptor.read(value.getJSONObject("current"))
                previous = value.optJSONObject("previous")?.let(BundleDescriptor::read)
                staged = value.optJSONObject("staged")?.let(BundleDescriptor::read)
                trial = value.optJSONObject("trial")?.let(BundleDescriptor::read)
                highestSequence = OtaJson.integer(value, "highestSequence")
                highestDigest = OtaJson.string(value, "highestDigest")
                require(if (highestSequence == 0L) highestDigest.isEmpty() else highestDigest.matches(OtaManifest.HASH))
                val rejected = value.getJSONObject("quarantined")
                rejected.keys().forEach { require(it.matches(OtaManifest.HASH)); quarantined.add(it) }
                if (OtaJson.integer(value, "apkVersionCode") != config.apkVersionCode.toLong()) {
                    current = embedded.descriptor; previous = null; staged = null; trial = null
                    recoveryError = "APK 更新后已使用新的内置客户端。"
                }
            }
        } catch (_: Exception) {
            enabled = false
            current = embedded.descriptor; previous = null; staged = null; trial = null
            recoveryError = "更新状态已损坏，已使用内置客户端；请重新安装 APK 修复更新状态。"
        }
    }

    fun stagedDescriptor(): BundleDescriptor? = staged

    /** A stale trial is never retried automatically, including after OS process death. */
    fun beginSession(): BundleSession {
        session?.let { return it }
        attempted.clear()
        if (!enabled) return selectEmbedded()
        if (trial != null) {
            quarantine(trial!!)
            if (staged?.id == trial?.id) staged = null
            trial = null
            recoveryError = "上次更新未能完成启动，已回退客户端。"
            persist()
        }
        // Only a newly created process owner can know no older WebView streams exist.
        if (!pruned) { prune(); pruned = true }
        if (staged?.let { it.sequence <= config.apkBuildSequence } == true) {
            staged = null
            recoveryError = "该更新早于安装包，已使用内置客户端。"
            persist()
        }
        val candidate = staged
        if (candidate != null) {
            try {
                val source = load(candidate)
                if (candidate.id == current.id) {
                    current = candidate; staged = null; persist()
                    return select(source, false)
                }
                trial = candidate
                persist() // Durable before the first candidate document can load.
                return select(source, true)
            } catch (_: Exception) {
                quarantine(candidate); staged = null; trial = null
                recoveryError = "待应用的更新已损坏，已保留可用客户端。"
                persist()
            }
        }
        return selectHealthy()
    }

    fun endSession() { session = null }

    /** Advancing the replay watermark never changes current or staged content. */
    fun acceptOffer(manifest: OtaManifest) {
        check(enabled) { "更新状态不可用，请重新安装 APK。" }
        require(manifest.sequence > config.apkBuildSequence) { "该更新早于安装包，已保留当前客户端。" }
        require(manifest.hash !in quarantined) { "此更新曾启动失败，已拒绝重复应用。" }
        require(manifest.sequence > highestSequence ||
            (manifest.sequence == highestSequence && manifest.payloadDigest == highestDigest)) { "拒绝过期或冲突的更新记录。" }
        if (manifest.sequence > highestSequence) {
            highestSequence = manifest.sequence; highestDigest = manifest.payloadDigest; persist()
        }
    }

    fun temporaryFile(): File = File(directory, "staging").also { it.mkdirs() }
        .resolve("${UUID.randomUUID()}.part")

    /** Prepare immutable files before claiming the final, cancellable pointer transaction. */
    fun stage(temp: File, manifest: OtaManifest, commit: (() -> Unit) -> Boolean = { action -> action(); true }): Boolean {
        acceptOffer(manifest)
        check(trial == null) { "正在验证已下载的更新，请稍后重试。" }
        OtaArchive.validate(temp, manifest, config)
        val archive = archiveFile(manifest.hash)
        archive.parentFile!!.mkdirs()
        if (archive.exists()) {
            OtaArchive.validate(archive, manifest, config)
            check(temp.delete())
        } else Files.move(temp.toPath(), archive.toPath(), StandardCopyOption.ATOMIC_MOVE)
        val envelope = envelopeFile(manifest.sequence)
        envelope.parentFile!!.mkdirs()
        if (envelope.exists()) require(envelope.readBytes().contentEquals(manifest.envelope))
        else durableWrite(envelope, manifest.envelope)
        return commit {
            val oldStaged = staged
            staged = BundleDescriptor(manifest.hash, manifest.sourceRevision, manifest.sequence, false)
            try { persist() } catch (error: Exception) { staged = oldStaged; throw error }
        }
    }

    fun confirm(sessionId: String): Boolean {
        val selected = session?.takeIf { it.id == sessionId } ?: return false
        if (selected.confirmed) return true
        if (enabled) {
            val oldCurrent = current; val oldPrevious = previous; val oldStaged = staged; val oldTrial = trial
            if (current.id != selected.source.descriptor.id) previous = current
            current = selected.source.descriptor
            if (staged?.id == current.id) staged = null
            trial = null
            try { persist() } catch (error: Exception) {
                current = oldCurrent; previous = oldPrevious; staged = oldStaged; trial = oldTrial
                throw error
            }
        }
        selected.confirmed = true
        return true
    }

    /** Before interaction, recover immediately; after confirmation only change the next boot. */
    fun fail(sessionId: String): BundleSession? {
        val selected = session?.takeIf { it.id == sessionId } ?: return null
        val failed = selected.source.descriptor
        quarantine(failed)
        if (staged?.id == failed.id) staged = null
        trial = null
        if (current.id == failed.id) current = previous?.takeIf { it.id !in quarantined } ?: embedded.descriptor
        previous = previous?.takeIf { it.id !in quarantined }
        recoveryError = "客户端更新启动失败，已安排恢复可用版本。"
        if (enabled) persist()
        if (selected.confirmed) return null
        session = null
        return selectHealthy()
    }

    private fun selectHealthy(): BundleSession {
        for (descriptor in listOfNotNull(current, previous, embedded.descriptor).distinctBy { it.id }) {
            if (descriptor.id in attempted || descriptor.id in quarantined) continue
            if (!descriptor.embedded && descriptor.sequence <= config.apkBuildSequence) {
                recoveryError = "该更新早于安装包，已使用内置客户端。"
                continue
            }
            try {
                val source = load(descriptor)
                current = descriptor
                if (enabled) persist()
                return select(source, false)
            } catch (_: Exception) {
                quarantine(descriptor)
                recoveryError = "客户端资源已损坏，正在恢复可用版本。"
            }
        }
        throw IllegalStateException("内置客户端也无法启动，请安装完整 APK。")
    }

    private fun select(source: BundleSource, trial: Boolean): BundleSession {
        attempted.add(source.descriptor.id)
        return BundleSession(source, trial).also { session = it }
    }
    private fun selectEmbedded(): BundleSession = select(embedded, false)
    private fun quarantine(descriptor: BundleDescriptor) { if (!descriptor.embedded) quarantined.add(descriptor.id) }

    private fun load(descriptor: BundleDescriptor): BundleSource {
        require(descriptor.id !in quarantined)
        if (descriptor.embedded) return embedded
        require(descriptor.sequence > config.apkBuildSequence) { "该更新早于安装包。" }
        val record = envelopeFile(descriptor.sequence)
        require(record.length() in 1..OtaManifest.MAX_ENVELOPE.toLong())
        val manifest = OtaManifest.verify(record.readBytes(), config)
        require(manifest.hash == descriptor.id && manifest.sourceRevision == descriptor.sourceRevision && manifest.sequence == descriptor.sequence)
        return OtaArchive.validate(archiveFile(descriptor.id), manifest, config)
    }

    private fun persist() {
        val rejected = JSONObject()
        quarantined.forEach { rejected.put(it, true) }
        val value = JSONObject().put("schema", 1).put("lane", config.lane).put("apkVersionCode", config.apkVersionCode)
            .put("current", current.json()).put("previous", previous?.json() ?: JSONObject.NULL)
            .put("staged", staged?.json() ?: JSONObject.NULL).put("trial", trial?.json() ?: JSONObject.NULL)
            .put("highestSequence", highestSequence).put("highestDigest", highestDigest).put("quarantined", rejected)
        stateFile.write(value.toString().toByteArray(Charsets.UTF_8))
    }

    private fun prune() {
        val keep = listOfNotNull(current, previous, staged, trial).filterNot { it.embedded }
        File(directory, "staging").listFiles()?.filter { it.name.matches(Regex("[0-9a-f-]+\\.part")) }?.forEach { it.delete() }
        File(directory, "bundles").listFiles()?.filter { it.name.matches(Regex("[0-9a-f]{64}\\.zip")) && it.nameWithoutExtension !in keep.map { item -> item.id } }?.forEach { it.delete() }
        File(directory, "releases").listFiles()?.filter { it.name.matches(Regex("[0-9]+\\.json")) && it.nameWithoutExtension.toLongOrNull() !in keep.map { item -> item.sequence } }?.forEach { it.delete() }
    }

    private fun archiveFile(hash: String): File { require(hash.matches(OtaManifest.HASH)); return File(directory, "bundles/$hash.zip") }
    private fun envelopeFile(sequence: Long): File { require(sequence > 0); return File(directory, "releases/$sequence.json") }
    private fun durableWrite(file: File, bytes: ByteArray) {
        val temp = temporaryFile()
        try {
            FileOutputStream(temp).use { it.write(bytes); it.fd.sync() }
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
        } finally { temp.delete() }
    }
}
