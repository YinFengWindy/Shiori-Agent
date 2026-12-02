"""Role mutations share the authenticated dispatcher and actual persistence owners."""

import json
from pathlib import Path

from client_api.caller import ClientCaller
from client_api.gateway import RemoteGateway
from desktop_bridge.role_card_import_service import DesktopRoleCardImportService
from desktop_bridge.operation_context import caller_scope, prepared_files
from tests.backend.client_api.test_gateway import call, create_role
from tests.backend.client_api.test_uploads import chunks, image_bytes


async def test_role_draft_preparations_patch_updates_and_cross_client_events(
    local_bridge,
):
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    events = []

    async def observe(event):
        if event.get("method") == "roles.updated":
            events.append(event)

    local_bridge.service.add_event_listener(observe)
    files = local_bridge.files
    prepared = await files.receive(
        chunks(image_bytes()),
        scope="device:test-device",
        role_id="",
        role_draft_id="new-role",
        purpose="role_asset",
        name="avatar.png",
        content_type="image/png",
        authorize=lambda: None,
    )
    wrong = await call(
        gateway,
        "roles.create",
        {
            "role_id": "wrong-role",
            "name": "Role",
            "system_prompt": "role",
            "avatar_attachment_id": prepared.attachment_id,
        },
    )
    assert wrong["error"]["details"]["request_outcome"] == "rejected"
    payload = {
        "role_id": "new-role",
        "name": "Role",
        "system_prompt": "role",
        "avatar_attachment_id": prepared.attachment_id,
    }
    local_wrong = await local_bridge.invoke(
        {"id": "wrong-owner", "method": "roles.create", "payload": payload},
        caller=ClientCaller.local_owner(),
    )
    assert local_wrong.error is not None
    created = await call(gateway, "roles.create", payload)
    assert created["error"] is None
    role = created["payload"]["role"]
    assert role["avatar_resource"]["availability"] == "available"
    assert len(events) == 1
    duplicate = await call(gateway, "roles.create", payload)
    assert (
        duplicate["error"] is not None
        and len(local_bridge.role_store.list_roles()) == 1
    )
    one = await call(
        gateway,
        "roles.update",
        {
            "role_id": "new-role",
            "fields": {"profile": {"character": {"nickname": "remote"}}},
        },
    )
    two = await local_bridge.invoke(
        {
            "id": "native-edit",
            "method": "roles.update",
            "payload": {
                "role_id": "new-role",
                "fields": {"description": "local"},
                "runtime_patch": {"natural_chat_enabled": False},
            },
        },
        caller=ClientCaller.local_owner(),
    )
    assert one["error"] is None and two.error is None
    persisted = local_bridge.role_store.get_role("new-role")
    assert (
        persisted.profile.character.nickname == "remote"
        and persisted.description == "local"
    )
    assert persisted.runtime_config["natural_chat_enabled"] is False
    assert len(events) == 3
    forbidden = await call(
        gateway,
        "roles.updateLocal",
        {"update": {"role_id": "new-role"}, "runtime_set": {"x": True}},
    )
    assert forbidden["error"]["code"] == "forbidden"
    missing = await call(
        gateway,
        "roles.assets.update",
        {"role_id": "new-role", "avatar_asset_key": "assets/other/private.png"},
    )
    assert missing["error"] is not None
    added = await files.receive(
        chunks(image_bytes()),
        scope="device:test-device",
        role_id="new-role",
        purpose="role_asset",
        name="new.png",
        content_type="image/png",
        authorize=lambda: None,
    )
    result = await call(
        gateway,
        "roles.assets.add",
        {
            "role_id": "new-role",
            "source": {"kind": "prepared", "attachment_ids": [added.attachment_id]},
        },
    )
    assert (
        result["error"] is None
        and len(result["payload"]["role"]["illustration_resources"]) == 1
    )
    assert not files.uploads._inflight
    options = await call(gateway, "roles.modelOptions")
    assert options["error"] is None
    removed = await call(gateway, "roles.delete", {"role_id": "new-role"})
    assert removed["error"] is None and removed["payload"]["deleted_accounts"] == []
    assert len(events) == 5
    local_bridge.service.remove_event_listener(observe)


