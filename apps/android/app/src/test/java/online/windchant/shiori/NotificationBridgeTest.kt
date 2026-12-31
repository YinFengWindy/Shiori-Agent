package online.windchant.shiori

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class NotificationBridgeTest {
    private val owner = CompanionTarget("https://pc.example:444", "instance", "phone")
    private val scope = NotificationScope("role", "session", "first")

    @After fun clear() = NotificationViewing.clear()

    @Test fun `a visible conversation cannot silence another profile a lock or an expired lease`() {
        val payload = JSONObject().put("roleId", scope.role).put("sessionKey", scope.session)
        NotificationViewing.set(owner, payload, 5000)
        assertTrue(NotificationViewing.matches(owner, scope, 19000, true))
        assertFalse(NotificationViewing.matches(owner.copy(origin = "https://pc.example"), scope, 6000, true))
        assertFalse(NotificationViewing.matches(owner.copy(device = "other"), scope, 6000, true))
        assertFalse(NotificationViewing.matches(owner, scope.copy(session = "new"), 6000, true))
        assertFalse(NotificationViewing.matches(owner, scope, 6000, false))
        assertFalse(NotificationViewing.matches(owner, scope, 20000, true))
        NotificationViewing.set(owner, JSONObject(), 6000)
        assertFalse(NotificationViewing.matches(owner, scope, 6001, true))
    }

    @Test fun `a cold tap retains the exact clicked message independently of role replacement and enrollment`() {
        val key = NotificationKey(scope, "message", 42)
        val first = NotificationItem(key, "Joye", "private", "text", null, null)
        val group = NotificationGroup.create(null, listOf(first))
        val ledger = NotificationLedger(250, mapOf(scope to 42L), mapOf(scope.role to group))
        val persisted = NotificationLedger.decode(ledger.encode(), 250)!!
        val tap = NotificationTap(group.token, persisted.resolve(group.token)!!, 250).encode()
        val newer = NotificationGroup.create(group, listOf(first, first.copy(key = key.copy(id = "later", seq = 43))))
        assertNull(persisted.copy(groups = mapOf(scope.role to newer)).resolve(group.token))
        assertNull(NotificationTap.decode(tap, 251))
        assertFalse(tap.contains("private"))
        val destination = NotificationTap.decode(tap, 250)!!.target(owner)
        assertEquals("message", destination.getString("messageId"))
        assertEquals("first", destination.getString("generation"))
        assertEquals("phone", destination.getString("deviceId"))
        assertEquals(group.token, destination.getString("id"))
    }
}
