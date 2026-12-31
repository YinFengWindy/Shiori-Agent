"""Notification RPCs through real request admission, runtime routing and storage."""

import json
import sqlite3

import pytest

from agent.turns.turn_pushes import TurnPushDrafts
from client_api.access import RemoteAccessController
from client_api.caller import ClientCaller
from client_api.gateway import RemoteGateway
from conversation.service import desktop_thread_id
from shiori_sdk.channels.threads import network_thread_id
from shiori_sdk.core.schedule_host import scheduler_thread_id
from tests.backend.client_api.test_gateway import create_role

KEY = "role:mira"
SCOPE = {"role_id": "mira", "session_key": KEY}


def _request(method, **payload):
    return {"id": "request", "method": f"notifications.{method}", "payload": payload}


async def _local(bridge, method, **payload):
    result = await bridge.invoke(
        _request(method, **payload), caller=ClientCaller.local_owner()
    )
    assert result.error is None, result.error
    return result.payload


async def _head(bridge):
    snapshot = await _local(bridge, "sync")
    assert snapshot["instance_id"] == bridge.remote_access.status()["instance_id"]
    [head] = snapshot["sessions"]
    return head


def _page(head, *, after=-1, active=()):
    return {
        **SCOPE,
        "generation": head["generation"],
        "after_seq": after,
        "through_seq": head["head_seq"],
        "active_ids": list(active),
    }


@pytest.fixture
async def bridge(local_bridge):
    workspace = local_bridge.runtime.session_manager.workspace
    local_bridge.set_remote_access(RemoteAccessController(local_bridge, workspace))
    await create_role(local_bridge)
    return local_bridge


async def test_sync_and_page_require_owner_and_only_show_committed_main_chat(bridge):
    manager = bridge.runtime.session_manager
    session = manager.get_or_create(KEY)
    empty = await _head(bridge)
    assert empty["head_seq"] == empty["read_through_seq"] == -1
    for method, payload in (("sync", {}), ("page", _page(empty))):
        assert (await bridge.invoke(_request(method, **payload))).error is not None
    assert (
        await bridge.invoke(
            _request("sync", _instance_id="spoof"), caller=ClientCaller.local_owner()
        )
    ).error is not None
    session.add_message("assistant", "first", reasoning_content="secret")
    session.add_message("user", "hidden")
    session.add_message(
        "assistant",
        "hidden",
        metadata={"thread_id": network_thread_id("mira", "qq", "private")},
    )
    session.add_message("assistant", "hidden", thread_id=desktop_thread_id("other"))
    session.add_message("assistant", "hidden", metadata={"source": "history_import"})
    session.add_message("assistant", "hidden", streaming=True)
    session.add_message("assistant", "hidden", delivery_status="failed")
    session.add_message("assistant", "", tool_chain=[{"text": "hidden"}])
    session.add_message("tool", "hidden")
    session.add_message(
        "assistant", "scheduled", thread_id=scheduler_thread_id("mira", "daily")
    )
    session.add_message(
        "assistant", "you there?", proactive=True, thread_id=desktop_thread_id("mira")
    )
    manager.save(session)
    orphan = manager.get_or_create("role:orphan")
    orphan.add_message("assistant", "hidden")
    manager.save(orphan)
    session.add_message("assistant", "draft")
    head = await _head(bridge)
    assert head["generation"] == empty["generation"] and head["head_seq"] == 10
    page = await _local(bridge, "page", **_page(head))
    assert [(item["seq"], item["preview"]) for item in page["items"]] == [
        (0, "first"),
        (9, "scheduled"),
        (10, "you there?"),
    ]
    assert all(item["role_name"] == "Mira" for item in page["items"])
    assert "hidden" not in json.dumps(page) and "secret" not in json.dumps(page)
    for change in (
        {"generation": "expired"},
        {"generation": ""},
        {"session_key": orphan.key},
        {"role_id": "orphan", "session_key": orphan.key},
        {"through_seq": 11},
        {"active_ids": ["bogus"] * 33},
    ):
        result = await bridge.invoke(
            _request("page", **{**_page(head), **change}),
            caller=ClientCaller.local_owner(),
        )
        assert result.error is not None
    bridge.role_store.manifest_path.rename(manager.workspace / "unavailable.json")
    result = await bridge.invoke(_request("sync"), caller=ClientCaller.local_owner())
    assert result.error is not None


async def test_notification_queries_survive_reload_but_read_requires_admission(bridge):
    manager = bridge.runtime.session_manager
    message = manager._store.insert_message(
        KEY, seq=0, ts="saved", role="assistant", content="reply"
    )
    admission = bridge.service.app._generation_manager.admission
    admission.clear()
    try:
        head = await _head(bridge)
        page = await _local(bridge, "page", **_page(head))
        assert page["items"][0]["message_id"] == message["id"]
        denied = await bridge.invoke(
            _request("read", **SCOPE, message_id=message["id"], timestamp="saved"),
            caller=ClientCaller.local_owner(),
        )
        assert denied.error is not None and denied.error.code == "runtime_reloading"
    finally:
        admission.set()


