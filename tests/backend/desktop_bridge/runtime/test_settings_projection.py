"""Safe settings edits preserve the real configuration loader's stored values."""

import json
import tomllib

from agent.config import load_config_text
from client_api.contracts.requests import validate_payload
from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.settings_projection import (
    model_probe_payload,
    settings_snapshot,
    stored_model_credential,
    structured_settings_write,
)
from infra.persistence.toml_store import render_toml


def test_existing_registration_identity_and_raw_reference_survive_structured_edits(
    monkeypatch,
):
    identifier = "00000000000040008000000000000001"
    monkeypatch.setenv("A56_TEST_KEY", "test-private-value")
    document = {
        "llm": {
            "registrations": [
                {
                    "id": f" {identifier} ",
                    "provider": "openai",
                    "base_url": "https://example.invalid",
                    "model": "before",
                    "api_key": "${A56_TEST_KEY}",
                }
            ]
        },
        "agent": {"wiring": {"context": "custom"}},
        "plugins": {"untouched": {"key": "private-plugin-value"}},
    }
    text = render_toml(document)
    assert stored_model_credential(text, identifier) == "${A56_TEST_KEY}"
    snapshot = settings_snapshot(load_config_text(text), text, 1)
    assert snapshot["models"][0]["id"] == identifier
    assert snapshot["models"][0]["credential"] == {
        "kind": "reference",
        "configured": True,
        "available": True,
    }
    assert "A56_TEST_KEY" not in json.dumps(snapshot)
    assert "test-private-value" not in json.dumps(snapshot)
    assert "private-plugin-value" not in json.dumps(snapshot)
    validate_payload("models.removalPlan", {"id": identifier})
    probe = validate_payload(
        "models.test",
        {
            "registration_id": identifier,
            "provider": "openai",
            "base_url": "https://example.invalid",
            "model": "unsaved",
            "credential": {"action": "keep"},
        },
    )
    assert model_probe_payload(probe, text)["api_key"] == "test-private-value"
    payload = validate_payload(
        "settings.apply",
        {
            "operation_id": "edit",
            "expected_epoch": PROCESS_EPOCH,
            "expected_generation": 1,
            "patch": {
                "models": {"update": [{"id": identifier, "patch": {"model": "after"}}]}
            },
        },
    )
    changed = tomllib.loads(structured_settings_write(payload).build_config_toml(text))
    assert changed["llm"]["registrations"][0] == {
        **document["llm"]["registrations"][0],
        "model": "after",
    }
    assert changed["plugins"] == document["plugins"]
    assert changed["agent"] == document["agent"]
    removal = validate_payload(
        "settings.apply",
        {
            **payload,
            "patch": {
                "models": {"remove": [{"id": identifier, "confirmed_references": []}]}
            },
        },
    )
    removed = tomllib.loads(structured_settings_write(removal).build_config_toml(text))
    assert removed["llm"]["registrations"] == []
    assert removed["plugins"] == document["plugins"]
