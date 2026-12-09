package online.windchant.shiori

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files

class OtaManifestTest {
    @Test fun `production Node seal fixture verifies in Kotlin and serves its actual ZIP`() {
        val config = OtaFixtures.resourceConfig()
        val manifest = OtaManifest.verify(OtaFixtures.resource("release.json"), config)
        assertEquals(1796817600000L, manifest.sequence)
        assertEquals("2ca12bfbcab11d17555fb311bac2802a84fa48d6c7a3738c3da682c35ced1c28", manifest.hash)
        val path = Files.createTempFile("ota-node-interop", ".zip").toFile()
        try {
            path.writeBytes(OtaFixtures.resource("bundle.zip"))
            val archive = OtaArchive.validate(path, manifest, config)
            assertTrue(archive.open("index.html")!!.use { it.readBytes() }.isNotEmpty())
            assertEquals(manifest.hash, archive.descriptor.id)
        } finally { path.delete() }
    }

    @Test fun `tampering and a different signing identity cannot become a release`() {
        val original = OtaFixtures.envelope(OtaFixtures.zip())
        val changed = JSONObject(original.toString(Charsets.UTF_8)).put("payload", "e30")
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(changed.toString().toByteArray(), OtaFixtures.config) }
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(original, OtaFixtures.config.copy(keyId = "other")) }
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(original, OtaFixtures.config.copy(publicKey = OtaFixtures.resourceConfig().publicKey)) }
    }

    @Test fun `valid signatures cannot authorize incompatible APIs or unsafe host versions`() {
        val archive = OtaFixtures.zip()
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(OtaFixtures.envelope(archive, api = 8), OtaFixtures.config) }
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(OtaFixtures.envelope(archive), OtaFixtures.config.copy(apkVersionCode = 1)) }
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(OtaFixtures.envelope(archive), OtaFixtures.config.copy(channel = "stable")) }
    }

    @Test fun `duplicate envelope members and alternate JSON types fail closed`() {
        val envelope = OtaFixtures.envelope(OtaFixtures.zip()).toString(Charsets.UTF_8)
        val duplicate = "{\"schema\":1," + envelope.drop(1)
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(duplicate.toByteArray(), OtaFixtures.config) }
        assertThrows(IllegalArgumentException::class.java) { OtaManifest.verify(envelope.replace("\"schema\":1", "\"schema\":true").toByteArray(), OtaFixtures.config) }
    }
}