async def test_card_dispatcher_pin_survives_expiry_commit_and_other_generation_close(
    local_bridge,
):
    await create_role(local_bridge)
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    exported = await call(
        gateway, "roles.cardExport.preview", {"role_id": "mira", "format": "json"}
    )
    assert exported["error"] is None
    resource = exported["payload"]["resource"]
    descriptor = local_bridge.files.resources.local(
        resource["id"], "device:test-device"
    )
    data = Path(descriptor.path).read_bytes()
    assert descriptor.read_limit_bytes == 50 * 1024 * 1024
    files = local_bridge.files
    attachment = await files.receive(
        chunks(data),
        scope="device:test-device",
        role_id="",
        purpose="role_card",
        name="card.json",
        content_type="",
        authorize=lambda: None,
    )
    preview = await call(
        gateway, "roles.cardImport.preview", {"attachment_id": attachment.attachment_id}
    )
    assert preview["error"] is None
    assert files.uploads._inflight[attachment.attachment_id] == 1
    token = preview["payload"]["import_id"]
    record_path = files.uploads._record_path(attachment.attachment_id)
    record = json.loads(record_path.read_text(encoding="utf-8"))
    record_path.write_text(json.dumps({**record, "created_at": 0}), encoding="utf-8")
    files.uploads.cleanup()
    assert record_path.exists()
    discarded = await call(
        gateway, "files.discard", {"attachment_ids": [attachment.attachment_id]}
    )
    assert discarded["error"] is not None
    service = local_bridge.service._current.service
    second = DesktopRoleCardImportService(
        workspace=service.workspace,
        role_service=service.role_service,
        role_store=service.role_store,
    )
    await second.aclose()
    committed = await call(
        gateway, "roles.cardImport.commit", {"import_id": token, "role_id": "imported"}
    )
    assert committed["error"] is None
    assert committed["payload"]["role"]["id"] == "imported"
    assert not files.uploads._inflight
    files.uploads.cleanup()
    assert not record_path.exists()
    assert local_bridge.role_store.get_role("imported") is not None
    released = await call(
        gateway,
        "roles.cardExport.release",
        {"export_id": exported["payload"]["export_id"]},
    )
    assert released["error"] is None


async def test_card_close_releases_only_its_long_lived_pins(local_bridge):
    files = local_bridge.files
    data = json.dumps({"name": "Card", "description": "persona"}).encode()
    attachment = await files.receive(
        chunks(data),
        scope="local",
        role_id="",
        purpose="role_card",
        name="card.json",
        content_type="",
        authorize=lambda: None,
    )
    service = local_bridge.service._current.service
    other = DesktopRoleCardImportService(
        workspace=service.workspace,
        role_service=service.role_service,
        role_store=service.role_store,
    )
    context = prepared_files.set(files)
    scope = caller_scope.set("local")
    try:
        first = await service.role_card_import_service.preview(
            {"attachment_id": attachment.attachment_id}
        )
        second = await other.preview({"attachment_id": attachment.attachment_id})
        assert files.uploads._inflight[attachment.attachment_id] == 2
        await other.aclose()
        assert files.uploads._inflight[attachment.attachment_id] == 1
        await service.role_card_import_service.cancel({"import_id": first["import_id"]})
        assert not files.uploads._inflight
        assert second["import_id"] not in other._imports
    finally:
        caller_scope.reset(scope)
        prepared_files.reset(context)


async def test_existing_non_ascii_role_remains_editable_over_public_contract(
    local_bridge,
):
    store = local_bridge.role_store
    store.create_role(role_id="角色一", name="角色", system_prompt="角色")
    gateway = RemoteGateway(local_bridge, store.workspace)
    edited = await call(
        gateway,
        "roles.update",
        {"role_id": "角色一", "fields": {"description": "保存"}},
    )
    assert edited["error"] is None
    assert store.get_role("角色一").description == "保存"
    exported = await call(
        gateway, "roles.cardExport.preview", {"role_id": "角色一", "format": "json"}
    )
    assert exported["error"] is None
    deleted = await call(gateway, "roles.delete", {"role_id": "角色一"})
    assert deleted["error"] is None and deleted["payload"]["deleted"]


