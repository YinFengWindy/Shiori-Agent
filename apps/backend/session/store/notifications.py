"""Durable session lifetimes, notification windows and shared read receipts."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable, Collection
from typing import Any

_PAGE_SIZE = 32
_SCAN_LIMIT = 128
# Avoid decoding tool results or merging untrusted extra keys into row identity.
_COLUMNS = "id, seq, role, content, thread_id, delivery_status, media, extra"
_HEADS = """
    SELECT s.key AS session_key, n.generation, n.read_through_seq,
           s.next_seq - 1 AS head_seq, COALESCE(r.revision, 0) AS revision
    FROM sessions s
    LEFT JOIN notification_state n ON n.session_key = s.key
    LEFT JOIN session_revisions r ON r.session_key = s.key
"""


def ensure_notification_schema(conn: sqlite3.Connection) -> None:
    """Backfill old sessions and bind state to row lifetime, not message edits."""
    conn.execute("""CREATE TABLE IF NOT EXISTS notification_state (
        session_key TEXT PRIMARY KEY, generation TEXT NOT NULL,
        read_through_seq INTEGER NOT NULL DEFAULT -1)""")
    conn.execute("""INSERT INTO notification_state(session_key, generation)
        SELECT key, lower(hex(randomblob(16))) FROM sessions s
        WHERE NOT EXISTS (
            SELECT 1 FROM notification_state WHERE session_key = s.key
        )""")
    conn.execute("""CREATE TRIGGER IF NOT EXISTS notification_session_created
        AFTER INSERT ON sessions BEGIN
        INSERT INTO notification_state(session_key, generation)
        VALUES(new.key, lower(hex(randomblob(16))));
        END""")
    conn.execute("""CREATE TRIGGER IF NOT EXISTS notification_session_deleted
        AFTER DELETE ON sessions BEGIN
        DELETE FROM notification_state WHERE session_key = old.key;
        END""")


def _message(row: sqlite3.Row) -> dict[str, Any]:
    extra = json.loads(row["extra"] or "{}")
    return {
        "id": row["id"],
        "seq": row["seq"],
        "role": row["role"],
        "content": row["content"] or "",
        "thread_id": row["thread_id"],
        "delivery_status": row["delivery_status"],
        "media": json.loads(row["media"] or "[]"),
        "metadata": extra.get("metadata") or {},
        "streaming": extra.get("streaming"),
        "imported": extra.get("imported"),
    }


def _head(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None or not row["generation"]:
        raise ValueError("会话通知状态不可用，请重新同步")
    return dict(row)


class _NotificationMixin:
    def notification_heads(self, session_keys: Collection[str]) -> list[dict[str, Any]]:
        """One SQLite snapshot, including empty sessions and holes left by undo."""
        with self._lock:
            return [
                _head(row)
                for row in self._conn.execute(_HEADS + " ORDER BY s.key")
                if row["session_key"] in session_keys
            ]

    def _notification_head(self, session_key: str) -> dict[str, Any]:
        return _head(
            self._conn.execute(_HEADS + " WHERE s.key = ?", (session_key,)).fetchone()
        )

    def notification_page(
        self,
        session_key: str,
        *,
        generation: str,
        after_seq: int,
        through_seq: int,
        active_ids: list[str],
        project: Callable[[dict[str, Any]], dict[str, Any] | None],
    ) -> dict[str, Any]:
        """Scan a bounded committed window and refresh unread alerts in that snapshot."""
        if not -1 <= after_seq <= through_seq or len(active_ids) > _PAGE_SIZE:
            raise ValueError("通知范围无效")
        with self.transaction():
            head = self._notification_head(session_key)
            if head["generation"] != generation or through_seq > head["head_seq"]:
                raise ValueError("会话通知快照已过期，请重新同步")
            read = head["read_through_seq"]
            items = []
            scanned = through_seq
            rows = self._conn.execute(
                f"SELECT {_COLUMNS} FROM messages WHERE session_key = ? "
                "AND role = 'assistant' AND seq > ? AND seq <= ? ORDER BY seq LIMIT ?",
                (session_key, max(after_seq, read), through_seq, _SCAN_LIMIT + 1),
            )
            for index, row in enumerate(rows):
                # A lookahead proves exhaustion even on an exactly full final page.
                # Never skip the first unexamined row, including across sparse seqs.
                if index == _SCAN_LIMIT or len(items) == _PAGE_SIZE:
                    scanned = row["seq"] - 1
                    break
                if (item := project(_message(row))) is not None:
                    items.append(item)

            active = []
            if active_ids:
                # Click validation can request no scan at all. Only the live
                # session and read position, not the device cursor, limit it.
                placeholders = ",".join("?" for _ in active_ids)
                rows = self._conn.execute(
                    f"SELECT {_COLUMNS} FROM messages WHERE session_key = ? "
                    "AND role = 'assistant' AND seq > ? "
                    f"AND id IN ({placeholders}) ORDER BY seq",
                    (session_key, read, *active_ids),
                )
                for row in rows:
                    if (item := project(_message(row))) is not None:
                        active.append(item)
            return {
                "items": items,
                "active": active,
                "scanned_through": scanned,
                "read_through_seq": read,
            }

    def advance_notification_read(
        self,
        session_key: str,
        *,
        message_id: str,
        timestamp: str,
        visible: Callable[[dict[str, Any]], bool],
    ) -> tuple[dict[str, Any], bool]:
        """Validate the rendered row and advance once, even across runtime owners."""
        with self.transaction():
            head = self._notification_head(session_key)
            row = self._conn.execute(
                f"""SELECT {_COLUMNS}, s.created_at FROM messages
                    JOIN sessions s ON s.key = messages.session_key
                    WHERE session_key = ? AND id = ? AND ts = ?""",
                (session_key, message_id, timestamp),
            ).fetchone()
            if row is None or not visible(_message(row)):
                raise ValueError("消息不存在或不属于当前可见会话")
            read = head["read_through_seq"]
            advanced = row["seq"] > read
            if advanced:
                read = row["seq"]
                self._conn.execute(
                    "UPDATE notification_state SET read_through_seq = ? WHERE session_key = ?",
                    (read, session_key),
                )
            return {
                "session_key": session_key,
                "generation": head["generation"],
                "created_at": row["created_at"],
                "read_through_seq": read,
            }, advanced
