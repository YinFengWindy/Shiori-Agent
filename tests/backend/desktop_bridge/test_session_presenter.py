"""Navigation cannot attach a post-deletion revision to pre-deletion rows."""

import threading
import pytest
from conversation.service import ConversationService
from desktop_bridge.session_presenter import DesktopSessionPresenter
from session.manager import SessionManager


@pytest.mark.parametrize("read", ["around", "images"])
def test_navigation_snapshot_holds_concurrent_deletion_until_revision_is_read(
    tmp_path, monkeypatch, read
):
    manager = SessionManager(tmp_path)
    session = manager.get_or_create("role:mira")
    session.add_message("user", "visible", media=["missing.png"])
    manager.save(session)
    store = manager._store
    target = store.fetch_messages_page(session.key)["messages"][0]["id"]
    revision = store.session_revision(session.key)
    presenter = DesktopSessionPresenter(ConversationService(manager))
    method = "fetch_message_around" if read == "around" else "fetch_image_history"
    original = getattr(store, method)
    attempted = threading.Event()
    acquired_before_snapshot = []
    workers = []

    def delete():
        acquired = store._lock.acquire(blocking=False)
        acquired_before_snapshot.append(acquired)
        if acquired:
            try:
                store.delete_message(target)
            finally:
                store._lock.release()
            attempted.set()
        else:
            attempted.set()
            store.delete_message(target)

    def pause_after_rows(*args, **kwargs):
        rows = original(*args, **kwargs)
        worker = threading.Thread(target=delete)
        workers.append(worker)
        worker.start()
        assert attempted.wait(2)
        return rows

    monkeypatch.setattr(store, method, pause_after_rows)
    try:
        result = (
            presenter.serialize_around(target, session_key=session.key)
            if read == "around"
            else presenter.serialize_image_history(session.key)
        )
        for worker in workers:
            worker.join(2)
            assert not worker.is_alive()
        assert acquired_before_snapshot == [False]
        assert result["revision"] == revision
        assert store.session_revision(session.key) > result["revision"]
        assert store.get_message(target) is None
        if read == "around":
            assert result["around"]["messages"][0]["id"] == target
            assert result["around"]["total_count"] == 1
        else:
            assert result["media_items"][0]["message_id"] == target
    finally:
        for worker in workers:
            worker.join(2)
        store.close()