async def test_visible_read_commits_before_broadcast_and_rejects_stale_or_hidden_targets(
    bridge,
):
    manager = bridge.runtime.session_manager
    session = manager.get_or_create(KEY)
    session.add_message("assistant", "first")
    session.add_message("user", "seen")
    session.add_message(
        "assistant", "private", thread_id=network_thread_id("mira", "qq", "private")
    )
    session.add_message("assistant", "new")
    manager.save(session)
    first, seen, private, new = session.messages
    head = await _head(bridge)
    observed = []
    other = []

    def observe(event):
        if event["method"] == "notifications.changed":
            with sqlite3.connect(manager.db_path) as conn:
                value = conn.execute(
                    "SELECT read_through_seq FROM notification_state WHERE session_key = ?",
                    (KEY,),
                ).fetchone()[0]
            observed.append((value, event["payload"]))

    bridge.service.add_event_listener(observe)
    bridge.service.add_event_listener(other.append)

    async def read(message, **patch):
        payload = {
            **SCOPE,
            "message_id": message["id"],
            "timestamp": message["timestamp"],
            **patch,
        }
        return await bridge.invoke(
            _request("read", **payload),
            caller=ClientCaller.paired_owner("phone", lambda: None),
        )

    assert (await read(private)).error.code == "invalid_request"
    assert (await read(new, timestamp="stale")).error.code == "invalid_request"
    assert (await read(new, session_key="role:other")).error.code == "invalid_request"
    assert (await read(new, message_id="deleted")).error.code == "invalid_request"
    assert (await read(new, role_id="absent")).error.code == "role_not_found"
    db = manager._store._conn
    db.execute("""CREATE TRIGGER fail_read BEFORE UPDATE ON notification_state BEGIN
        SELECT RAISE(ABORT, 'storage failure'); END""")
    assert (await read(new)).error.code == "internal_error"
    db.execute("DROP TRIGGER fail_read")
    assert not observed and (await _head(bridge))["read_through_seq"] == -1
    result = await read(seen)
    assert result.error is None
    state = {
        **SCOPE,
        "generation": head["generation"],
        "created_at": session.created_at.isoformat(),
        "read_through_seq": 1,
    }
    assert result.payload == state
    assert (await read(first)).payload == (await read(seen)).payload == state
    assert observed == [(1, state)]
    assert [e["payload"] for e in other if e["method"] == "notifications.changed"] == [
        state
    ]
    page = await _local(
        bridge, "page", **_page(head, active=[m["id"] for m in session.messages])
    )
    assert page["read_through_seq"] == 1 and page["items"] == page["active"]
    assert [item["message_id"] for item in page["items"]] == [new["id"]]
    click = await _local(
        bridge, "page", **_page({**head, "head_seq": -1}, active=[new["id"]])
    )
    assert click["items"] == [] and click["active"] == page["active"]
    assert (await read(new)).payload["read_through_seq"] == 3
    assert not (
        await _local(bridge, "page", **_page(head, after=3, active=[new["id"]]))
    )["active"]


async def test_cg_uses_trusted_provenance_and_reprojects_unread_resources_without_paths(
    bridge, tmp_path
):
    manager = bridge.runtime.session_manager
    image = tmp_path / "not-a-hint.png"
    image.write_bytes(b"first")
    bridge.role_store.update_role("mira", avatar_source=image)
    push = bridge.runtime.push_tool
    kwargs = dict(channel="desktop", chat_id=KEY, role_id="mira", push_proactive=False)
    drafts = TurnPushDrafts(KEY)
    with drafts.collect():
        await push.execute(**kwargs, image=str(image), push_scene_cg=True)
        assert (await _head(bridge))["head_seq"] == -1
    session = manager.get_or_create(KEY)
    await manager.append_messages(session, drafts.messages, pending_messages=True)
    await push.execute(**kwargs, image=str(image))
    await push.execute(**kwargs, image=str(image), push_scene_cg=True)
    session.add_message("assistant", "caption", media=[str(tmp_path / "missing.png")])
    session.add_message("assistant", r"see C:\secret\hidden.png")
    session.add_message("assistant", "Bearer abcdefghijklmnop")
    session.add_message("assistant", "x" * 250)
    manager.save(session)
    head = await _head(bridge)
    local = await _local(bridge, "page", **_page(head))
    items = local["items"]
    assert [item["kind"] for item in items[:4]] == ["cg", "image", "cg", "image"]
    assert items[3]["image"] is None and items[3]["preview"] == "caption"
    assert items[-1]["preview"] == "x" * 160
    for slot in ("avatar", "image"):
        assert items[0][slot]["url"].startswith("shiori-asset://resource/")
        assert "index" not in items[0][slot]
    remote = await RemoteGateway(bridge).invoke(
        _request("page", **_page(head)),
        caller=ClientCaller.paired_owner("phone", lambda: None),
    )
    assert remote["error"] is None
    for slot in ("avatar", "image"):
        resource = remote["payload"]["items"][0][slot]
        assert resource["url"] == "/api/resources/" + items[0][slot]["id"]
    for text in (str(tmp_path), "hidden.png", "abcdefghijklmnop", "secret"):
        assert text not in json.dumps(remote) and text not in json.dumps(local)
    ids = [item["message_id"] for item in items[:4]]
    store = manager._store
    replacement = tmp_path / "replacement.png"
    replacement.write_bytes(b"replaced image")
    store.replace_message_media(
        session_key=KEY,
        message_id=ids[0],
        media_index=0,
        expected_path=store.get_message(ids[0])["media"][0],
        new_path=str(replacement),
    )
    store.delete_message(ids[1])
    store.update_message(ids[2], thread_id=network_thread_id("mira", "qq", "private"))
    store.update_message(ids[3], content="edited")
    bridge.role_store.update_role("mira", name="New name")
    changed = await _head(bridge)
    assert (
        changed["revision"] > head["revision"]
        and changed["generation"] == head["generation"]
    )
    refresh = await _local(
        bridge, "page", **_page(head, after=head["head_seq"], active=ids)
    )
    assert not refresh["items"]
    cg, caption = refresh["active"]
    assert cg["message_id"] == ids[0] and cg["kind"] == "cg"
    assert cg["image"]["version"] != items[0]["image"]["version"]
    assert caption["preview"] == "edited" and caption["role_name"] == "New name"
