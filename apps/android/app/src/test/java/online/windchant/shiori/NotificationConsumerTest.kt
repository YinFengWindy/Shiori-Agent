package online.windchant.shiori

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Replay and active OS state are independent of a particular service or socket lifetime. */
class NotificationConsumerTest {
    private val target = CompanionTarget("https://pc.example:444", "pc", "device")
    private val a = NotificationScope("a", "session:a", "old")
    private val b = NotificationScope("b", "session:b", "first")
    private var since = 1L
    private var saved: String? = null
    private val ledger get() = checkNotNull(NotificationLedger.decode(saved, since))
    private val shown = mutableMapOf<String, List<NotificationItem>>()
    private val tokens = mutableMapOf<String, String>()
    private var alerts = 0
    private var failed = false
    private var viewing: NotificationScope? = null
    private val sink = object : NotificationSink {
        override fun posted(groups: Map<String, NotificationGroup>) = groups.keys.filterTo(mutableSetOf()) {
            tokens[it] == groups.getValue(it).token
        }
        override fun publish(group: NotificationGroup, items: List<NotificationItem>, fresh: Boolean) {
            check(!failed)
            val role = group.latest.scope.role
            tokens[role] = group.token
            shown[role] = items
            if (fresh) alerts++
        }
        override fun withdraw(role: String) {
            tokens.remove(role)
            shown.remove(role)
        }
    }

    private fun restart() = NotificationConsumer(target, since, NotificationLedger.decode(saved, since), sink,
        { viewing == it }, { saved = it.encode() })
    private fun head(scope: NotificationScope, seq: Long, read: Long = -1, revision: Int = 1) =
        scope.json().put("head_seq", seq).put("read_through_seq", read).put("revision", revision)
    private fun snapshot(vararg heads: JSONObject) = JSONObject().put("instance_id", target.instance)
        .put("sessions", JSONArray(heads.toList()))
    private fun item(seq: Int, preview: String = "original", id: String = "m$seq") = JSONObject()
        .put("seq", seq).put("message_id", id).put("role_name", "Joye").put("preview", preview)
        .put("kind", "text").put("image", JSONObject.NULL).put("avatar", JSONObject.NULL)
    private fun page(seq: Long, vararg items: JSONObject, active: List<JSONObject> = emptyList(), read: Long = -1) =
        JSONObject().put("scanned_through", seq).put("items", JSONArray(items.toList()))
            .put("active", JSONArray(active)).put("read_through_seq", read)
    private fun NotificationConsumer.begin(vararg heads: JSONObject): NotificationRequest? {
        start()
        return receive(snapshot(*heads))
    }

    @Test fun `enrollment captures one cut despite a hint and does not skip sessions born later`() {
        val service = restart()
        service.start()
        service.receive(snapshot(head(a, 5_000_000_000)), invalidated = true)
        assertEquals(5_000_000_000L, ledger.cursors[a])
        val first = service.begin(head(a, 5_000_000_008), head(b, 0)) as NotificationRequest.Page
        assertEquals(5_000_000_000L, first.after)
        val next = service.receive(page(5_000_000_008)) as NotificationRequest.Page
        assertEquals(-1L, next.after)
        service.receive(page(0, item(0)))
        assertEquals(setOf("b"), shown.keys)
        assertEquals(0L, ledger.cursors[b])
        assertFalse(saved!!.contains("original"))
        // OFF/ON, unlike a process restart, must not backfill the disabled interval.
        since++
        assertNull(restart().begin(head(a, 5_000_000_010), head(b, 20)))
        assertEquals(20L, ledger.cursors[b])
        assertTrue(ledger.groups.isEmpty())
        assertEquals(1, alerts)
    }

