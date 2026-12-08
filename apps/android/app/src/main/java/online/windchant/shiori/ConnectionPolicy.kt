package online.windchant.shiori

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Locale

/** One explicitly selected HTTPS instance; pairing tickets never enter preferences. */
data class ConnectionTarget(val origin: String, val ticket: String? = null) {
    fun entryUrl(): String = origin + ConnectionPolicy.ENTRY +
        (ticket?.let { "#ticket=" + URLEncoder.encode(it, StandardCharsets.UTF_8.name()) } ?: "")
}

/** Pure origin and resource policy shared by navigation, message and asset boundaries. */
object ConnectionPolicy {
    const val PREFIX = "/__shiori_android__/"
    const val ENTRY = PREFIX + "index.html"

    /** WebView profiles isolate cookies even for instances sharing a host but not a port. */
    fun profileName(origin: String): String = "shiori_" + MessageDigest.getInstance("SHA-256")
        .digest(origin.toByteArray(StandardCharsets.UTF_8)).joinToString("") { "%02x".format(it) }

    fun parse(value: String): ConnectionTarget {
        require(value.length <= 4096) { "连接地址过长。" }
        var candidate = value.trim()
        val outer = URI(candidate)
        if (outer.scheme.equals("shiori", ignoreCase = true)) {
            require(outer.host == "connect" && outer.userInfo == null && outer.fragment == null &&
                (outer.path.isNullOrEmpty() || outer.path == "/")) { "配对链接格式不正确。" }
            val fields = (outer.rawQuery ?: "").split('&')
            require(fields.size == 1 && fields[0].startsWith("url=")) { "配对链接格式不正确。" }
            candidate = URLDecoder.decode(fields[0].substring(4), StandardCharsets.UTF_8.name())
        }
        val uri = URI(candidate)
        val origin = httpsOrigin(uri) ?: throw IllegalArgumentException("请使用有效的 HTTPS 实例地址。")
        require(uri.rawQuery == null) { "实例地址不应包含查询参数。" }
        require(uri.path.orEmpty() in setOf("", "/", "/pair", "/pair/", ENTRY)) {
            "请粘贴实例地址或电脑端生成的配对链接。"
        }
        val rawTicket = uri.fragment.orEmpty().removePrefix("ticket=")
        val ticket = rawTicket.takeIf { it.isNotEmpty() }
        require(ticket == null || ticket.matches(Regex("[A-Za-z0-9_-]{20,128}"))) { "配对票据格式不正确。" }
        return ConnectionTarget(origin, ticket)
    }

    fun httpsOrigin(uri: URI): String? {
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawUserInfo != null || uri.host.isNullOrBlank()) return null
        if (uri.port != -1 && uri.port !in 1..65535) return null
        val host = uri.host.lowercase(Locale.ROOT)
        if (host.endsWith('.') || host.any { it.isWhitespace() }) return null
        return "https://$host" + if (uri.port == -1 || uri.port == 443) "" else ":${uri.port}"
    }

    fun originOf(url: String?): String? = try { url?.let { httpsOrigin(URI(it)) } } catch (_: Exception) { null }

    fun isEntry(url: String?, origin: String): Boolean = try {
        val uri = URI(url ?: "")
        httpsOrigin(uri) == origin && uri.rawPath == ENTRY
    } catch (_: Exception) { false }

    fun allowsMessage(sourceOrigin: String, mainFrame: Boolean, currentUrl: String?, origin: String): Boolean =
        mainFrame && originOf(sourceOrigin) == origin && isEntry(currentUrl, origin)

    /** No traversal, encoded separators or fallback fetches inside the APK namespace. */
    fun assetPath(url: String, origin: String): String? = try {
        val uri = URI(url)
        val path = uri.rawPath.orEmpty()
        if (httpsOrigin(uri) != origin || !path.startsWith(PREFIX)) null
        else path.removePrefix(PREFIX).takeIf { relative ->
            relative.isNotEmpty() && relative.matches(Regex("[A-Za-z0-9_./@()+,-]+")) &&
                relative.split('/').none { it == "." || it == ".." || it.isEmpty() }
        }
    } catch (_: Exception) { null }

    fun isBundledNamespace(url: String, origin: String): Boolean = try {
        val uri = URI(url)
        httpsOrigin(uri) == origin && uri.path.orEmpty().startsWith(PREFIX)
    } catch (_: Exception) { false }

    fun externalUrl(value: String): Boolean = try {
        val uri = URI(value)
        value.length <= 8192 && value.none { it == '\n' || it == '\r' } && when (uri.scheme?.lowercase(Locale.ROOT)) {
            "https", "http" -> !uri.host.isNullOrBlank() && uri.userInfo == null
            "mailto" -> uri.schemeSpecificPart.isNotBlank()
            else -> false
        }
    } catch (_: Exception) { false }
}