async def test_post_commit_session_failure_notifies_clients_without_claiming_success(
    local_bridge, monkeypatch
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    gateway = RemoteGateway(local_bridge, service.workspace)
    events = []

    async def observe(event):
        if event.get("method") == "roles.updated":
            events.append(event)

    local_bridge.service.add_event_listener(observe)

    def fail(_role):
        raise OSError("session unavailable after role commit")

    monkeypatch.setattr(service.role_service.sessions, "open_by_role", fail)
    result = await call(
        gateway,
        "roles.update",
        {"role_id": "mira", "fields": {"description": "persisted"}},
    )
    assert result["error"] is not None
    assert result["error"]["details"].get("request_outcome") != "rejected"
    assert len(events) == 1 and events[0]["payload"]["role_id"] == "mira"
    refreshed = await local_bridge.invoke(
        {"id": "other", "method": "roles.list", "payload": {}},
        caller=ClientCaller.local_owner(),
    )
    assert (
        refreshed.error is None
        and refreshed.payload["roles"][0]["description"] == "persisted"
    )
    local_bridge.service.remove_event_listener(observe)


async def test_private_plugin_role_patch_commits_atomically_with_core_fields(
    local_bridge,
):
    await create_role(local_bridge)
    store = local_bridge.role_store
    store.update_role("mira", runtime_config={"preserve": True, "remove_me": 1})

    def write(role_id, draft, data):
        if not isinstance(draft.get("value"), str):
            raise ValueError("invalid plugin draft")
        data[role_id] = dict(draft)

    dispose = store.extensions.register(
        "sample", write, lambda role_id, data: data.get(role_id, {})
    )

    async def save(draft):
        return await local_bridge.invoke(
            {
                "id": "save-plugin",
                "method": "roles.updateLocal",
                "payload": {
                    "update": {"role_id": "mira", "fields": {"description": "core"}},
                    "plugin_drafts": {"sample": draft},
                    "runtime_set": {"plugin_field": "new"},
                    "runtime_unset": ["remove_me"],
                },
            },
            caller=ClientCaller.local_owner(),
        )

    try:
        rejected = await save({"value": 1})
        assert rejected.error is not None
        assert (
            store.get_role("mira").description != "core"
            and store.extensions.read("sample") == {}
        )
        saved = await save({"value": "plugin"})
        assert saved.error is None
        role = store.get_role("mira")
        assert role.description == "core" and store.extensions.read("sample")[
            "mira"
        ] == {"value": "plugin"}
        assert role.runtime_config == {"preserve": True, "plugin_field": "new"}
    finally:
        dispose()


async def test_category_deletion_removes_its_assets_without_replacing_other_bindings(
    local_bridge,
):
    store = local_bridge.role_store
    source = store.workspace / "source.png"
    source.write_bytes(image_bytes())
    role = store.create_role(
        role_id="role",
        name="Role",
        system_prompt="role",
        illustration_sources=[source, source, source],
    )
    first, second, kept = role.illustrations
    default = role.asset_categories[0].to_dict()
    other = {"id": "other", "name": "Other", "allow_role_send": False}
    role = store.update_role(
        role.id,
        asset_categories=[
            default,
            {"id": "deleted", "name": "Deleted", "allow_role_send": False},
            other,
        ],
        asset_category_bindings_patch={
            first: "deleted",
            second: "deleted",
            kept: "other",
        },
    )
    gateway = RemoteGateway(local_bridge, store.workspace)
    payload = {
        "role_id": role.id,
        "asset_categories": [default, other],
        "asset_category_bindings": {},
        "removed_asset_keys": [first, second],
    }
    # Removing a category cannot strand an image which this request retains.
    incomplete = await call(
        gateway, "roles.assets.update", {**payload, "removed_asset_keys": [first]}
    )
    assert incomplete["error"] is not None
    # A simultaneous removal must not hide an explicit, unknown asset binding.
    unknown = await call(
        gateway,
        "roles.assets.update",
        {**payload, "asset_category_bindings": {"assets/role/missing.png": "other"}},
    )
    assert unknown["error"] is not None
    invalid_category = await call(
        gateway,
        "roles.assets.update",
        {**payload, "asset_category_bindings": {kept: "deleted"}},
    )
    assert invalid_category["error"] is not None
    unchanged = store.get_role(role.id)
    assert unchanged is not None and unchanged.to_dict() == role.to_dict()
    assert all((store.roles_dir / key).is_file() for key in role.illustrations)

    deleted = await call(gateway, "roles.assets.update", payload)
    assert deleted["error"] is None
    saved = store.get_role(role.id)
    assert saved is not None
    assert [category.id for category in saved.asset_categories] == [
        default["id"],
        "other",
    ]
    assert saved.illustrations == [kept]
    assert saved.asset_category_bindings == {kept: "other"}
    assert (store.roles_dir / kept).read_bytes() == image_bytes()
    assert not (store.roles_dir / first).exists()
    assert not (store.roles_dir / second).exists()
