package online.windchant.shiori

import android.content.ClipboardManager
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/** Native login entry for QR codes, shared pairing links and manually entered origins. */
internal class ConnectionScreen(
    context: Context,
    selectedOrigin: String,
    onConnect: (String) -> Unit,
    onScan: () -> Unit,
    onWebViewSettings: () -> Unit,
    onCancel: (() -> Unit)?,
) : ScrollView(context) {
    private val message = context.label("", 14f, R.color.shiori_error)

    init {
        isFillViewport = true
        setBackgroundColor(context.getColor(R.color.shiori_canvas))
        val column = object : LinearLayout(context) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val width = MeasureSpec.getSize(widthMeasureSpec).coerceAtMost(context.dp(480))
                super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            isFocusableInTouchMode = true
            setPadding(context.dp(20), context.dp(12), context.dp(20), context.dp(16))
        }
        addView(column, FrameLayout.LayoutParams(-1, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
        if (onCancel != null) column.addView(context.action("取消", quiet = true, click = onCancel),
            LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.START })
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(context.dp(20), context.dp(24), context.dp(20), context.dp(20))
            background = context.surface(R.color.shiori_paper, 24, R.color.shiori_line)
        }
        // Center the card on tall phones. The scroll container takes over for IME and landscape.
        fun spacer() = column.addView(View(context), LinearLayout.LayoutParams(1, 0, 1f))
        spacer()
        column.addView(card, LinearLayout.LayoutParams(-1, -2))
        val mark = ImageView(context).apply {
            // The launcher artwork is 1024px. Decode only the login-sized preview at native density.
            val bitmap = BitmapFactory.decodeResource(resources, R.drawable.shiori_icon,
                BitmapFactory.Options().apply { inSampleSize = 4; inScaled = false })
            setImageBitmap(bitmap)
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = context.surface(R.color.shiori_accent_soft, 22)
            clipToOutline = true
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        card.addView(mark, LinearLayout.LayoutParams(context.dp(76), context.dp(76)))
        card.addView(context.label("登录 Shiori", 26f, R.color.shiori_ink, bold = true), row(12, full = false))
        card.addView(context.action("扫码登录", primary = true, click = onScan), row(22))
        val address = EditText(context).apply {
            id = View.generateViewId()
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            isSaveEnabled = false
            setText(selectedOrigin)
            setSelection(length())
            hint = "https://…"
            textSize = 16f
            setTextColor(context.getColor(R.color.shiori_ink))
            setHintTextColor(context.getColor(R.color.shiori_muted))
            minHeight = context.dp(48)
            setPadding(context.dp(14), context.dp(10), context.dp(14), context.dp(10))
            background = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), context.surface(R.color.shiori_paper, 12, R.color.shiori_accent))
                addState(intArrayOf(), context.surface(R.color.shiori_canvas, 12, R.color.shiori_line))
            }
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { onConnect(text.toString()); true } else false
            }
        }
        val labelRow = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
        labelRow.addView(context.label("实例地址或配对链接", 14f, R.color.shiori_ink, bold = true).apply { labelFor = address.id },
            LinearLayout.LayoutParams(0, -2, 1f))
        labelRow.addView(context.action("粘贴", quiet = true) {
            val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
            val value = if (clip != null && clip.itemCount > 0) clip.getItemAt(0).text?.toString() else null
            if (!value.isNullOrBlank() && value.length <= 4096) {
                address.setText(value); address.setSelection(address.length()); showError(null)
            } else showError("剪贴板中没有可用的配对链接。")
        })
        card.addView(labelRow, row(12))
        card.addView(address, row(0))
        card.addView(message.apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }, row(8))
        card.addView(context.action("使用地址登录") { onConnect(address.text.toString()) }, row(12))
        spacer()
        column.addView(context.action("WebView 设置", quiet = true, click = onWebViewSettings),
            LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL })
        column.addView(context.label("Shiori ${BuildConfig.VERSION_NAME}", 12f, R.color.shiori_muted).apply { gravity = Gravity.CENTER })
        showError(null)
    }

    fun showError(error: String?) {
        message.visibility = if (error.isNullOrBlank()) View.GONE else View.VISIBLE
        message.text = error
    }

    private fun row(top: Int, full: Boolean = true) = LinearLayout.LayoutParams(if (full) -1 else -2, -2).apply {
        topMargin = context.dp(top)
    }

    companion object {
        /** Remains available even when the candidate WebView is offline or awaiting a device name. */
        fun cancelBar(context: Context, origin: String, cancel: () -> Unit) = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(context.dp(8), 0, context.dp(16), 0)
            setBackgroundColor(context.getColor(R.color.shiori_canvas))
            addView(context.action("取消登录", quiet = true, click = cancel))
            addView(context.label(origin, 13f, R.color.shiori_muted).apply {
                setSingleLine(true); ellipsize = TextUtils.TruncateAt.MIDDLE; gravity = Gravity.END
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
    }
}

private fun Context.dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

private fun Context.surface(fill: Int, radius: Int, stroke: Int? = null) = GradientDrawable().apply {
    setColor(getColor(fill))
    cornerRadius = dp(radius).toFloat()
    stroke?.let { setStroke(dp(1), getColor(it)) }
}

private fun Context.label(value: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
    text = value; textSize = size; setTextColor(getColor(color))
    if (bold) setTypeface(typeface, Typeface.BOLD)
}

private fun Context.action(label: String, primary: Boolean = false, quiet: Boolean = false, click: () -> Unit) = Button(this).apply {
    text = label; isAllCaps = false; textSize = 15f
    setTextColor(getColor(if (primary) R.color.shiori_paper else R.color.shiori_accent))
    setTypeface(typeface, Typeface.BOLD)
    val fill = when { primary -> R.color.shiori_accent; quiet -> android.R.color.transparent; else -> R.color.shiori_accent_soft }
    backgroundTintList = null
    background = RippleDrawable(ColorStateList.valueOf(getColor(R.color.shiori_line)), surface(fill, 14), null)
    stateListAnimator = null
    minHeight = dp(48); minWidth = dp(48)
    setPadding(dp(12), dp(8), dp(12), dp(8))
    setOnClickListener { click() }
}
