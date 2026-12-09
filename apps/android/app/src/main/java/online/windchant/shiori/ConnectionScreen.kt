package online.windchant.shiori

import android.content.ClipboardManager
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** The only native form chooses an instance; all business settings stay in the shared client. */
class ConnectionScreen(
    context: Context,
    selectedOrigin: String,
    error: String?,
    onConnect: (String) -> Unit,
    onWebViewSettings: () -> Unit,
) : ScrollView(context) {
    private val ink = Color.rgb(45, 39, 65)
    private val muted = Color.rgb(117, 108, 135)
    private val accent = Color.rgb(120, 103, 197)

    init {
        isFillViewport = true
        setBackgroundColor(Color.rgb(249, 247, 255))
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(52), dp(24), dp(24))
        }
        addView(column, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        column.addView(text("Shiori", 29f, ink).apply { setPadding(0, 0, 0, dp(8)) })
        column.addView(text("连接你的实例", 14f, muted))
        column.addView(text("实例地址或配对链接", 13f, ink).apply { setPadding(0, dp(36), 0, dp(10)) })
        val address = EditText(context).apply {
            setSingleLine(true)
            setTextSize(15f)
            setTextColor(ink)
            setHintTextColor(muted)
            hint = "https://shiori.example.com"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            isSaveEnabled = false
            setText(selectedOrigin)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), Color.rgb(221, 215, 236))
            }
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { onConnect(text.toString()); true } else false
            }
        }
        column.addView(address, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        column.addView(button("粘贴配对链接", false).apply {
            setOnClickListener {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                val pasted = clipboard.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
                if (pasted.length <= 4096) address.setText(pasted)
            }
        }, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(10) })
        column.addView(button("连接", true).apply { setOnClickListener { onConnect(address.text.toString()) } },
            LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(12) })
        if (!error.isNullOrBlank()) column.addView(text(error, 13f, Color.rgb(157, 52, 89)).apply {
            setPadding(0, dp(16), 0, 0)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        })
        column.addView(text("也可在系统扫码后，将配对链接分享给 Shiori。", 12f, muted).apply { setPadding(0, dp(22), 0, 0) })
        column.addView(View(context), LinearLayout.LayoutParams(1, 0, 1f))
        column.addView(button("Android System WebView 设置", false).apply { setOnClickListener { onWebViewSettings() } },
            LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(48)).apply { topMargin = dp(24) })
        column.addView(text("Shiori ${BuildConfig.VERSION_NAME}", 11f, muted).apply { gravity = Gravity.CENTER })
    }

    private fun text(value: String, size: Float, color: Int) = TextView(context).apply {
        text = value
        textSize = size
        setTextColor(color)
        typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        setLineSpacing(dp(3).toFloat(), 1f)
    }

    private fun button(label: String, primary: Boolean) = Button(context).apply {
        text = label
        textSize = 14f
        isAllCaps = false
        setTextColor(if (primary) Color.WHITE else accent)
        backgroundTintList = ColorStateList.valueOf(if (primary) accent else Color.rgb(239, 234, 251))
        stateListAnimator = null
        minHeight = dp(48)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
