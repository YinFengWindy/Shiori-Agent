package online.windchant.shiori

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import androidx.core.graphics.createBitmap
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dispatcher
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Fetch with the verified socket's grant, never WebView cookies from another profile or a redirect. */
internal class NotificationResources(
    private val owner: CompanionTarget,
    private val cookie: String,
    private val client: OkHttpClient = media,
) {
    private companion object {
        // Do not queue the session health check behind large replay downloads or decode an entire backlog at once.
        val media = CompanionLink.http.newBuilder().dispatcher(Dispatcher().apply { maxRequests = 2 }).build()
    }

    /** A CG never uses the original asset route, including on retry or an older server. */
    fun fetch(
        resource: NotificationResource, unlocked: () -> Boolean, revoked: () -> Unit,
        complete: (bytes: ByteArray?, retryable: Boolean) -> Unit,
    ): Call {
        val limit = if (resource.thumbnail) 256L * 1024 else 4L * 1024 * 1024
        val url = owner.origin.toHttpUrl().newBuilder()
            .addPathSegment("api")
            .addPathSegment(if (resource.thumbnail) "notification-thumbnails" else "resources")
            .addPathSegment(resource.id)
            .apply { if (resource.thumbnail) addQueryParameter("version", resource.version) }
            .build()
        val request = Request.Builder().url(url)
            .header("Origin", owner.origin).header("Cookie", cookie).build()
        val call = client.newCall(request)
        call.timeout().timeout(18, TimeUnit.SECONDS)
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                // OkHttp also marks timed-out calls cancelled. Explicit cancellation is
                // fenced by the card epoch, so always settle the live request slot.
                complete(null, true)
            }

            override fun onResponse(call: Call, response: Response) {
                val bytes = try {
                    response.use {
                        if (it.code == 401) {
                            if (!call.isCanceled()) revoked()
                            return
                        }
                        val body = it.body ?: return@use null
                        if (it.code != 200 || body.contentType()?.type != "image" || body.contentLength() > limit ||
                            !unlocked()) return@use null
                        // Bound decoded bytes even if the server streams without Content-Length.
                        val source = body.source()
                        if (source.request(limit + 1)) null else source.readByteArray()
                    }
                } catch (_: IOException) {
                    complete(null, true)
                    return
                }
                val transient = response.code == 408 || response.code == 429 || response.code in 500..599
                complete(bytes?.takeIf { unlocked() }, transient)
            }
        })
        return call
    }
}

/** One in-flight download per card slot. Only a later authorized sync can retry a transient failure. */
internal class NotificationDownload {
    private var call: Call? = null
    private var retryAt = 0L

    fun start(now: Long, fetch: () -> Call) {
        if (call == null && now >= retryAt) call = fetch()
    }

    fun finish(now: Long, retryable: Boolean) {
        call = null
        retryAt = if (retryable) now + 15000L else Long.MAX_VALUE
    }

    fun cancel() {
        call?.cancel()
        call = null
        retryAt = 0L
    }
}

/** Decode a single bounded frame in memory. The avatar and CG occupy different RemoteViews slots. */
internal fun notificationBitmap(bytes: ByteArray, avatar: Boolean): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true; inSampleSize = 1 }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    val width = options.outWidth
    val height = options.outHeight
    if (width !in 1..16384 || height !in 1..16384 || width.toLong() * height > 64_000_000) return null
    val maxSide = if (avatar) 160 else 640
    while (maxOf(width, height) / options.inSampleSize > maxSide * 2) options.inSampleSize *= 2
    options.inJustDecodeBounds = false
    val source = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
    val w = if (avatar) 128 else 600
    val h = if (avatar) 128 else 326
    val scale = maxOf(w.toFloat() / source.width, h.toFloat() / source.height)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
        shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
            setLocalMatrix(Matrix().apply {
                setScale(scale, scale)
                postTranslate((w - source.width * scale) / 2, (h - source.height * scale) / 2)
            })
        }
    }
    val result = createBitmap(w, h)
    val radius = if (avatar) w / 2f else 20f
    Canvas(result).drawRoundRect(0f, 0f, w.toFloat(), h.toFloat(), radius, radius, paint)
    source.recycle()
    return result
}
