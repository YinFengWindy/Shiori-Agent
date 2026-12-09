package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files

class OtaStoreTest {
    private val directory = Files.createTempDirectory("ota-state").toFile().apply { deleteOnExit() }
    private val persistence = OtaFixtures.StateFile()
    private fun store(config: OtaConfig = OtaFixtures.config) = OtaStore(directory, config, OtaFixtures.embedded, persistence)

    @Test fun `staging cannot replace a live source and an interrupted trial rolls back once`() {
        val first = store()
        val live = first.beginSession()
        first.confirm(live.id)
        val release = OtaFixtures.stage(first)
        assertSame(live, first.beginSession())
        assertTrue(live.source.descriptor.embedded)
        val trial = store().beginSession()
        assertTrue(trial.trial)
        assertEquals(release.hash, trial.source.descriptor.id)
        val recovery = store()
        assertTrue(recovery.beginSession().source.descriptor.embedded)
        assertNotNull(recovery.recoveryError)
        assertThrows(IllegalArgumentException::class.java) { recovery.acceptOffer(release) }
    }

    @Test fun `a failed new client recovers the prior healthy client without lowering replay protection`() {
        val original = store()
        val a = OtaFixtures.stage(original, OtaFixtures.zip("version A"), 100)
        val aBoot = original.beginSession()
        assertTrue(original.confirm(aBoot.id))
        OtaFixtures.stage(original, OtaFixtures.zip("version B"), 200)
        val next = store()
        val bBoot = next.beginSession()
        val fallback = next.fail(bBoot.id)!!
        assertEquals(a.hash, fallback.source.descriptor.id)
        assertTrue(next.confirm(fallback.id))
        assertThrows(IllegalArgumentException::class.java) { next.acceptOffer(a) }
        assertEquals(a.hash, store().beginSession().source.descriptor.id)
    }

    @Test fun `post-confirmation failure leaves the live session intact and changes only the next launch`() {
        val owner = store()
        OtaFixtures.stage(owner)
        val live = owner.beginSession()
        owner.confirm(live.id)
        assertNull(owner.fail(live.id))
        assertSame(live, owner.beginSession())
        assertTrue(store().beginSession().source.descriptor.embedded)
    }

    @Test fun `incomplete writes and corrupt state cannot become bootable releases`() {
        val owner = store()
        owner.temporaryFile().writeText("partial")
        assertTrue(store().beginSession().source.descriptor.embedded)
        persistence.bytes = "broken state".toByteArray()
        val corrupted = store()
        assertFalse(corrupted.enabled)
        assertTrue(corrupted.beginSession().source.descriptor.embedded)
        assertThrows(IllegalStateException::class.java) { corrupted.acceptOffer(OtaFixtures.manifest(OtaFixtures.zip())) }
        assertEquals("broken state", persistence.bytes!!.toString(Charsets.UTF_8))
    }

    @Test fun `same sequence retries require identical authenticated payload`() {
        val owner = store()
        val offer = OtaFixtures.manifest(OtaFixtures.zip(), 100)
        owner.acceptOffer(offer)
        owner.acceptOffer(offer)
        assertThrows(IllegalArgumentException::class.java) { owner.acceptOffer(OtaFixtures.manifest(OtaFixtures.zip("other"), 100)) }
        assertThrows(IllegalArgumentException::class.java) { store().acceptOffer(OtaFixtures.manifest(OtaFixtures.zip(), 99)) }
    }

    @Test fun `failed pointer write keeps the prior staged update and failed ready does not commit health`() {
        val owner = store()
        val a = OtaFixtures.stage(owner, OtaFixtures.zip("A"), 100)
        val bBytes = OtaFixtures.zip("B")
        val b = OtaFixtures.manifest(bBytes, 200)
        owner.acceptOffer(b)
        persistence.failWrites = true
        val temp = owner.temporaryFile().apply { writeBytes(bBytes) }
        assertThrows(IllegalStateException::class.java) { owner.stage(temp, b) }
        assertEquals(a.hash, owner.stagedDescriptor()!!.id)
        persistence.failWrites = false
        val candidate = owner.beginSession()
        persistence.failWrites = true
        assertThrows(IllegalStateException::class.java) { owner.confirm(candidate.id) }
        assertFalse(candidate.confirmed)
        persistence.failWrites = false
        assertTrue(store().beginSession().source.descriptor.embedded)
    }

    @Test fun `APK upgrade keeps its new embedded client above old current staged and discovery records`() {
        val owner = store()
        OtaFixtures.stage(owner, OtaFixtures.zip("A"), 100)
        val current = owner.beginSession()
        owner.confirm(current.id)
        val pending = OtaFixtures.stage(owner, OtaFixtures.zip("B"), 200)
        val upgraded = store(OtaFixtures.config.copy(apkVersionCode = 3, apkBuildSequence = 250))
        assertTrue(upgraded.beginSession().source.descriptor.embedded)
        assertNull(upgraded.stagedDescriptor())
        assertThrows(IllegalArgumentException::class.java) { upgraded.acceptOffer(pending) }
        val replacement = OtaFixtures.manifest(OtaFixtures.zip("C"), 300)
        upgraded.acceptOffer(replacement)
        assertThrows(IllegalArgumentException::class.java) { store(OtaFixtures.config.copy(apkVersionCode = 3, apkBuildSequence = 250)).acceptOffer(OtaFixtures.manifest(OtaFixtures.zip("D"), 299)) }
    }

    @Test fun `a runtime one signed bundle cannot displace the client that confirms native login`() {
        val old = store()
        val archive = OtaFixtures.zip()
        OtaFixtures.stage(old, archive)
        val upgradedConfig = OtaFixtures.config.copy(runtime = BuildConfig.OTA_RUNTIME, apkVersionCode = BuildConfig.VERSION_CODE)
        val upgraded = store(upgradedConfig)
        assertTrue(upgraded.beginSession().source.descriptor.embedded)
        assertNull(upgraded.stagedDescriptor())
        assertThrows(IllegalArgumentException::class.java) {
            OtaManifest.verify(OtaFixtures.envelope(archive), upgradedConfig)
        }
    }

    @Test fun `changed archive bytes are reverified before every new session`() {
        val owner = store()
        val release = OtaFixtures.stage(owner)
        val boot = owner.beginSession(); owner.confirm(boot.id)
        File(directory, "bundles/${release.hash}.zip").appendText("corruption")
        val recovered = store()
        assertTrue(recovered.beginSession().source.descriptor.embedded)
        assertNotNull(recovered.recoveryError)
    }
}
