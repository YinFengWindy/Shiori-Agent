"""Durable chat acceptance and message revision facts in the session database."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ChatOperation:
    """Trusted acceptance identity, committed together with its user message."""

    scope: str
    operation_id: str
    fingerprint: str
    turn_id: str
    epoch: str


def ensure_recovery_schema(conn: sqlite3.Connection) -> None:
    """Install receipts and mutation clocks within the caller's DDL transaction."""
    conn.execute("""CREATE TABLE IF NOT EXISTS chat_operations (
        scope TEXT NOT NULL, operation_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL, session_key TEXT NOT NULL,
        message_id TEXT NOT NULL, turn_id TEXT NOT NULL,
        epoch TEXT NOT NULL, status TEXT NOT NULL,
        PRIMARY KEY (scope, operation_id))""")
    conn.execute("""CREATE INDEX IF NOT EXISTS chat_operations_turn
        ON chat_operations(session_key, turn_id)""")
    conn.execute("""CREATE TABLE IF NOT EXISTS session_revisions (
        session_key TEXT PRIMARY KEY, revision INTEGER NOT NULL)""")
    for action, row in (("INSERT", "new"), ("UPDATE", "new"), ("DELETE", "old")):
        conn.execute(f"""CREATE TRIGGER IF NOT EXISTS messages_revision_{action.lower()}
            AFTER {action} ON messages BEGIN
            INSERT INTO session_revisions(session_key, revision)
            VALUES ({row}.session_key, 1)
            ON CONFLICT(session_key) DO UPDATE SET revision = revision + 1;
            END""")
    conn.execute("""CREATE TRIGGER IF NOT EXISTS session_metadata_revision
        AFTER UPDATE OF metadata ON sessions
        WHEN new.metadata IS NOT old.metadata BEGIN
        INSERT INTO session_revisions(session_key, revision) VALUES(new.key, 1)
        ON CONFLICT(session_key) DO UPDATE SET revision = revision + 1;
        END""")
    conn.execute("""CREATE TRIGGER IF NOT EXISTS session_deleted_revision
        AFTER DELETE ON sessions BEGIN
        INSERT INTO session_revisions(session_key, revision) VALUES(old.key, 1)
        ON CONFLICT(session_key) DO UPDATE SET revision = revision + 1;
        END""")


class _RecoveryMixin:
    def session_revision(self, session_key: str) -> int:
        """Read a persistent mutation clock, including deletes and media changes."""
        with self._lock:
            row = self._conn.execute(
                "SELECT revision FROM session_revisions WHERE session_key = ?",
                (session_key,),
            ).fetchone()
        return int(row[0]) if row else 0

    def chat_operation(self, scope: str, operation_id: str) -> dict[str, Any] | None:
        """Read only a caller's receipt; receipts survive message undo/deletion."""
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM chat_operations WHERE scope = ? AND operation_id = ?",
                (scope, operation_id),
            ).fetchone()
        return dict(row) if row else None

    def accept_chat_operation(
        self, operation: ChatOperation, session_key: str, message_id: str
    ) -> None:
        """Insert inside the user-message transaction, never commit independently."""
        with self._lock:
            if not self._conn.in_transaction:
                raise RuntimeError("chat acceptance requires a message transaction")
            self._conn.execute(
                "INSERT INTO chat_operations VALUES (?, ?, ?, ?, ?, ?, ?, 'accepted')",
                (
                    operation.scope,
                    operation.operation_id,
                    operation.fingerprint,
                    session_key,
                    message_id,
                    operation.turn_id,
                    operation.epoch,
                ),
            )

    def finish_chat_operations(
        self, session_key: str, turn_id: str, status: str
    ) -> None:
        """Persist a terminal outcome without changing an earlier terminal receipt."""
        if status not in {"completed", "failed", "cancelled", "interrupted"}:
            raise ValueError("invalid chat operation outcome")
        with self._lock:
            self._conn.execute(
                "UPDATE chat_operations SET status = ? WHERE session_key = ? "
                "AND turn_id = ? AND status = 'accepted'",
                (status, session_key, turn_id),
            )
            self._conn.commit()

    def interrupt_chat_operation(self, operation: ChatOperation) -> None:
        """Mark only this acceptance failed when its post-commit start fails."""
        with self._lock:
            self._conn.execute(
                "UPDATE chat_operations SET status = 'interrupted' WHERE scope = ? "
                "AND operation_id = ? AND status = 'accepted'",
                (operation.scope, operation.operation_id),
            )
            self._conn.commit()
