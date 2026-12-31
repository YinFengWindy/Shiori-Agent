package online.windchant.shiori

import org.json.JSONObject

/** Native submission boundary. A failure must throw before the corresponding checkpoint is written. */
internal interface NotificationSink {
    fun posted(groups: Map<String, NotificationGroup>): Set<String>
    fun publish(group: NotificationGroup, items: List<NotificationItem>, fresh: Boolean)
    fun withdraw(role: String)
}

/**
 * Serial, snapshot-bounded pull. Group across sessions only after restoring per-generation active
 * rows and applying shared reads. The socket owns correlation; a lost socket discards this round.
 */
internal class NotificationConsumer(
    private val owner: CompanionTarget,
    private val since: Long,
    private var ledger: NotificationLedger?,
    private val sink: NotificationSink,
    private val viewing: (NotificationScope) -> Boolean,
    private val save: (NotificationLedger) -> Unit,
) {
    private var pending: NotificationRequest? = null
    private val pages = ArrayDeque<NotificationRequest.Page>()
    private var heads = emptyList<NotificationHead>()
    private val refreshed = mutableMapOf<NotificationKey, NotificationItem>()
    private val additions = mutableMapOf<String, ArrayDeque<NotificationItem>>()
    val busy get() = pending != null

    fun start(): NotificationRequest {
        check(!busy)
        pages.clear()
        refreshed.clear()
        additions.clear()
        return NotificationRequest.Sync().also { pending = it }
    }

    /** Never carry a page result into a newer snapshot. First enrollment still captures its original cut. */
    fun receive(body: JSONObject, invalidated: Boolean = false): NotificationRequest? {
        when (val request = checkNotNull(pending)) {
            is NotificationRequest.Sync -> sync(body)
            is NotificationRequest.Page -> page(request, body)
        }
        pending = if (invalidated) null else pages.removeFirstOrNull()
        if (!busy && !invalidated) reconcile()
        return pending
    }

    private fun sync(body: JSONObject) {
        require(body.opt("instance_id") == owner.instance)
        heads = body.rows("sessions").map(NotificationHead::parse)
        require(heads.distinctBy { it.scope.role to it.scope.session }.size == heads.size)
        val current = ledger
        if (current == null || current.since != since) {
            checkpoint(NotificationLedger(since, heads.associate { it.scope to it.through }))
            return
        }
        for (head in heads) {
            val scope = head.scope
            val active = current.groups[scope.role]?.keys.orEmpty().filter {
                it.scope == scope && it.seq > head.read && it.seq <= head.through
            }
            // A session born after enrollment starts at -1, including when its first row has seq 0.
            val after = maxOf(current.cursors[scope] ?: -1, head.read).coerceAtMost(head.through)
            if (after < head.through || active.isNotEmpty()) {
                pages.addLast(NotificationRequest.Page(head, after, active))
            }
        }
    }

    private fun page(request: NotificationRequest.Page, body: JSONObject) {
        val head = request.head
        val scope = head.scope
        val scanned = body.sequence("scanned_through")
        require(scanned in request.after..head.through && (scanned > request.after || scanned == head.through))
        val read = maxOf(head.read, body.sequence("read_through_seq"))
        val fresh = additions.getOrPut(scope.role) { ArrayDeque() }
        // A cross-device read may arrive between two pages of the same scan.
        refreshed.values.removeAll { it.key.scope == scope && it.key.seq <= read }
        fresh.removeAll { it.key.scope == scope && it.key.seq <= read }
        for (value in body.rows("active", NotificationGroup.LIMIT)) {
            val item = NotificationItem.parse(scope, value)
            // A rewrite can move an existing id to another sequence. It is still an edit, not a new alert.
            val previous = requireNotNull(request.active.singleOrNull { it.id == item.key.id })
            require(previous !in refreshed && item.key.seq <= head.through)
            if (item.key.seq > read) refreshed[previous] = item
        }
        var previous = request.after
        for (value in body.rows("items", NotificationGroup.LIMIT)) {
            val item = NotificationItem.parse(scope, value)
            require(item.key.seq > previous && item.key.seq <= scanned)
            previous = item.key.seq
            if (refreshed.values.any { it.key == item.key }) continue
            if (previous <= read || viewing(scope)) continue
            fresh.addLast(item)
            if (fresh.size > NotificationGroup.LIMIT) fresh.removeFirst()
        }
        if (scanned < head.through) pages.addFirst(NotificationRequest.Page(head, scanned, emptyList()))
    }

    private fun reconcile() {
        val current = checkNotNull(ledger)
        val posted = sink.posted(current.groups)
        val byRole = heads.groupBy { it.scope.role }
        val previousByRole = current.cursors.entries.groupBy { it.key.role }
        val roles = byRole.keys + current.groups.keys + previousByRole.keys
        for (role in roles) {
            val before = checkNotNull(ledger)
            // A swipe isn't a read. It does retire the local presentation, even after a restart.
            val old = before.groups[role]?.takeIf { role in posted }
            val active = old?.keys.orEmpty().mapNotNull(refreshed::get)
            val fresh = additions[role].orEmpty().filterNot { viewing(it.key.scope) }
            val combined = active + fresh
            val items = if (byRole[role]?.size == 1) combined.sortedBy { it.key.seq }.takeLast(NotificationGroup.LIMIT)
                else combined.takeLast(NotificationGroup.LIMIT)
            val group = if (items.isNotEmpty()) NotificationGroup.create(old, items) else null
            if (group != null) sink.publish(group, items, fresh.isNotEmpty())
            else if (role in before.groups) sink.withdraw(role)

            val cursors = byRole[role].orEmpty().associate { it.scope to it.through }
            val previous = previousByRole[role].orEmpty().associate { it.toPair() }
            if (previous != cursors || before.groups[role] != group) {
                checkpoint(before.copy(
                    cursors = before.cursors - previous.keys + cursors,
                    groups = if (group == null) before.groups - role else before.groups + (role to group),
                ))
            }
        }
        refreshed.clear()
        additions.clear()
    }

    private fun checkpoint(next: NotificationLedger) {
        save(next)
        ledger = next
    }
}
