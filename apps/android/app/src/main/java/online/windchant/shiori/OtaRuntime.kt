package online.windchant.shiori

import android.content.Context
import android.app.Application
import android.os.Handler
import android.os.Looper
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

/** Process-owned updater. It holds application context and immutable sources, never an Activity. */
class OtaRuntime private constructor(private val context: Application) {
    companion object {
        @Volatile private var instance: OtaRuntime? = null
        fun get(context: Context): OtaRuntime = instance ?: synchronized(this) {
            instance ?: OtaRuntime(context.applicationContext as Application).also { instance = it }
        }
    }

    val config = OtaConfig(BuildConfig.OTA_BASE_URL, BuildConfig.OTA_KEY_ID, BuildConfig.OTA_PUBLIC_KEY,
        BuildConfig.OTA_CHANNEL, BuildConfig.OTA_RUNTIME, BuildConfig.OTA_CLIENT_API,
        BuildConfig.OTA_STORAGE_EPOCH, BuildConfig.VERSION_CODE, BuildConfig.OTA_BUILD_SEQUENCE)
    private val executor = Executors.newSingleThreadExecutor { task -> Thread(task, "Shiori-OTA") }
    private val main = Handler(Looper.getMainLooper())
    private var store: OtaStore? = null
    @Volatile private var session: BundleSession? = null
    @Volatile private var automaticCheckSession: String? = null
    private var checking = false
    private var checkTask: OtaCheckTask? = null
    private val checkGeneration = AtomicLong()
    private val checkReplies = mutableListOf<(JSONObject) -> Unit>()
    @Volatile private var status = Status()

    private data class Status(
        val enabled: Boolean = true, val current: BundleDescriptor? = null,
        val staged: BundleDescriptor? = null, val phase: String = "idle", val error: String? = null,
        val trial: Boolean = false,
    )

    /** Snapshot is read on the UI thread without touching files or a mutable JSON object. */
    fun snapshot(ticket: OtaBootTicket?): JSONObject {
        val value = status
        val current = value.current ?: BundleDescriptor("embedded", "0".repeat(40), 0, true)
        return JSONObject().put("enabled", value.enabled).put("channel", config.channel)
            .put("runtime", config.runtime).put("clientApi", config.clientApi).put("storageEpoch", config.storageEpoch)
            .put("current", current.json()).put("staged", value.staged?.json() ?: JSONObject.NULL)
            .put("phase", value.phase).put("error", value.error ?: JSONObject.NULL)
            .put("bootToken", ticket?.token ?: JSONObject.NULL).put("trial", value.trial)
    }

    fun acquireSession(reply: (BundleSession?, String?) -> Unit) {
        session?.let { selected -> main.post { reply(selected, null) }; return }
        executor.execute {
            try {
                val owner = ensureStore()
                val selected = owner.beginSession()
                session = selected
                publish(if (owner.recoveryError != null) "rolled-back" else if (owner.stagedDescriptor() != null) "ready" else "idle", owner.recoveryError)
                main.post { reply(selected, null) }
            } catch (error: Exception) {
                publish("error", error.message ?: "无法读取客户端资源。")
                main.post { reply(null, status.error) }
            }
        }
    }

    fun endSession() {
        session = null
        val pending = synchronized(checkReplies) {
            checkGeneration.incrementAndGet()
            checking = false
            checkReplies.clear()
            checkTask.also { checkTask = null }
        }
        pending?.cancel()
        executor.execute { store?.endSession(); session = null; automaticCheckSession = null }
    }

    fun ready(ticket: OtaBootTicket, token: String, reply: (Boolean) -> Unit) {
        executor.execute {
            val accepted = try {
                ticket.ready(token) { store?.confirm(ticket.sessionId) == true }
            } catch (error: Exception) { publish("error", error.message ?: "无法保存客户端启动状态。"); false }
            if (accepted) publish(if (store?.stagedDescriptor() != null) "ready" else status.phase, status.error)
            main.post {
                reply(accepted)
                if (accepted) automaticCheck(ticket.sessionId)
            }
        }
    }

