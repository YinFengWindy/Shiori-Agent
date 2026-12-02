"""Card preview IDs cannot be committed or cancelled by another applicant."""

import base64
import pytest
from desktop_bridge.operation_context import caller_scope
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
    raw = await exporter.read({"export_id": preview["export_id"]})
    source.write_bytes(base64.b64decode(raw["data_base64"]))
    token = caller_scope.set("device:one")
    try:
        imported = await importer.preview({"source": str(source)})
    finally:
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
