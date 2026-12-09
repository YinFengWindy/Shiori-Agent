package online.windchant.shiori

import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

internal object OtaFixtures {
    private val key by lazy { KeyPairGenerator.getInstance("RSA").apply { initialize(3072) }.generateKeyPair() }
    val config by lazy { OtaConfig("https://updates.example.test", "test-only", Base64.getEncoder().encodeToString(key.public.encoded), "preview", 1, 7, 1, 2) }
    val revision = "a".repeat(40)
    val embedded = object : BundleSource {
        override val descriptor = BundleDescriptor("embedded", "b".repeat(40), 0, true)
        override fun open(path: String) = if (path == "index.html") ByteArrayInputStream("embedded".toByteArray()) else null
    }

    fun zip(content: String = "working client", extra: List<Pair<String, ByteArray>> = emptyList()): ByteArray {
        val info = JSONObject().put("schema", 1).put("runtime", 1).put("clientApi", 7).put("storageEpoch", 1).put("sourceRevision", revision)
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            for ((name, bytes) in listOf("index.html" to content.toByteArray(), "bundle-info.json" to info.toString().toByteArray()) + extra) {
                zip.putNextEntry(ZipEntry(name).apply { method = ZipEntry.STORED; size = bytes.size.toLong(); crc = CRC32().apply { update(bytes) }.value })
                zip.write(bytes); zip.closeEntry()
            }
        }
        return out.toByteArray()
    }

    fun manifest(bytes: ByteArray, sequence: Long = 100, api: Int = 7): OtaManifest = OtaManifest.verify(envelope(bytes, sequence, api), config)

    fun envelope(bytes: ByteArray, sequence: Long = 100, api: Int = 7): ByteArray {
        val payload = JSONObject().put("schema", 1).put("appId", "online.windchant.shiori").put("channel", "preview")
            .put("runtime", 1).put("clientApi", api).put("storageEpoch", 1).put("minApkVersionCode", 2)
            .put("sequence", sequence).put("sourceRevision", revision).put("issuedAt", "2026-12-09T10:00:00Z")
            .put("archive", JSONObject().put("sha256", OtaManifest.sha256(bytes)).put("bytes", bytes.size))
            .toString().toByteArray()
        val signer = Signature.getInstance("SHA256withRSA")
        signer.initSign(key.private); signer.update("shiori.android.ota.v1\n${config.keyId}\n".toByteArray()); signer.update(payload)
        val encoding = Base64.getUrlEncoder().withoutPadding()
        return JSONObject().put("schema", 1).put("keyId", config.keyId).put("payload", encoding.encodeToString(payload))
            .put("signature", encoding.encodeToString(signer.sign())).toString().toByteArray()
    }

    fun stage(store: OtaStore, bytes: ByteArray = zip(), sequence: Long = 100): OtaManifest {
        val manifest = manifest(bytes, sequence)
        val temp = store.temporaryFile().apply { writeBytes(bytes) }
        store.stage(temp, manifest)
        return manifest
    }

    class StateFile : OtaStateFile {
        var bytes: ByteArray? = null
        var failWrites = false
        override fun read(): ByteArray? = bytes?.copyOf()
        override fun write(bytes: ByteArray) { check(!failWrites) { "disk full" }; this.bytes = bytes.copyOf() }
    }

    /** Hold one real state write so lifecycle tests can exercise cancellation during disk IO. */
    class BlockingStateFile : OtaStateFile {
        private val storage = StateFile()
        @Volatile var blockNext = false
        val writing = CountDownLatch(1)
        val release = CountDownLatch(1)
        override fun read(): ByteArray? = storage.read()
        override fun write(bytes: ByteArray) {
            if (blockNext) {
                blockNext = false
                writing.countDown()
                check(release.await(5, TimeUnit.SECONDS)) { "test did not release state write" }
            }
            storage.write(bytes)
        }
    }

    fun resource(name: String): ByteArray = javaClass.getResourceAsStream("/ota-interop/$name")!!.use { it.readBytes() }
    fun resourceConfig(): OtaConfig {
        val value = JSONObject(resource("config.json").toString(Charsets.UTF_8))
        return OtaConfig(value.getString("baseUrl"), value.getString("keyId"), value.getString("publicKey"), "preview", 1, 7, 1, 2)
    }
}
