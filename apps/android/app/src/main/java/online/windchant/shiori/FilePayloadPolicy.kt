package online.windchant.shiori

/** Limits are checked before any decoded bytes are written to a cache file. */
object FilePayloadPolicy {
    const val MAX_BYTES = 64L * 1024 * 1024
    const val MAX_BASE64_CHARS = ((MAX_BYTES + 2) / 3 * 4).toInt()
    const val MAX_MESSAGE_CHARS = MAX_BASE64_CHARS + 16384

    fun filename(value: String): String {
        require(value.isNotBlank() && value.length <= 160 && value != "." && value != ".." &&
            value.none { it == '/' || it == '\\' || it.code < 32 || it.code == 127 }) { "文件名不正确。" }
        return value
    }

    fun mime(value: String): String {
        require(value.length <= 120 && value.matches(Regex("[a-zA-Z0-9.+_-]+/[a-zA-Z0-9.+_-]+"))) { "文件类型不正确。" }
        return value
    }

    fun decodedLength(value: String): Long {
        require(value.length <= MAX_BASE64_CHARS && value.length % 4 == 0) { "文件过大或编码不正确。" }
        val padding = if (value.endsWith("==")) 2 else if (value.endsWith("=")) 1 else 0
        value.forEachIndexed { index, char ->
            require(char in 'A'..'Z' || char in 'a'..'z' || char in '0'..'9' || char == '+' || char == '/' ||
                (char == '=' && index >= value.length - padding)) { "文件编码不正确。" }
        }
        val length = value.length.toLong() / 4 * 3 - padding
        require(length <= MAX_BYTES) { "文件最大支持 64 MiB。" }
        return length
    }
}
