package online.windchant.shiori

import android.app.Activity
import android.app.PendingIntent
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.util.Base64
import android.util.Base64InputStream
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.Executors

/** Scoped cache, system save picker and system share sheet; never arbitrary device paths. */
class FileTransfers(private val activity: MainActivity) {
    private data class Transfer(val token: String, val requestCode: Int, val generation: Int, val file: File, val name: String, val mime: String, val share: Boolean, val reply: NativeReply)
    private val worker = Executors.newSingleThreadExecutor()
    private var pending: Transfer? = null
    private var preparing = false
    @Volatile private var lifetime = 0

    init {
        // Old shared files may still be open by another app; retain them for a day.
        listOf("shared", "transfers").forEach { dir ->
            File(activity.cacheDir, dir).listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 24 * 60 * 60 * 1000L }
                ?.forEach { file -> if (file.isFile) file.delete() }
        }
    }

    fun prepare(payload: JSONObject, share: Boolean, reply: NativeReply) {
        check(pending == null && !preparing) { "请先完成当前文件操作。" }
        val name = FilePayloadPolicy.filename(payload.getString("name"))
        val mime = FilePayloadPolicy.mime(payload.getString("mime"))
        val encoded = payload.getString("base64")
        val expectedLength = FilePayloadPolicy.decodedLength(encoded)
        val requestCode = activity.reserveSystemRequestCode()
        preparing = true
        val generation = lifetime
        worker.execute {
            var file: File? = null
            try {
                val directory = File(activity.cacheDir, if (share) "shared" else "transfers")
                check(directory.isDirectory || directory.mkdirs())
                file = File(directory, UUID.randomUUID().toString())
                Base64InputStream(AsciiStringStream(encoded), Base64.DEFAULT).use { input ->
                    file.outputStream().use { output ->
                        val buffer = ByteArray(65536)
                        var total = 0L
                        while (true) {
                            if (generation != lifetime) throw CancelledTransfer()
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            check(total <= FilePayloadPolicy.MAX_BYTES)
                            output.write(buffer, 0, count)
                        }
                        check(total == expectedLength)
                    }
                }
                val ready = Transfer(UUID.randomUUID().toString(), requestCode, generation, file, name, mime, share, reply)
                activity.runOnUiThread {
                    if (generation != lifetime) { ready.file.delete(); return@runOnUiThread }
                    preparing = false
                    pending = ready
                    try { if (share) launchShare(ready) else launchSave(ready) }
                    catch (_: Exception) { finish(ready, null, "无法打开系统文件操作。") }
                }
            } catch (_: Exception) {
                file?.delete()
                activity.runOnUiThread {
                    if (generation == lifetime) { preparing = false; reply(null, "文件准备失败，请重试。") }
                }
            }
        }
    }

    private fun launchSave(transfer: Transfer) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(transfer.mime).putExtra(Intent.EXTRA_TITLE, transfer.name)
        activity.startActivityForResult(intent, transfer.requestCode)
    }

    private fun launchShare(transfer: Transfer) {
        val uri = FileProvider.getUriForFile(activity, "${BuildConfig.APPLICATION_ID}.files", transfer.file, transfer.name)
        val send = Intent(Intent.ACTION_SEND).setType(transfer.mime).putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newUri(activity.contentResolver, transfer.name, uri)
        val callback = Intent(activity, ShareTargetReceiver::class.java).putExtra("share_token", transfer.token)
        val selected = PendingIntent.getBroadcast(activity, 0, callback, PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_MUTABLE)
        ShareSelection.register(transfer.token) {
            activity.runOnUiThread { if (pending?.token == transfer.token) finish(transfer, "shared", null, retainFile = true) }
        }
        val chooser = Intent.createChooser(send, "分享文件", selected.intentSender)
            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(activity, MainActivity::class.java)))
        activity.startActivityForResult(chooser, transfer.requestCode)
    }

    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        val transfer = pending?.takeIf { it.requestCode == requestCode } ?: return false
        if (transfer.share) {
            // A selection broadcast can arrive just after the chooser closes.
            Handler(Looper.getMainLooper()).postDelayed({
                if (pending?.token == transfer.token) {
                    if (resultCode == Activity.RESULT_CANCELED) finish(transfer, "cancelled", null)
                    else finish(transfer, null, "无法确认系统分享结果。")
                }
            }, 500)
            return true
        }
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) { finish(transfer, "cancelled", null); return true }
        if (uri.scheme != "content") { finish(transfer, null, "系统未返回有效的保存位置。"); return true }
        worker.execute {
            val error = try {
                ensureCurrent(transfer)
                activity.contentResolver.openOutputStream(uri, "w").use { output ->
                    check(output != null)
                    transfer.file.inputStream().use { input ->
                        copyWhileAuthorized(input, output) { transfer.generation == lifetime }
                    }
                }
                ensureCurrent(transfer)
                null
            } catch (_: Exception) {
                // ACTION_CREATE_DOCUMENT creates a new document. Remove only this
                // request's incomplete output when copying fails or authorization ends.
                val removed = try { DocumentsContract.deleteDocument(activity.contentResolver, uri) } catch (_: Exception) { false }
                if (removed) "文件保存已中止，请重新选择保存位置。" else "文件保存未完成，系统可能保留了不完整文件。"
            }
            activity.runOnUiThread {
                if (pending?.token == transfer.token) finish(transfer, if (error == null) "saved" else null, error)
                else transfer.file.delete()
            }
        }
        return true
    }

    private fun ensureCurrent(transfer: Transfer) {
        if (transfer.generation != lifetime) throw CancelledTransfer()
    }

    private fun finish(transfer: Transfer, status: String?, error: String?, retainFile: Boolean = false) {
        if (pending?.token != transfer.token) return
        pending = null
        ShareSelection.remove(transfer.token)
        if (!retainFile) transfer.file.delete()
        transfer.reply(status?.let { JSONObject().put("status", it) }, error)
    }

    /** A new instance cannot receive an old document's operation result. */
    fun cancelForConnection() {
        lifetime++
        preparing = false
        pending?.let { transfer ->
            ShareSelection.remove(transfer.token)
            if (transfer.share) {
                val uri = FileProvider.getUriForFile(activity, "${BuildConfig.APPLICATION_ID}.files", transfer.file, transfer.name)
                activity.revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            transfer.file.delete()
        }
        pending = null
    }

    fun close() { cancelForConnection(); worker.shutdown() }
}

private class CancelledTransfer : RuntimeException()

/** Streams ASCII base64 without allocating a second 89 MiB encoded byte array. */
private class AsciiStringStream(private val source: String) : InputStream() {
    private var offset = 0
    override fun read(): Int = if (offset == source.length) -1 else source[offset++].code
    override fun read(buffer: ByteArray, start: Int, length: Int): Int {
        if (length == 0) return 0
        if (offset == source.length) return -1
        val count = minOf(length, source.length - offset)
        repeat(count) { buffer[start + it] = source[offset++].code.toByte() }
        return count
    }
}