    /** A null replacement after accepted failure means recovery waits for the next launch. */
    fun failed(ticket: OtaBootTicket, token: String, reply: (Boolean, BundleSession?, String?) -> Unit) {
        executor.execute {
            var replacement: BundleSession? = null
            var failure: String? = null
            val accepted = try {
                ticket.fail(token) {
                    replacement = store?.fail(ticket.sessionId)
                    if (replacement != null) session = replacement
                }
            } catch (error: Exception) { failure = error.message ?: "客户端恢复失败，请重新安装 APK。"; true }
            if (accepted) publish("rolled-back", failure ?: store?.recoveryError)
            main.post { reply(accepted, replacement, failure) }
        }
    }

    /** Coalesces UI/automatic requests. A trial must finish before any network job starts. */
    fun check(reply: ((JSONObject) -> Unit)? = null) {
        val generation = synchronized(checkReplies) {
            if (reply != null) checkReplies.add(reply)
            if (checking) return
            checking = true
            checkGeneration.incrementAndGet()
        }
        executor.execute {
            try {
                if (generation != checkGeneration.get()) return@execute
                val owner = ensureStore()
                if (!owner.enabled || session?.confirmed != true) { finishCheck(generation); return@execute }
                publish("checking", null)
                val task = OtaCheckTask(config, owner.temporaryFile())
                synchronized(checkReplies) {
                    if (generation != checkGeneration.get()) { task.cancel(); return@execute }
                    checkTask = task
                }
                publish("downloading", null)
                task.start(alreadyPresent = { manifest ->
                    val current = status
                    listOfNotNull(current.current, current.staged).any { it.id == manifest.hash && it.sequence == manifest.sequence }
                }) { result ->
                    executor.execute completion@{
                        try {
                            if (generation != checkGeneration.get()) return@completion
                            val manifest = result.getOrThrow()
                            val committed = task.commit {
                                if (task.temporary.exists()) owner.stage(task.temporary, manifest) else owner.acceptOffer(manifest)
                            }
                            if (committed) publish(if (owner.stagedDescriptor() != null) "ready" else "idle", null)
                        } catch (error: Exception) { publish("error", error.message ?: "暂时无法检查客户端更新。") }
                        finally { task.temporary.delete(); finishCheck(generation) }
                    }
                }
            } catch (error: Exception) {
                publish("error", error.message ?: "暂时无法检查客户端更新。")
                finishCheck(generation)
            }
        }
    }

    private fun finishCheck(generation: Long) {
        val callbacks = synchronized(checkReplies) {
            if (generation != checkGeneration.get()) return
            checking = false; checkTask = null
            checkReplies.toList().also { checkReplies.clear() }
        }
        main.post { callbacks.forEach { it(snapshot(null)) } }
    }

    private fun automaticCheck(sessionId: String) {
        if (session?.id != sessionId) return
        if (automaticCheckSession == sessionId) return
        automaticCheckSession = sessionId
        check()
    }

    private fun publish(phase: String, error: String?) {
        status = Status(store?.enabled ?: false, session?.source?.descriptor, store?.stagedDescriptor(), phase, error,
            session?.let { it.trial && !it.confirmed } ?: false)
    }

    private fun ensureStore(): OtaStore {
        store?.let { return it }
        val revision = context.assets.open("client/bundle-info.json").use {
            OtaArchive.readBundleInfo(it.readBytes(), config)
        }
        context.assets.open("client/index.html").close()
        val embedded = object : BundleSource {
            override val descriptor = BundleDescriptor("embedded", revision, 0, true)
            override fun open(path: String): InputStream? = try { context.assets.open("client/$path") }
                catch (_: java.io.FileNotFoundException) { null }
        }
        val directory = File(context.noBackupFilesDir, "ota")
        directory.mkdirs()
        val atomic = AtomicFile(File(directory, "state.json"))
        val persistence = object : OtaStateFile {
            override fun read(): ByteArray? = if (atomic.baseFile.exists() || File(directory, "state.json.bak").exists()) atomic.readFully() else null
            override fun write(bytes: ByteArray) {
                val stream = atomic.startWrite()
                try { stream.write(bytes); atomic.finishWrite(stream) }
                catch (error: Exception) { atomic.failWrite(stream); throw error }
            }
        }
        return OtaStore(directory, config, embedded, persistence).also { store = it }
    }

}
