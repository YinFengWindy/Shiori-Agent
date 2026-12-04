"""Native attribution shapes and protected changes fail before business execution."""

from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError
from client_api.admission import admit_request, AdmissionDenied
from client_api.caller import ClientCaller
from client_api.contracts.native import NativeRequest, parse_native_frame
from client_api.contracts.plugin_config import PluginConfigPatch


def test_private_admission_requires_canonical_methods_without_retiring_legacy_calls():
    caller = ClientCaller.local_owner()
    lease_id = "1:12345678-1234-4123-8123-123456789abc"
    requests: list[dict[str, Any]] = [
        {"id": "health", "method": "health", "payload": {}},
        {
            "id": "borrow",
            "method": "resources.borrowLocal",
            "payload": {
                "ref": "resource",
                "expected_epoch": "epoch",
                "lease_id": lease_id,
            },
        },
        {
            "id": "release",
            "method": "resources.releaseLocal",
            "payload": {"expected_epoch": "epoch", "lease_id": lease_id},
        },
        {
            "id": "patch",
            "method": "plugin.config.patchLocal",
            "payload": {
                "plugin_id": "plugin",
                "patch": {"enabled": True},
                "operation_id": "operation",
            },
        },
    ]
    for request in requests:
        assert admit_request(request, caller) == request
        with pytest.raises(AdmissionDenied) as caught:
            _ = admit_request({**request, "method": f" {request['method']}\n"}, caller)
        assert caught.value.error.code == "invalid_request"
        assert caught.value.error.details == {"request_outcome": "rejected"}
    for method in (
        "plugins.list",
        "plugin.config.get",
        "sensevoice_asr.runtime.status",
    ):
        legacy: dict[str, Any] = {
            "id": "legacy",
            "method": method,
            "payload": {"plugin_id": "plugin"},
        }
        assert admit_request(legacy, caller) is legacy
    for method in (None, "", " ", 1):
        with pytest.raises(AdmissionDenied) as caught:
            _ = admit_request(
                {"id": "invalid", "method": method, "payload": {}}, caller
            )
        assert caught.value.error.code == "invalid_request"


def test_native_control_forms_cannot_enter_any_business_admission():
    for caller in (
        ClientCaller.local_owner(),
        ClientCaller.paired_owner("device", lambda: None),
    ):
        with pytest.raises(AdmissionDenied):
            admit_request(
                {"id": "injected", "method": "native.reply", "payload": {}}, caller
            )
        with pytest.raises(AdmissionDenied):
            admit_request(
                {
                    "type": "native.state",
                    "id": "injected",
                    "method": "health",
                    "payload": {},
                },
                caller,
            )
    with pytest.raises(AdmissionDenied):
        admit_request(
            {
                "id": "borrow",
                "method": "resources.borrowLocal",
                "payload": {"ref": "resource", "expected_epoch": "epoch"},
            },
            ClientCaller.paired_owner("device", lambda: None),
        )


def test_native_fixed_actions_reject_cross_action_parameters_and_untyped_replies():
    identity = dict(
        protocol=1,
        backend_epoch="backend",
        connection_id="connection",
        lease_id="lease",
        host_ref="host",
        host_epoch="application",
    )
    request = dict(
        identity,
        type="native.request",
        request_id="request",
        caller_scope="device:one",
        operation_id="operation",
        fingerprint="a" * 64,
        action="update.install",
        params={"expected_version": "1.2.3"},
    )
    assert (
        TypeAdapter(NativeRequest).validate_python(request).params.expected_version
        == "1.2.3"
    )
    with pytest.raises(ValidationError):
        TypeAdapter(NativeRequest).validate_python(
            {**request, "action": "backend.restart"}
        )
    with pytest.raises(ValidationError):
        parse_native_frame(
            dict(
                identity,
                type="native.reply",
                request_id="request",
                action="diagnostics.collect",
                result={"path": "private/secret.log"},
            )
        )


def test_public_config_budget_counts_nested_decisions_and_preserves_private_keep():
    payload = dict(
        operation_id="op",
        expected_epoch="epoch",
        candidate_ref="candidate",
        schema_revision="schema",
        base_config_revision="config",
        changes=[
            {"kind": "protected", "path": ["api_key"], "edit": {"action": "keep"}}
        ],
    )
    assert PluginConfigPatch.model_validate(payload).changes[0].edit.action == "keep"
    with pytest.raises(ValidationError):
        PluginConfigPatch.model_validate(
            {
                **payload,
                "changes": [
                    {"kind": "set", "path": ["names"], "value": list(range(4097))}
                ],
            }
        )
    with pytest.raises(ValidationError):
        PluginConfigPatch.model_validate(
            {**payload, "changes": [{"kind": "set", "path": ["名字" * 64], "value": 1}]}
        )
