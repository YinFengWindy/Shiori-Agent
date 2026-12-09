package online.windchant.shiori

import java.util.UUID

/** A revocable document lease; invalidation and durable confirmation cannot race each other. */
class OtaBootTicket(val sessionId: String) {
    val token: String = UUID.randomUUID().toString()
    private var active = true
    private var failed = false

    @Synchronized fun close() { active = false }
    @Synchronized fun ready(token: String, commit: () -> Boolean): Boolean =
        active && !failed && token == this.token && commit()

    @Synchronized fun fail(token: String, commit: () -> Unit): Boolean {
        if (!active || failed || token != this.token) return false
        failed = true
        commit()
        return true
    }
}
