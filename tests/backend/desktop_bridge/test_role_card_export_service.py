"""The immutable card snapshot and its scoped release are the resource owner."""

import json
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
        ref = preview["resource"]["id"]
        local = local_bridge.files.resources.local(ref, "device:one")
        exported = Path(local.path).read_bytes()
        assert (
            json.loads(exported)["data"]["extensions"]["shiori"]["description"]
            == preview["description"]
        )
        service.role_store.update_role("mira", description="changed after preview")
        refreshed = local_bridge.files.resources.local(ref, "device:one")
        assert Path(refreshed.path).read_bytes() == exported
        assert refreshed.version == local.version
        assert local.name.endswith(".json")
        lease = local_bridge.files.resources.borrow(ref, "device:one")
    finally:
        caller_scope.reset(token)
    token = caller_scope.set("device:two")
    try:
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
        assert Path(local.path).exists() and lease.validate() == lease.resource
        lease.release()
        assert not Path(local.path).exists()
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


async def test_export_finishing_after_scope_withdrawal_does_not_retain_snapshot(
    local_bridge, monkeypatch
):
    import asyncio
    import threading
    from desktop_bridge import role_card_export_service as module

    await create_role(local_bridge)
    exporter = local_bridge.service._current.service.role_card_export_service
    entered, release = threading.Event(), threading.Event()
    original = module.export_role_card

    def delayed(*args):
        entered.set()
        assert release.wait(5)
        return original(*args)

    monkeypatch.setattr(module, "export_role_card", delayed)
    token = caller_scope.set("device:retired")
    try:
        work = asyncio.create_task(
            exporter.preview({"role_id": "mira", "format": "json"})
        )
        assert await asyncio.to_thread(entered.wait, 2)
        exporter.invalidate_scope("device:retired")
        release.set()
        with pytest.raises(ValueError, match="授权已失效"):
            await work
        assert not exporter._exports and not exporter._paths
    finally:
        release.set()
        caller_scope.reset(token)
