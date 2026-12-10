"""Real prepared ZIPs, scoped journals and partial uninstall receipts guard package writes."""

import io
import asyncio
import json
import time
import tomllib
from zipfile import ZipFile, ZIP_DEFLATED
import pytest

from client_api.caller import ClientCaller
from client_api.access import AccessDenied
from client_api.contracts.management import INSTANCE_RESPONSE_MODELS
from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.plugin_package_transaction import (
    apply_pending_plugin_operations,
)
from shiori_host_testing.bridge import plugin_bridge_request
from tests.backend.desktop_bridge.runtime.test_service import (
    transitioning_workspace_plugin as transitioning_workspace_plugin,
)


def archive(plugin_id="prepared_probe", *, traversal=False):
    output = io.BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as package:
        package.writestr(
            "manifest.yaml",
            f"api: 4\nsdk: '>=4.0.0 <4.3.0'\nid: {plugin_id}\nversion: 1.0.0\nentry: backend/plugin.py\n",
        )
        package.writestr(
            "backend/plugin.py",
            "raise RuntimeError('MUST_NOT_EXECUTE_DURING_PREVIEW')\nasync def setup(ctx): pass\n",
        )
        if traversal:
            package.writestr("../escape.txt", "unsafe")
    return output.getvalue()


async def prepare(bridge, caller, content=None):
    async def chunks():
        yield content or archive()

    return await bridge.files.receive(
        chunks(),
        scope=caller.receipt_scope,
        role_id="",
        purpose="plugin_package",
        name="probe.zip",
        content_type="application/zip",
        authorize=lambda: None,
    )


async def request(bridge, caller, method, payload):
    response = await bridge.invoke(
        {"id": method, "method": method, "payload": payload}, caller=caller
    )
    if response.error is None:
        INSTANCE_RESPONSE_MODELS[method].model_validate(response.payload)
    return response


def intent(operation, **kwargs):
    return {"operation_id": operation, "expected_epoch": PROCESS_EPOCH, **kwargs}


async def test_prepared_preview_and_cancel_recover_original_scope_without_unlinking_source(
    local_bridge, monkeypatch
):
    monkeypatch.setenv("SHIORI_DESKTOP_APPLICATION_SESSION_ID", "synthetic-main")
    phone = ClientCaller.paired_owner("phone", lambda: None)
    item = await prepare(local_bridge, phone)
    payload = intent("preview", attachment_id=item.attachment_id, candidate_ref=None)
    response = await request(local_bridge, phone, "plugins.packages.preview", payload)
    assert response.error is None
    preview = response.payload["preview"]
    source = local_bridge.files.uploads.resolve(
        item.attachment_id, device_id="device:phone", role_id=""
    )
    assert source.exists() and not local_bridge.files.uploads._inflight
    repeat = await request(local_bridge, phone, "plugins.packages.preview", payload)
    assert repeat.payload == response.payload
    store = local_bridge.service.plugin_management.packages.store
    assert len(store.list()) == 1
    selector = {
        "kind": "attempt",
        "operation_id": "preview",
        "attachment_id": item.attachment_id,
    }
    found = await request(
        local_bridge,
        phone,
        "plugins.packages.describe",
        {"expected_epoch": PROCESS_EPOCH, "selector": selector},
    )
    assert found.payload["found"] and found.payload["preview"] == preview
    foreign = await request(
        local_bridge,
        ClientCaller.local_owner(),
        "plugins.packages.describe",
        {"expected_epoch": PROCESS_EPOCH, "selector": selector},
    )
    assert not foreign.payload["found"]
    cancelled = await request(
        local_bridge,
        phone,
        "plugins.packages.cancel",
        intent("cancel", selector=selector),
    )
    assert cancelled.error is None and cancelled.payload == {"cancelled": True}
    recovered = await request(
        local_bridge, phone, "plugins.operation", intent("cancel")
    )
    assert recovered.payload["found"] and recovered.payload["result"] == {
        "cancelled": True
    }
    assert not store.list() and source.exists()
    assert str(local_bridge.files.workspace) not in json.dumps(response.payload)
    # Terminal identities are bounded independently of accepted journals. Once
    # evicted, absence must again be unknown rather than fabricated cancellation.
    for index in range(64):
        staged = await request(
            local_bridge,
            phone,
            "plugins.packages.preview",
            intent(
                f"retire-{index}", attachment_id=item.attachment_id, candidate_ref=None
            ),
        )
        assert staged.error is None
        ended = await request(
            local_bridge,
            phone,
            "plugins.packages.cancel",
            intent(
                f"retire-cancel-{index}",
                selector={
                    "kind": "preview",
                    "preview_id": staged.payload["preview"]["preview_id"],
                },
            ),
        )
        assert ended.error is None
    assert len(local_bridge.service.plugin_management.packages.public._retired) == 64
    evicted = await request(
        local_bridge,
        phone,
        "plugins.packages.cancel",
        intent(
            "evicted-cancel",
            selector={"kind": "preview", "preview_id": preview["preview_id"]},
        ),
    )
    assert evicted.error is not None
    assert not store.list() and source.exists()


