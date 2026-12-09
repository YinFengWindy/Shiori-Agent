package online.windchant.shiori

/** A replacement may be displayed or cancelled while the selected instance stays alive. */
internal class LoginSessions<T : Any>(private val dispose: (T) -> Unit) {
    var current: T? = null
        private set
    var candidate: T? = null
        private set
    val visible: T? get() = candidate ?: current

    fun start(next: T) {
        cancel()
        candidate = next
    }

    fun confirm(ready: T): Boolean {
        if (candidate !== ready) return false
        val previous = current
        current = ready
        candidate = null
        previous?.let(dispose)
        return true
    }

    fun forget(session: T) {
        if (session === candidate) candidate = null
        else if (session === current) current = null
        else return
        dispose(session)
    }

    fun cancel() { candidate?.let(::forget) }
    fun close() { cancel(); current?.let(::forget) }
}
