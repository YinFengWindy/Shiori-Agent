package online.windchant.shiori

import java.util.UUID
import java.util.concurrent.atomic.AtomicReference

/** A document lease orders revocation and claims without making UI teardown wait for disk IO. */
class OtaBootTicket(val sessionId: String) {
    val token: String = UUID.randomUUID().toString()
    private enum class State { ACTIVE, CONFIRMING, READY, FAILING, FAILED, CLOSED }
    private val state = AtomicReference(State.ACTIVE)

    fun close() { state.set(State.CLOSED) }

    /** A claimed confirmation can finish; its caller still guards the eventual UI callback. */
    fun ready(token: String, commit: () -> Boolean): Boolean {
        if (token != this.token) return false
        if (state.get() == State.READY) return true
        if (!state.compareAndSet(State.ACTIVE, State.CONFIRMING)) return false
        var accepted = false
        try {
            accepted = commit()
            return accepted
        } finally {
            state.compareAndSet(State.CONFIRMING, if (accepted) State.READY else State.ACTIVE)
        }
    }

    /** Root failure may follow confirmation, but never a prior revocation or failure claim. */
    fun fail(token: String, commit: () -> Unit): Boolean {
        if (token != this.token) return false
        val before = state.get()
        if (before !in setOf(State.ACTIVE, State.READY) || !state.compareAndSet(before, State.FAILING)) return false
        try { commit(); return true }
        finally { state.compareAndSet(State.FAILING, State.FAILED) }
    }
}
