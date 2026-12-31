package online.windchant.shiori

import org.json.JSONException
import org.json.JSONObject

/** Identity confirmed by both the selected browser and the native connection. Never holds a credential. */
internal data class CompanionTarget(val origin: String, val instance: String, val device: String) {
    init {
        require(ConnectionPolicy.originOf(origin) == origin && id.matches(instance) && id.matches(device)) {
            "设备身份无效，请重新连接。"
        }
    }

    val preferenceKey get() = "companion:$origin:$instance:$device"

    fun acceptsSession(json: JSONObject) = json.opt("protocol") == 1 && json.opt("instance_id") == instance &&
        json.optJSONObject("device")?.opt("id") == device

    fun acceptsReady(json: JSONObject) = json.opt("type") == "ready" && json.opt("protocol") == 1 &&
        json.opt("instance_id") == instance && json.opt("device_id") == device

    companion object {
        private val id = Regex("[a-zA-Z0-9_-]{1,128}")
        private val grant = Regex("__Host-shiori-device=[a-zA-Z0-9_-]{20,128}")

        /** Do not forward any other cookie, or choose between conflicting grants. */
        fun deviceCookie(header: String?): String? = header?.split(';')?.map { it.trim() }
            ?.filter { it.startsWith("__Host-shiori-device=") }?.singleOrNull()?.takeIf(grant::matches)
    }
}

/** A websocket handshake alone is not proof of connection to the paired device. */
internal class CompanionHandshake(private val target: CompanionTarget) {
    enum class Result { CONNECTED, RETRY, WRONG_DEVICE, UNSUPPORTED }
    var ready = false
        private set
    private var awaitingPong = false

    fun receive(text: String): Result {
        if (text.length > 4096) return Result.UNSUPPORTED
        val frame = try { JSONObject(text) } catch (_: JSONException) { return Result.UNSUPPORTED }
        if (!ready) {
            if (frame.opt("type") != "ready" || frame.opt("protocol") != 1) return Result.UNSUPPORTED
            if (!target.acceptsReady(frame)) return Result.WRONG_DEVICE
            ready = true
        } else {
            if (!awaitingPong || frame.opt("type") != "pong") return Result.UNSUPPORTED
            awaitingPong = false
        }
        return Result.CONNECTED
    }

    /** Only one heartbeat may be outstanding, even on a half-open connection. */
    fun ping(): Boolean {
        if (!ready || awaitingPong) return false
        awaitingPong = true
        return true
    }
}
