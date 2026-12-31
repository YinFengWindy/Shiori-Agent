"""Session notification state survives migrations, gaps and concurrent owners."""

import sqlite3

import pytest

from session.store import SessionStore

KEY = "role:mira"


def test_generation_and_read_survive_backfill_rewrite_and_restart_not_recreation(
    tmp_path,
):
    db = tmp_path / "sessions.db"
    with sqlite3.connect(db) as conn:
        conn.execute("""CREATE TABLE sessions (
            key TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT,
            last_consolidated INTEGER DEFAULT 0, last_user_at TEXT,
            last_proactive_at TEXT, next_seq INTEGER DEFAULT 0,
            maintenance_progress TEXT, user_cursor INTEGER, external_cursor INTEGER,
            metadata TEXT)""")
        conn.execute("INSERT INTO sessions(key) VALUES (?)", (KEY,))
    store = SessionStore(db)
    [empty] = store.notification_heads({KEY})
    assert empty["generation"] and empty["head_seq"] == empty["read_through_seq"] == -1
    row = store.insert_message(KEY, seq=0, role="assistant", content="first", ts="one")
    state, advanced = store.advance_notification_read(
        KEY, message_id=row["id"], timestamp="one", visible=lambda _: True
    )
    assert advanced and state["read_through_seq"] == 0
    [before] = store.notification_heads({KEY})
    store.replace_session_messages(
        KEY,
        rows=[{**row, "content": "corrected", "ts": "one"}],
        updated_at="two",
        next_seq=1,
        last_consolidated=0,
        context_cursors=None,
    )
    store.close()
    store = SessionStore(db)
    [rewritten] = store.notification_heads({KEY})
    assert rewritten["generation"] == empty["generation"]
    assert rewritten["revision"] > before["revision"]
    assert rewritten["head_seq"] == rewritten["read_through_seq"] == 0
    assert store.delete_sessions_batch([KEY], cascade=True) == 1
    store.create_session(key=KEY)
    [new] = store.notification_heads({KEY})
    assert new["generation"] != rewritten["generation"]
    assert new["head_seq"] == new["read_through_seq"] == -1
    with pytest.raises(ValueError):
        store.notification_page(
            KEY,
            generation=rewritten["generation"],
            after_seq=-1,
            through_seq=-1,
            active_ids=[row["id"]],
            project=lambda item: item,
        )
    store.close()


def test_sparse_bounded_scan_never_crosses_the_snapshot_or_skips_an_unexamined_row(
    tmp_path,
):
    store = SessionStore(tmp_path / "sessions.db")
    store.create_session(key=KEY)
    with store.transaction():
        for seq in range(0, 400, 2):
            store.insert_message(
                KEY,
                seq=seq,
                role="assistant",
                content="hidden" if seq < 260 else "ok",
                ts=str(seq),
                commit=False,
            )
    [head] = store.notification_heads({KEY})
    assert head["head_seq"] == 398
    store.delete_message(f"{KEY}:398")
    store.insert_message(KEY, seq=400, role="assistant", content="later", ts="new")
    cursor = -1
    seen = []
    while cursor < head["head_seq"]:
        page = store.notification_page(
            KEY,
            generation=head["generation"],
            after_seq=cursor,
            through_seq=head["head_seq"],
            active_ids=[],
            project=lambda item: item if item["content"] != "hidden" else None,
        )
        assert len(page["items"]) <= 32 and page["active"] == []
        assert cursor < page["scanned_through"] <= 398
        cursor = page["scanned_through"]
        seen.extend(item["seq"] for item in page["items"])
    assert seen == list(range(260, 398, 2))
    assert store.notification_heads({KEY})[0]["head_seq"] == 400
    store.close()


def test_rolled_back_commit_is_invisible_and_an_older_reader_cannot_regress_state(
    tmp_path,
):
    db = tmp_path / "sessions.db"
    first = SessionStore(db)
    second = SessionStore(db)
    first.create_session(key=KEY)
    for seq in (0, 7):
        first.insert_message(KEY, role="user", content="seen", ts=str(seq), seq=seq)
    before = second.notification_heads({KEY})
    with pytest.raises(RuntimeError):
        with first.transaction():
            first.insert_message(
                KEY, role="assistant", content="draft", ts="new", seq=8, commit=False
            )
            assert second.notification_heads({KEY}) == before
            raise RuntimeError("rollback")
    assert first.notification_heads({KEY}) == before
    latest, advanced = second.advance_notification_read(
        KEY, message_id=f"{KEY}:7", timestamp="7", visible=lambda _: True
    )
    assert advanced
    stale, advanced = first.advance_notification_read(
        KEY, message_id=f"{KEY}:0", timestamp="0", visible=lambda _: True
    )
    assert not advanced and stale == latest and stale["read_through_seq"] == 7
    first.close()
    second.close()
