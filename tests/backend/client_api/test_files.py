"""Actual preparation and dispatcher persistence keep history independent of staging."""

import asyncio
import json
from pathlib import Path

import pytest

from client_api.caller import ClientCaller
from client_api.gateway import RemoteGateway
from client_api.resources import ClientResources
from tests.backend.client_api.test_gateway import create_role, call
from tests.backend.client_api.test_uploads import chunks


async def test_native_and_phone_text_files_share_admission_and_survive_staging_cleanup(
    local_bridge, monkeypatch
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def completed(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", completed)
    gateway = RemoteGateway(local_bridge, service.workspace)
    native = (
        service.workspace / "private_runtime" / "imports" / "client-files" / "notes.txt"
    )
    native.parent.mkdir(parents=True)
    native.write_text("persisted native text", encoding="utf-8")
    result = await local_bridge.invoke(
        {
            "id": "prepare",
            "method": "files.importLocal",
            "payload": {
                "source": str(native),
                "name": "notes.txt",
                "context": {"purpose": "chat", "roleId": "mira"},
            },
        },
        caller=ClientCaller.local_owner(),
    )
    assert result.error is None
    local_id = result.payload["attachment_id"]
    wrong = await call(gateway, "files.describe", {"attachment_ids": [local_id]})
    assert wrong["error"]
    sent = await local_bridge.invoke(
        {
            "id": "local-send",
            "method": "chat.send",
            "payload": {
                "role_id": "mira",
                "media": [local_id],
                "operation_id": "local-file",
            },
        },
        caller=ClientCaller.local_owner(),
    )
    assert sent.error is None
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    phone = await gateway.files.receive(
        chunks(b"persisted phone text"),
        scope="device:test-device",
        role_id="mira",
        purpose="chat",
        name="readme.md",
        content_type="",
        authorize=lambda: None,
    )
    sent_phone = await call(
        gateway,
        "chat.send",
        {
            "role_id": "mira",
            "media": [phone.attachment_id],
            "operation_id": "phone-file",
        },
    )
    assert sent_phone["error"] is None
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    for identifier in (local_id, phone.attachment_id):
        record_path = gateway.uploads._record_path(identifier)
        record = json.loads(record_path.read_text(encoding="utf-8"))
        record_path.write_text(
            json.dumps({**record, "created_at": 0}), encoding="utf-8"
        )
    gateway.uploads.cleanup()
    restored = ClientResources(
        service.workspace, service.role_store, service.session_manager._store
    )
    snapshot = await call(gateway, "session.sync", {"role_id": "mira"})
    assert snapshot["error"] is None
    rows = snapshot["payload"]["page"]["messages"]
    assert len(rows) == 2
    for row, expected in zip(rows, (b"persisted native text", b"persisted phone text")):
        item = row["media_items"][0]
        assert item["kind"] == "file" and item["availability"] == "available"
        assert item["url"].startswith("/api/resources/")
        assert str(service.workspace) not in json.dumps(item)
        local = restored.local(item["id"], "device:test-device")
        assert Path(local.path).read_bytes() == expected
        assert restored.describe(item["id"], "local").id == item["id"]
    retry = await call(
        gateway,
        "chat.send",
        {
            "role_id": "mira",
            "media": [phone.attachment_id],
            "operation_id": "phone-file",
        },
    )
    assert (
        retry["error"] is None
        and retry["payload"]["message"]["id"] == sent_phone["payload"]["message"]["id"]
    )
    assert service.session_manager._store.count_messages("role:mira") == 2


async def test_missing_media_positions_and_owner_removal_do_not_retarget_resources(
    local_bridge,
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    root = service.workspace / "imports"
    root.mkdir(exist_ok=True)
    missing, present = root / "lost.txt", root / "present.txt"
    present.write_text("only second", encoding="utf-8")
    session = service.session_manager.get_or_create("role:mira")
    session.add_message("user", "files", media=[str(missing), str(present)])
    service.session_manager.save(session)
    page = service.session_presenter.serialize_page(session)
    items = page["messages"][0]["media_items"]
    assert [(item["index"], item["availability"]) for item in items] == [
        (0, "missing"),
        (1, "available"),
    ]
    resources = local_bridge.files.resources
    with pytest.raises(ValueError):
        resources.local(items[1]["id"] + "tamper", "local")
    service.role_service.delete_role("mira")
    with pytest.raises(FileNotFoundError):
        resources.local(items[1]["id"], "local")


async def test_card_upload_and_native_resource_keep_existing_large_card_budget(
    local_bridge,
):
    await create_role(local_bridge)
    files = local_bridge.files
    body = b'{"name":"Card", "description":"role"}' + b" " * (33 * 1024 * 1024)
    card = await files.receive(
        chunks(body),
        scope="local",
        role_id="",
        purpose="role_card",
        name="card.json",
        content_type="",
        authorize=lambda: None,
    )
    local = files.resources.local(card.resource.id, "local")
    assert local.size_bytes == len(body) and local.read_limit_bytes == 50 * 1024 * 1024
    assert Path(local.path).read_bytes() == body
    with pytest.raises(ValueError, match="大小上限"):
        await files.receive(
            chunks(body),
            scope="local",
            role_id="mira",
            purpose="chat",
            name="message.txt",
            content_type="",
            authorize=lambda: None,
        )
    files.uploads.discard(card.attachment_id, device_id="local")
    assert not Path(local.path).exists()