    @Test fun `a long role display name cannot stall other roles or split a surrogate pair`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 0), head(b, 0))
        service.receive(page(0, item(0).put("role_name", "a" + "🌙".repeat(600))))
        service.receive(page(0, item(0)))
        val name = shown.getValue("a").single().name
        assertTrue(name.startsWith("a🌙") && !name.last().isHighSurrogate())
        assertEquals(setOf(a, b), ledger.cursors.keys)
        assertEquals(2, alerts)
    }

    @Test fun `failed OS submission and invalid pages do not consume sparse replay`() {
        restart().begin(head(a, -1))
        val service = restart()
        service.begin(head(a, 100))
        val continuation = service.receive(page(48)) as NotificationRequest.Page
        assertEquals(48L, continuation.after)
        failed = true
        assertThrows(IllegalStateException::class.java) { service.receive(page(100, item(81))) }
        assertEquals(-1L, ledger.cursors[a])
        val retry = restart()
        assertEquals(-1L, (retry.begin(head(a, 100)) as NotificationRequest.Page).after)
        assertThrows(IllegalArgumentException::class.java) { retry.receive(page(79, item(81))) }
        assertEquals(-1L, ledger.cursors[a])
        failed = false
        val last = restart()
        last.begin(head(a, 100))
        last.receive(page(100, item(81)))
        assertEquals(100L, ledger.cursors[a])
        assertEquals("m81", ledger.groups.getValue("a").latest.id)
    }

    @Test fun `partial reads edit and withdrawal reproject silently without advancing to another target`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 3))
        service.receive(page(3, item(0), item(1), item(3)))
        val original = tokens.getValue("a")
        val next = restart()
        val validation = next.begin(head(a, 3, 0, 2)) as NotificationRequest.Page
        assertEquals(3L, validation.after)
        assertEquals(listOf("m1", "m3"), validation.active.map { it.id })
        next.receive(page(3, active = listOf(item(1, "edited")), read = 0))
        assertEquals("edited", shown.getValue("a").single().preview)
        assertNull(ledger.resolve(original))
        assertEquals("m1", ledger.resolve(tokens.getValue("a"))?.id)
        assertEquals(1, alerts)
        assertNull(next.begin(head(a, 3, 3)))
        assertTrue(shown.isEmpty())
        assertTrue(ledger.groups.isEmpty())
    }

    @Test fun `recreation and absence invalidate the original generation even with identical row ids`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 0))
        service.receive(page(0, item(0)))
        val original = tokens.getValue("a")
        val recreated = a.copy(generation = "new")
        val next = service.begin(head(recreated, 0)) as NotificationRequest.Page
        assertTrue(next.active.isEmpty())
        assertEquals(-1L, next.after)
        service.receive(page(0, item(0)))
        assertNull(ledger.resolve(original))
        assertEquals(recreated, ledger.groups.getValue("a").latest.scope)
        assertNull(service.begin())
        assertTrue(ledger.cursors.isEmpty())
        assertTrue(shown.isEmpty())
    }

    @Test fun `a swipe retires old rows but viewing a different chat does not suppress this role`() {
        val service = restart()
        service.begin()
        viewing = a
        service.begin(head(a, 0), head(b, 1))
        service.receive(page(0, item(0)))
        service.receive(page(1, item(1)))
        assertEquals(0L, ledger.cursors[a])
        assertEquals(setOf("b"), shown.keys)
        tokens.clear()
        shown.clear()
        viewing = null
        val next = restart()
        next.begin(head(a, 0), head(b, 1))
        next.receive(page(1, active = listOf(item(1))))
        assertTrue(shown.isEmpty())
        next.begin(head(a, 0), head(b, 2))
        next.receive(page(2, item(2)))
        assertEquals("m2", shown.getValue("b").single().key.id)
        assertEquals(2, alerts)
    }

    @Test fun `active group stays bounded across pages and later read levels remove earlier page rows`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 40))
        service.receive(page(31, *(0..31).map { item(it) }.toTypedArray()))
        service.receive(page(40, *(32..40).map { item(it) }.toTypedArray()))
        assertEquals((9L..40L).toList(), ledger.groups.getValue("a").keys.map { it.seq })
        assertEquals(1, alerts)
        service.begin(head(a, 100))
        val next = service.receive(page(70, item(61), active = listOf(item(40)))) as NotificationRequest.Page
        assertTrue(next.active.isEmpty())
        service.receive(page(100, item(100), read = 90))
        assertEquals("m100", shown.getValue("a").single().key.id)
    }

    @Test fun `an invalidation between request and response prevents stale restoration`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 0))
        service.receive(page(0, item(0)), invalidated = true)
        assertTrue(shown.isEmpty())
        assertTrue(ledger.cursors.isEmpty())
        service.begin(head(a, 0, read = 0))
        assertEquals(0L, ledger.cursors[a])
        assertTrue(shown.isEmpty())
    }

    @Test fun `a rewritten active id overlapping the replay window updates the picture without a new alert`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 0))
        service.receive(page(0, item(0)))
        val resource = JSONObject().put("kind", "image").put("availability", "available").put("id", "signed.ref")
            .put("version", "new").put("url", "/api/resources/signed.ref")
        val rewritten = item(2, id = "m0").put("kind", "cg").put("image", resource)
        service.begin(head(a, 2, revision = 2))
        service.receive(page(2, rewritten, active = listOf(rewritten)))
        assertEquals(1, alerts)
        assertEquals("new", shown.getValue("a").single().cg?.version)
        assertEquals(2L, ledger.groups.getValue("a").latest.seq)
        assertFalse(saved!!.contains("signed.ref"))
        service.begin(head(a, 2, revision = 3))
        service.receive(page(2, active = listOf(item(2, id = "m0"))))
        assertNull(shown.getValue("a").single().cg)
        assertEquals(1, alerts)
    }

    @Test fun `an unrelated active row cannot substitute a tap destination`() {
        val service = restart()
        service.begin()
        service.begin(head(a, 1))
        service.receive(page(1, item(0)))
        val token = tokens.getValue("a")
        service.begin(head(a, 1, revision = 2))
        assertThrows(IllegalArgumentException::class.java) { service.receive(page(1, active = listOf(item(1)))) }
        assertEquals("m0", ledger.resolve(token)?.id)
    }
}
