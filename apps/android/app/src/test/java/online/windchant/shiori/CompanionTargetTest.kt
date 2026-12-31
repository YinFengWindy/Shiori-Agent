package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test
import online.windchant.shiori.CompanionHandshake.Result

class CompanionTargetTest {
    @Test fun `only the unique device grant can leave the selected profile`() {
        val grant = "__Host-shiori-device=abcdefghijklmnopqrstuvwxyz"
        assertEquals(grant, CompanionTarget.deviceCookie("other=a; $grant; another=b"))
        assertNull(CompanionTarget.deviceCookie("$grant; $grant"))
        assertNull(CompanionTarget.deviceCookie("x$grant"))
        assertNull(CompanionTarget.deviceCookie("$grant\r\nOther: value"))
    }

    @Test fun `a replaced server between session and ready cannot claim the original connection`() {
        val target = CompanionTarget("https://a.example:444", "pc", "phone")
        val handshake = CompanionHandshake(target)
        assertEquals(Result.WRONG_DEVICE,
            handshake.receive("""{"type":"ready","protocol":1,"instance_id":"other","device_id":"phone"}"""))
        assertFalse(handshake.ping())
        assertNotEquals(target.preferenceKey, target.copy(device = "new").preferenceKey)
        assertNotEquals(target.preferenceKey, target.copy(origin = "https://a.example").preferenceKey)
    }
}
