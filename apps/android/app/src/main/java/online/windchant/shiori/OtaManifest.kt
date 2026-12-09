package online.windchant.shiori

import org.json.JSONObject
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.security.spec.X509EncodedKeySpec
import java.time.Instant
import java.util.Base64

/** APK-pinned update authority and compatibility lane; never supplied by a web page. */
data class OtaConfig(
    val baseUrl: String, val keyId: String, val publicKey: String, val channel: String,
    val runtime: Int, val clientApi: Int, val storageEpoch: Int, val apkVersionCode: Int,
    val apkBuildSequence: Long = 0,
) {
    init {
        require(ConnectionPolicy.httpsOrigin(URI(baseUrl)) == baseUrl)
        require(channel in setOf("preview", "stable"))
    }
    val lane: String get() = "$channel/runtime-$runtime/api-$clientApi/storage-$storageEpoch"
    val discoveryUrl: String get() = "$baseUrl/android/$lane/latest.json"
    fun archiveUrl(hash: String): String {
        require(hash.matches(OtaManifest.HASH))
        return "$baseUrl/android/bundles/$hash.zip"
    }
}

/** Authenticated release identity; sequence and content identity intentionally differ. */
data class OtaManifest(
    val sequence: Long, val sourceRevision: String, val hash: String, val bytes: Long,
    val payloadDigest: String, val envelope: ByteArray,
) {
    companion object {
        const val MAX_ENVELOPE = 64 * 1024
        const val MAX_ARCHIVE = 64L * 1024 * 1024
        val HASH = Regex("[0-9a-f]{64}")
        val REVISION = Regex("[0-9a-f]{40}")

        /** Verify the exact signed bytes before interpreting any publisher-controlled claims. */
        fun verify(bytes: ByteArray, config: OtaConfig): OtaManifest {
            require(bytes.size in 1..MAX_ENVELOPE) { "更新元数据过大。" }
            val envelope = OtaJson.parse(utf8(bytes))
            OtaJson.keys(envelope, setOf("schema", "keyId", "payload", "signature"))
            require(OtaJson.integer(envelope, "schema") == 1L)
            val keyId = OtaJson.string(envelope, "keyId")
            require(keyId == config.keyId) { "更新签名身份不受信任。" }
            val payload = base64url(OtaJson.string(envelope, "payload"))
            val signature = base64url(OtaJson.string(envelope, "signature"))
            val key = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(config.publicKey))) as RSAPublicKey
            require(key.modulus.bitLength() == 3072)
            val verifier = Signature.getInstance("SHA256withRSA")
            verifier.initVerify(key)
            verifier.update("shiori.android.ota.v1\n$keyId\n".toByteArray(Charsets.UTF_8))
            verifier.update(payload)
            require(verifier.verify(signature)) { "更新签名验证失败。" }
            val value = OtaJson.parse(utf8(payload))
            OtaJson.keys(value, setOf("schema", "appId", "channel", "runtime", "clientApi", "storageEpoch", "minApkVersionCode", "sequence", "sourceRevision", "issuedAt", "archive"))
            require(OtaJson.integer(value, "schema") == 1L && OtaJson.string(value, "appId") == "online.windchant.shiori")
            require(OtaJson.string(value, "channel") == config.channel)
            checkLane(value, config)
            require(OtaJson.integer(value, "minApkVersionCode") in 1..config.apkVersionCode.toLong()) { "更新需要安装新版 APK。" }
            val sequence = OtaJson.integer(value, "sequence").also { require(it > 0) }
            val revision = OtaJson.string(value, "sourceRevision").also { require(it.matches(REVISION)) }
            Instant.parse(OtaJson.string(value, "issuedAt"))
            val archive = value.getJSONObject("archive")
            OtaJson.keys(archive, setOf("sha256", "bytes"))
            val hash = OtaJson.string(archive, "sha256").also { require(it.matches(HASH)) }
            val length = OtaJson.integer(archive, "bytes").also { require(it in 1..MAX_ARCHIVE) }
            return OtaManifest(sequence, revision, hash, length, sha256(payload), bytes.copyOf())
        }

        fun checkLane(value: JSONObject, config: OtaConfig) {
            require(OtaJson.integer(value, "runtime") == config.runtime.toLong() &&
                OtaJson.integer(value, "clientApi") == config.clientApi.toLong() &&
                OtaJson.integer(value, "storageEpoch") == config.storageEpoch.toLong()) { "更新与当前 APK 不兼容。" }
        }

        fun utf8(bytes: ByteArray): String = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()

        fun sha256(bytes: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(bytes))
        fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
        private fun base64url(value: String): ByteArray {
            require(value.isNotEmpty() && value.matches(Regex("[A-Za-z0-9_-]+")))
            return Base64.getUrlDecoder().decode(value).also {
                require(Base64.getUrlEncoder().withoutPadding().encodeToString(it) == value)
            }
        }
    }
}
