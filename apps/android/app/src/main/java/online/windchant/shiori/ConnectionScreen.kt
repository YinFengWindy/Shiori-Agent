package online.windchant.shiori

import android.content.ClipboardManager
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.widget.doAfterTextChanged
import kotlin.math.roundToInt

/** Offline login entry, available before a trusted instance or working WebView exists. */
internal class ConnectionScreen(
    context: Context,
    selectedOrigin: String,
    onConnect: (String) -> Unit,
    onScan: () -> Unit,
    onWebViewSettings: () -> Unit,
    onBack: () -> Unit,
    onCancel: (() -> Unit)?,
) : ScrollView(context) {
    private val message = context.label("", 14f, R.color.shiori_error)
    private val webViewSettings = context.action("打开 WebView 设置", quiet = true, click = onWebViewSettings)
    private val methods = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val manual = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val title = context.label("连接 Shiori", 24f, R.color.shiori_ink, bold = true)
    private val alternate = context.action("使用配对链接或地址", quiet = true) { showManual(true) }
    private val back = context.action("返回登录方式", quiet = true, click = onBack)
    private val address = EditText(context)

    init {
        isFillViewport = true
        setBackgroundColor(context.getColor(R.color.shiori_paper))
        val column = object : LinearLayout(context) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val width = MeasureSpec.getSize(widthMeasureSpec).coerceAtMost(context.dp(480))
                super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            isFocusableInTouchMode = true
            setPadding(context.dp(20), context.dp(12), context.dp(20), context.dp(24))
        }
        addView(column, FrameLayout.LayoutParams(-1, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
        val header = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = context.dp(50)
            addView(title, LinearLayout.LayoutParams(0, -2, 1f))
            addView(ImageView(context).apply {
                setImageResource(R.drawable.mobile_chat)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, LinearLayout.LayoutParams(context.dp(44), context.dp(44)))
        }
        column.addView(header)
        column.addView(methods, row(20))
        methods.addView(context.label("在电脑端打开「设置 → 手机连接」，生成配对二维码。", 15f, R.color.shiori_ink))
        methods.addView(context.action("扫描配对二维码", click = onScan), row(20))
        methods.addView(alternate, row(12))
        if (onCancel != null) methods.addView(context.action("返回原连接", quiet = true, click = onCancel), row(0))

        column.addView(manual, row(20))
        manual.addView(context.label("配对链接或 HTTPS 地址", 15f, R.color.shiori_ink, bold = true).apply {
            address.id = View.generateViewId(); labelFor = address.id
        })
        address.apply {
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            isSaveEnabled = false
            setText(selectedOrigin); setSelection(length())
            hint = "https://…"; textSize = 16f
            setTextColor(context.getColor(R.color.shiori_ink)); setHintTextColor(context.getColor(R.color.shiori_muted))
            minHeight = context.dp(48)
            setPadding(context.dp(14), context.dp(10), context.dp(14), context.dp(10))
            background = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), context.surface(R.color.shiori_paper, 15, R.color.shiori_accent))
                addState(intArrayOf(), context.surface(R.color.shiori_paper, 15, R.color.shiori_ink))
            }
            setOnEditorActionListener { _, action, _ ->
                if (action != EditorInfo.IME_ACTION_GO) false else {
                    if (!text.isNullOrBlank()) onConnect(text.toString())
                    true
                }
            }
        }
        manual.addView(address, row(8))
        manual.addView(context.action("从剪贴板粘贴", quiet = true) {
            val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
            val value = if (clip != null && clip.itemCount > 0) clip.getItemAt(0).text?.toString() else null
            if (value.isNullOrBlank() || value.length > 4096) showError("剪贴板中没有可用的配对链接。")
            else { address.setText(value); address.setSelection(address.length()) }
        }, row(0))
        val submit = context.action("确认电脑地址") { onConnect(address.text.toString()) }
        fun updateSubmit() {
            submit.isEnabled = !address.text.isNullOrBlank()
            submit.alpha = if (submit.isEnabled) 1f else 0.5f
        }
        updateSubmit()
        address.doAfterTextChanged {
            updateSubmit()
            showError(null)
        }
        manual.addView(submit, row(10))
        manual.addView(back, row(12))
        column.addView(message.apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }, row(12))
        column.addView(webViewSettings, row(4))
        manual.visibility = View.GONE
        showError(null)
    }

    private fun showManual(open: Boolean) {
        methods.visibility = if (open) View.GONE else View.VISIBLE
        manual.visibility = if (open) View.VISIBLE else View.GONE
        title.text = if (open) "使用链接或地址" else "连接 Shiori"
        showError(null)
        if (open) address.requestFocus() else {
            context.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(windowToken, 0)
            alternate.requestFocus()
        }
        scrollTo(0, 0)
    }

    /** Both the visible return action and system Back unwind manual entry first. */
    fun backToMethods(): Boolean {
        if (manual.visibility != View.VISIBLE) return false
        showManual(false)
        return true
    }

    fun showError(error: String?, needsWebViewUpdate: Boolean = false) {
        message.visibility = if (error.isNullOrBlank()) View.GONE else View.VISIBLE
        message.text = error
        webViewSettings.visibility = if (needsWebViewUpdate) View.VISIBLE else View.GONE
        if (!error.isNullOrBlank()) message.post { smoothScrollTo(0, message.bottom - height + paddingBottom) }
    }

    private fun row(top: Int) = LinearLayout.LayoutParams(-1, -2).apply { topMargin = context.dp(top) }

    companion object {
        /** Stays available even while the candidate WebView has no network. */
        fun cancelBar(context: Context, origin: String, hasPrevious: Boolean, cancel: () -> Unit) = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(context.dp(8), 0, context.dp(16), 0)
            setBackgroundColor(context.getColor(R.color.shiori_paper))
            addView(context.action(if (hasPrevious) "返回原连接" else "返回登录方式", quiet = true, click = cancel))
            addView(context.label(origin, 13f, R.color.shiori_muted).apply {
                setSingleLine(true); ellipsize = TextUtils.TruncateAt.MIDDLE; gravity = Gravity.END
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
    }
}

private fun Context.dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

private fun Context.surface(fill: Int, radius: Int, stroke: Int? = null) = GradientDrawable().apply {
    setColor(getColor(fill)); cornerRadius = dp(radius).toFloat()
    stroke?.let { setStroke(dp(2), getColor(it)) }
}

private fun Context.label(value: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
    text = value; textSize = size; setTextColor(getColor(color))
    if (bold) setTypeface(typeface, Typeface.BOLD)
}

private fun Context.action(label: String, quiet: Boolean = false, click: () -> Unit) = Button(this).apply {
    text = label; isAllCaps = false; textSize = 15f
    setTextColor(getColor(if (quiet) R.color.shiori_ink else R.color.shiori_paper))
    setTypeface(typeface, Typeface.BOLD)
    backgroundTintList = null
    val face = if (quiet) surface(android.R.color.transparent, 15) else LayerDrawable(arrayOf(
        surface(R.color.shiori_accent_soft, 15), surface(R.color.shiori_accent, 15, R.color.shiori_ink)
    )).apply {
        setLayerInset(0, dp(3), dp(4), 0, 0)
        setLayerInset(1, 0, 0, dp(3), dp(4))
    }
    background = RippleDrawable(ColorStateList.valueOf(getColor(R.color.shiori_line)), face, null)
    stateListAnimator = null
    minHeight = dp(48); minWidth = dp(48)
    setPadding(dp(12), dp(8), dp(12), dp(8))
    setOnClickListener { click() }
}
