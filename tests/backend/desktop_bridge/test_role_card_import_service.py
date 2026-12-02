"""Card preview IDs cannot be committed or cancelled by another applicant."""

from pathlib import Path
import pytest
from desktop_bridge.operation_context import caller_scope, prepared_files
from tests.backend.client_api.test_uploads import chunks
from tests.backend.client_api.test_gateway import create_role


async def test_card_import_scope_prevents_cross_applicant_commit_and_cancel(
    local_bridge,
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    exporter, importer = (
        service.role_card_export_service,
        service.role_card_import_service,
    )
    source = (
        service.workspace / "private_runtime" / "imports" / "role-cards" / "source.json"
    )
    preview = await exporter.preview({"role_id": "mira", "format": "json"})
    exported = local_bridge.files.resources.local(preview["resource"]["id"], "local")
    source.write_bytes(Path(exported.path).read_bytes())
    attachment = await local_bridge.files.receive(
        chunks(source.read_bytes()),
        scope="device:one",
        role_id="",
        purpose="role_card",
        name="source.json",
        content_type="",
        authorize=lambda: None,
    )
    token = caller_scope.set("device:one")
    files_token = prepared_files.set(local_bridge.files)
    try:
        imported = await importer.preview({"attachment_id": attachment.attachment_id})
    finally:
        prepared_files.reset(files_token)
        caller_scope.reset(token)
    token = caller_scope.set("device:two")
    try:
        with pytest.raises(ValueError):
            await importer.commit({"import_id": imported["import_id"]})
        with pytest.raises(ValueError):
            await importer.cancel({"import_id": imported["import_id"]})
    finally:
        caller_scope.reset(token)
    token = caller_scope.set("device:one")
    try:
        assert (await importer.cancel({"import_id": imported["import_id"]}))[
            "cancelled"
        ]
        assert len(service.role_store.list_roles()) == 1
    finally:
        caller_scope.reset(token)


async def test_repeating_owned_card_preview_recovers_identity_without_another_pin(
    local_bridge,
):
    from client_api.caller import ClientCaller

    files = local_bridge.files
    attachment = await files.receive(
        chunks(b'{"name":"Card","description":"persona"}'),
        scope="local",
        role_id="",
        purpose="role_card",
        name="card.json",
        content_type="",
        authorize=lambda: None,
    )
    request = {
        "id": "preview",
        "method": "roles.cardImport.preview",
        "payload": {"attachment_id": attachment.attachment_id},
    }
    first = await local_bridge.invoke(request, caller=ClientCaller.local_owner())
    assert first.error is None
    # The first response was lost to the client; only its prepared input remains.
    recovered = await local_bridge.invoke(request, caller=ClientCaller.local_owner())
    assert recovered.error is None
    assert recovered.payload == first.payload
    assert files.uploads._inflight[attachment.attachment_id] == 1
    cancelled = await local_bridge.invoke(
        {
            "id": "cancel",
            "method": "roles.cardImport.cancel",
            "payload": {"attachment_id": attachment.attachment_id},
        },
        caller=ClientCaller.local_owner(),
    )
    assert cancelled.error is None and not files.uploads._inflight
    files.uploads.discard(attachment.attachment_id, device_id="local")


async def test_unknown_failed_preview_can_be_cancelled_by_input_and_cleanup_retried(
    local_bridge,
):
    from client_api.caller import ClientCaller

    files = local_bridge.files
    invalid = await files.receive(
        chunks(b"not a valid role card"),
        scope="local",
        role_id="",
        purpose="role_card",
        name="broken.json",
        content_type="",
        authorize=lambda: None,
    )

    async def invoke(method, payload, caller=None):
        return await local_bridge.invoke(
            {"id": "card", "method": method, "payload": payload},
            caller=caller or ClientCaller.local_owner(),
        )

    failed = await invoke(
        "roles.cardImport.preview", {"attachment_id": invalid.attachment_id}
    )
    assert (
        failed.error is not None
        and failed.error.details.get("request_outcome") != "rejected"
    )
    assert not files.uploads._inflight
    foreign = await invoke(
        "roles.cardImport.cancel",
        {"attachment_id": invalid.attachment_id},
        ClientCaller.paired_owner("other", lambda: None),
    )
    assert foreign.error is not None
    cancelled = await invoke(
        "roles.cardImport.cancel", {"attachment_id": invalid.attachment_id}
    )
    assert cancelled.error is None and cancelled.payload == {"cancelled": False}
    discarded = await invoke(
        "files.discard", {"attachment_ids": [invalid.attachment_id]}
    )
    assert discarded.error is None
    retry_cancel = await invoke(
        "roles.cardImport.cancel", {"attachment_id": invalid.attachment_id}
    )
    assert retry_cancel.error is None and retry_cancel.payload == {"cancelled": False}
    retry_discard = await invoke(
        "files.discard", {"attachment_ids": [invalid.attachment_id]}
    )
    assert retry_discard.error is None
    ambiguous = await invoke(
        "roles.cardImport.cancel",
        {"attachment_id": invalid.attachment_id, "import_id": "unknown"},
    )
    assert (
        ambiguous.error is not None
        and ambiguous.error.details.get("request_outcome") == "rejected"
    )