async def test_preview_budget_expiry_revoke_and_accepted_journal_follow_real_application_session(
    local_bridge, monkeypatch
):
    monkeypatch.setenv("SHIORI_DESKTOP_APPLICATION_SESSION_ID", "same-main")
    phone = ClientCaller.paired_owner("phone", lambda: None)
    attachment = await prepare(local_bridge, phone)
    previews = []
    for index in range(4):
        response = await request(
            local_bridge,
            phone,
            "plugins.packages.preview",
            intent(
                f"preview-{index}",
                attachment_id=attachment.attachment_id,
                candidate_ref=None,
            ),
        )
        assert response.error is None
        previews.append(response.payload["preview"])
    denied = await request(
        local_bridge,
        phone,
        "plugins.packages.preview",
        intent("too-many", attachment_id=attachment.attachment_id, candidate_ref=None),
    )
    assert denied.error.code == "plugin_package_busy"
    second = ClientCaller.paired_owner("second", lambda: None)
    second_attachment = await prepare(local_bridge, second)
    for index in range(4):
        created = await request(
            local_bridge,
            second,
            "plugins.packages.preview",
            intent(
                f"second-{index}",
                attachment_id=second_attachment.attachment_id,
                candidate_ref=None,
            ),
        )
        assert created.error is None
    third = ClientCaller.paired_owner("third", lambda: None)
    third_attachment = await prepare(local_bridge, third)
    globally_full = await request(
        local_bridge,
        third,
        "plugins.packages.preview",
        intent(
            "global-full",
            attachment_id=third_attachment.attachment_id,
            candidate_ref=None,
        ),
    )
    assert globally_full.error.code == "plugin_package_busy"
    local_bridge._invalidate_scope(second.receipt_scope)
    packages = local_bridge.service.plugin_management.packages
    expired = packages.store.read(previews[-1]["preview_id"])
    expired.expires_at = time.time() - 1
    packages.store.save(expired)
    packages.public.expire()
    assert len(packages.store.list()) == 3
    released = await request(
        local_bridge,
        phone,
        "plugins.packages.cancel",
        intent(
            "expired-cancel",
            selector={
                "kind": "attempt",
                "operation_id": "preview-3",
                "attachment_id": attachment.attachment_id,
            },
        ),
    )
    assert released.error is None and released.payload == {"cancelled": True}
    foreign = await request(
        local_bridge,
        third,
        "plugins.packages.cancel",
        intent(
            "foreign-cancel", selector={"kind": "preview", "preview_id": expired.token}
        ),
    )
    assert foreign.error is not None
    missing = await request(
        local_bridge,
        phone,
        "plugins.packages.cancel",
        intent("missing-cancel", selector={"kind": "preview", "preview_id": "f" * 32}),
    )
    assert missing.error is not None
    original = previews[0]
    accepted = await request(
        local_bridge,
        phone,
        "plugins.packages.confirm",
        intent(
            "accept",
            preview_id=original["preview_id"],
            trust_ref=original["trust_ref"],
            trusted=True,
        ),
    )
    assert accepted.error is None and accepted.payload["restart_required"]
    local_bridge._invalidate_scope(phone.receipt_scope)
    assert (
        len(packages.store.list()) == 1 and packages.store.list()[0].status == "pending"
    )
    refused = await request(
        local_bridge,
        phone,
        "plugins.packages.cancel",
        intent(
            "cannot-cancel",
            selector={"kind": "preview", "preview_id": original["preview_id"]},
        ),
    )
    assert refused.error is not None and packages.store.list()[0].status == "pending"
    # A lost ACK remains recoverable from the same journal even without volatile memo.
    local_bridge.service.plugin_management.public._attempts.clear()
    recovered = await request(
        local_bridge, phone, "plugins.operation", intent("accept")
    )
    assert recovered.payload["result"] == accepted.payload
    config = local_bridge.service.settings.transaction.config_path
    apply_pending_plugin_operations(local_bridge.files.workspace, config)
    assert packages.store.list()[0].status == "pending"
    assert not (local_bridge.files.workspace / "plugins/prepared_probe").exists()
    monkeypatch.setenv("SHIORI_DESKTOP_APPLICATION_SESSION_ID", "next-main")
    apply_pending_plugin_operations(local_bridge.files.workspace, config)
    assert not packages.store.list()
    assert (
        local_bridge.files.workspace / "plugins/prepared_probe/manifest.yaml"
    ).exists()
    missing = await request(local_bridge, phone, "plugins.operation", intent("accept"))
    assert not missing.payload["found"]


