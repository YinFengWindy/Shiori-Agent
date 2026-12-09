package online.windchant.shiori

import org.junit.Assert.*
import org.junit.Test

class LoginSessionsTest {
    @Test fun `cancellation and load failure retain the exact selected session and reject late ready callbacks`() {
        val released = mutableListOf<Any>()
        val sessions = LoginSessions<Any> { released.add(it) }
        val selected = Any()
        val cancelled = Any()
        val failed = Any()
        sessions.start(selected)
        assertTrue(sessions.confirm(selected))

        sessions.start(cancelled)
        sessions.cancel()
        assertSame(selected, sessions.visible)
        sessions.start(failed)
        assertFalse(sessions.confirm(cancelled))
        sessions.forget(failed)
        assertSame(selected, sessions.current)
        assertFalse(sessions.confirm(failed))
        assertEquals(listOf(cancelled, failed), released)
    }

    @Test fun `a successful replacement closes the old session exactly once and keeps the authenticated document`() {
        val released = mutableListOf<Any>()
        val sessions = LoginSessions<Any> { released.add(it) }
        val first = Any()
        val next = Any()
        sessions.start(first)
        sessions.confirm(first)
        sessions.start(next)
        assertTrue(released.isEmpty())
        assertSame(first, sessions.current)
        assertSame(next, sessions.visible)

        assertTrue(sessions.confirm(next))
        assertFalse(sessions.confirm(next))
        sessions.cancel()
        assertSame(next, sessions.current)
        assertEquals(listOf(first), released)
        sessions.close()
        assertEquals(listOf(first, next), released)
    }
}
