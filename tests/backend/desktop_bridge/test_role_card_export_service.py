"""The immutable card snapshot and its scoped release are the resource owner."""

import base64
from pathlib import Path
import pytest
from desktop_bridge.operation_context import caller_scope
from tests.backend.client_api.test_gateway import create_role


async def test_card_export_scope_and_resource_match_preview_and_release(local_bridge):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    exporter = service.role_card_export_service
    token = caller_scope.set("device:one")
    try:
        preview = await exporter.preview({"role_id": "mira", "format": "json"})
        raw = await exporter.read({"export_id": preview["export_id"]})
        ref = preview["resource"]["id"]
        local = local_bridge.files.resources.local(ref, "device:one")
        assert Path(local.path).read_bytes() == base64.b64decode(raw["data_base64"])
        assert local.name.endswith(".json")
    finally:
        caller_scope.reset(token)
    token = caller_scope.set("device:two")
    try:
        with pytest.raises(ValueError):
            await exporter.read({"export_id": preview["export_id"]})
        with pytest.raises(ValueError):
            await exporter.release({"export_id": preview["export_id"]})
        with pytest.raises(ValueError):
            local_bridge.files.resources.local(ref, "device:two")
    finally:
        caller_scope.reset(token)
    token = caller_scope.set("device:one")
    try:
        await exporter.release({"export_id": preview["export_id"]})
        with pytest.raises(FileNotFoundError):
            local_bridge.files.resources.local(ref, "device:one")
        assert service.role_store.get_role("mira") is not None
    finally:
        caller_scope.reset(token)


async def test_export_generation_close_and_restart_cleanup_preserve_other_live_owner(
    local_bridge,
):
    from desktop_bridge.role_card_export_service import DesktopRoleCardExportService
    from desktop_bridge.operation_context import PROCESS_EPOCH

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    first = service.role_card_export_service
    one = await first.preview({"role_id": "mira", "format": "json"})
    first_path = first.resolve_resource(one["export_id"], "local")[0]
    second = DesktopRoleCardExportService(service.role_store)
    two = await second.preview({"role_id": "mira", "format": "json"})
    second_path = second.resolve_resource(two["export_id"], "local")[0]
    await first.aclose()
    assert not first_path.exists() and second_path.exists()
    old_epoch = "0" * 32 if PROCESS_EPOCH != "0" * 32 else "1" * 32
    orphan = first._base / old_epoch / ("f" * 32 + ".json")
    orphan.parent.mkdir()
    orphan.write_bytes(b"orphaned preview")
    restarted = DesktopRoleCardExportService(service.role_store)
    assert not orphan.exists() and second_path.exists()
    await second.aclose()
    await restarted.aclose()