async def test_package_path_gate_and_staged_tamper_reject_without_losing_prepared_owner(
    local_bridge, monkeypatch
):
    monkeypatch.setenv("SHIORI_DESKTOP_APPLICATION_SESSION_ID", "synthetic-main")
    caller = ClientCaller.local_owner()
    bad = await prepare(local_bridge, caller, archive(traversal=True))
    rejected = await request(
        local_bridge,
        caller,
        "plugins.packages.preview",
        intent("unsafe", attachment_id=bad.attachment_id, candidate_ref=None),
    )
    assert rejected.error is not None
    assert rejected.error.details == {"request_outcome": "rejected"}
    packages = local_bridge.service.plugin_management.packages
    assert not packages.store.list()
    assert local_bridge.files.uploads.resolve(
        bad.attachment_id, device_id="local", role_id=""
    ).exists()
    good = await prepare(local_bridge, caller)
    response = await request(
        local_bridge,
        caller,
        "plugins.packages.preview",
        intent("good", attachment_id=good.attachment_id, candidate_ref=None),
    )
    assert response.error is None
    preview = response.payload["preview"]
    staged = (
        packages.store.directory(preview["preview_id"]) / "package/backend/plugin.py"
    )
    staged.write_text("SYNTHETIC_MODIFIED_PRIVATE_BYTES", encoding="utf-8")
    rejected = await request(
        local_bridge,
        caller,
        "plugins.packages.confirm",
        intent(
            "modified",
            preview_id=preview["preview_id"],
            trust_ref=preview["trust_ref"],
            trusted=True,
        ),
    )
    assert rejected.error is not None and "SYNTHETIC" not in str(rejected.error)
    assert packages.store.list()[0].status == "preview"
    assert not (local_bridge.files.workspace / "plugins/prepared_probe").exists()


async def test_uninstall_journal_failure_retains_real_disable_as_partial_original_operation(
    transitioning_workspace_plugin, monkeypatch
):
    bridge, _path, _state = transitioning_workspace_plugin
    monkeypatch.setenv("SHIORI_DESKTOP_APPLICATION_SESSION_ID", "synthetic-main")
    app = bridge.app
    row = next(
        row
        for row in bridge.plugin_management.public_catalog()["plugins"]
        if row["plugin_id"] == "transitioning"
    )
    store = bridge.plugin_management.packages.store
    original_save = store.save

    def fail_journal(operation):
        if operation.action == "uninstall":
            raise OSError("SYNTHETIC_PRIVATE_JOURNAL_ERROR")
        original_save(operation)

    monkeypatch.setattr(store, "save", fail_journal)
    payload = intent(
        "remove",
        candidate_ref=row["candidate_ref"],
        expected_generation=app.generation,
        delete_data=False,
    )
    response = await plugin_bridge_request(
        bridge, "plugins.packages.uninstall", payload
    )
    assert (
        response.error is not None and response.error.code == "plugin_operation_partial"
    )
    assert "SYNTHETIC" not in str(response.error)
    assert (
        tomllib.loads(bridge.settings.config_text)["plugins"]["transitioning"][
            "enabled"
        ]
        is False
    )
    assert "transitioning" not in app.core.plugin_manager.active_plugin_ids
    assert not store.list()
    receipt = await plugin_bridge_request(bridge, "plugins.operation", intent("remove"))
    assert receipt.payload["found"]
    assert receipt.payload["result"]["activation"] == "disabled"
    assert receipt.payload["result"]["restart_required"] is False


async def test_revocation_while_waiting_for_package_owner_cannot_recreate_preview(
    local_bridge,
):
    revoked = False

    def authorize():
        if revoked:
            raise AccessDenied("synthetic revoked grant")

    caller = ClientCaller.paired_owner("queued-phone", authorize)
    attachment = await prepare(local_bridge, caller)
    management = local_bridge.service.plugin_management
    await management.packages.public.lock.acquire()
    running = asyncio.create_task(
        request(
            local_bridge,
            caller,
            "plugins.packages.preview",
            intent(
                "queued-preview",
                attachment_id=attachment.attachment_id,
                candidate_ref=None,
            ),
        )
    )
    try:
        async with asyncio.timeout(2):
            while (
                caller.receipt_scope,
                "queued-preview",
            ) not in management.public._attempts:
                await asyncio.sleep(0)
        revoked = True
        local_bridge._invalidate_scope(caller.receipt_scope)
    finally:
        management.packages.public.lock.release()
    with pytest.raises(AccessDenied):
        await running
    assert not management.packages.store.list()
    assert not local_bridge.files.uploads._inflight
