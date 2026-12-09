package online.windchant.shiori

import org.json.JSONObject
import org.json.JSONTokener

/** Strict JSON objects for signed metadata and persistent updater state. */
internal object OtaJson {
    fun parse(text: String): JSONObject {
        val reader = Reader(text)
        val value = reader.value(0)
        reader.space()
        require(reader.position == text.length && value is JSONObject) { "更新元数据格式不正确。" }
        return value
    }

    fun keys(value: JSONObject, expected: Set<String>) {
        require(value.keys().asSequence().toSet() == expected) { "更新元数据字段不正确。" }
    }

    fun string(value: JSONObject, key: String): String =
        (value.get(key) as? String) ?: throw IllegalArgumentException("更新元数据字段类型不正确。")

    fun integer(value: JSONObject, key: String): Long {
        val raw = value.get(key)
        require(raw is Int || raw is Long) { "更新元数据整数不正确。" }
        return (raw as Number).toLong().also { require(it in 0..9007199254740991L) }
    }

    private class Reader(val text: String) {
        var position = 0
        fun space() { while (position < text.length && text[position] in " \r\n\t") position++ }
        fun value(depth: Int): Any {
            require(depth <= 16)
            space()
            require(position < text.length)
            return when (text[position]) {
                '{' -> {
                    position++
                    val result = JSONObject()
                    val names = mutableSetOf<String>()
                    space()
                    if (take('}')) return result
                    while (true) {
                        space()
                        val name = quoted()
                        require(names.add(name)) { "更新元数据包含重复字段。" }
                        space(); require(take(':'))
                        result.put(name, value(depth + 1))
                        space()
                        if (take('}')) break
                        require(take(','))
                    }
                    result
                }
                '"' -> quoted()
                else -> {
                    val start = position
                    while (position < text.length && text[position] !in " \r\n\t,}") position++
                    val token = text.substring(start, position)
                    when (token) {
                        "true" -> true
                        "false" -> false
                        "null" -> JSONObject.NULL
                        else -> {
                            require(token.matches(Regex("-?(0|[1-9][0-9]*)")))
                            token.toLong()
                        }
                    }
                }
            }
        }
        private fun quoted(): String {
            require(take('"'))
            val start = position - 1
            while (position < text.length) {
                val ch = text[position++]
                require(ch.code >= 32)
                if (ch == '"') return JSONTokener(text.substring(start, position)).nextValue() as String
                if (ch == '\\') {
                    require(position < text.length)
                    val escape = text[position++]
                    require(escape in "\"\\/bfnrtu")
                    if (escape == 'u') {
                        require(position + 4 <= text.length && text.substring(position, position + 4).matches(Regex("[0-9a-fA-F]{4}")))
                        position += 4
                    }
                }
            }
            throw IllegalArgumentException("更新元数据字符串未结束。")
        }
        private fun take(char: Char): Boolean = (position < text.length && text[position] == char).also { if (it) position++ }
    }
}
