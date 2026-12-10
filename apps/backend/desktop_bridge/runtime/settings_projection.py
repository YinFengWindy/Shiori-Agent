"""Safe snapshots and changed-field TOML derivation for the shared settings owner."""

from __future__ import annotations

import tomllib
from typing import Any

from agent.config import has_config_reference, resolve_config_reference
from agent.config_models import Config
from client_api.contracts.settings import ClientSettingsSnapshot
from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.apply import DerivedWrite, RuntimeApplyRejected
from infra.persistence.toml_store import render_toml

_ADVANCED_PATHS = {
    "max_tokens": ("agent", "max_tokens"),
    "max_iterations": ("agent", "max_iterations"),
    "search_enabled": ("agent", "tools", "search_enabled"),
    "spawn_enabled": ("agent", "tools", "spawn_enabled"),
    "memory_window": ("agent", "context", "memory_window"),
    "summary_token_limit": ("agent", "context", "summary_token_limit"),
    "compaction_retained_turns": ("agent", "context", "compaction_retained_turns"),
    "trigger_ratio": ("agent", "context", "trigger_ratio"),
    "target_ratio": ("agent", "context", "target_ratio"),
    "safety_margin_tokens": ("agent", "context", "safety_margin_tokens"),
    "dev_mode": ("agent", "dev_mode"),
}


def settings_snapshot(config: Config, text: str, generation: int) -> dict[str, Any]:
    """Project published configuration without raw keys, references or plugin data."""
    raw_models = {
        item["id"].strip(): item
        for item in tomllib.loads(text).get("llm", {}).get("registrations", [])
    }
    models = []
    for item in config.model_registrations:
        raw_key = str(raw_models[item.id].get("api_key", ""))
        models.append(
            {
                "id": item.id,
                "provider": item.provider,
                "base_url": item.base_url,
                "model": item.model,
                "effort": item.effort,
                "model_context_window": item.model_context_window,
                "model_auto_compact_token_limit": item.model_auto_compact_token_limit,
                "credential": {
                    "kind": (
                        "reference"
                        if has_config_reference(raw_key)
                        else "literal" if raw_key else "empty"
                    ),
                    "configured": bool(raw_key),
                    "available": bool(item.api_key)
                    and not has_config_reference(item.api_key),
                },
            }
        )
    advanced = {
        "max_tokens": config.max_tokens,
        "max_iterations": config.max_iterations,
        "search_enabled": config.tool_search_enabled,
        "spawn_enabled": config.spawn_enabled,
        "memory_window": config.memory_window,
        "summary_token_limit": config.summary_token_limit,
        "compaction_retained_turns": config.compaction_retained_turns,
        "trigger_ratio": config.context_budget.trigger_ratio,
        "target_ratio": config.context_budget.target_ratio,
        "safety_margin_tokens": config.context_budget.safety_margin_tokens,
        "dev_mode": config.dev_mode,
    }
    return ClientSettingsSnapshot.model_validate(
        {
            "epoch": PROCESS_EPOCH,
            "generation": generation,
            "models": models,
            "advanced": advanced,
            "streaming_enabled": config.desktop_streaming_enabled,
        }
    ).model_dump()


def credential_value(edit: dict[str, Any] | None, existing: str | None) -> str:
    """Apply an explicit secret action without materializing stored references."""
    action = (edit or {}).get("action", "keep")
    if action == "keep":
        if existing is None:
            raise RuntimeApplyRejected(
                "runtime_invalid_request",
                "新模型必须明确设置或清空密钥",
                request_outcome="rejected",
            )
        return existing
    if action == "clear":
        return ""
    assert edit is not None
    return edit["value"]


def stored_model_credential(text: str, registration_id: str) -> str:
    """Read one registration's stored literal or reference without expanding it."""
    for model in tomllib.loads(text).get("llm", {}).get("registrations", []):
        if model["id"].strip() == registration_id:
            return str(model.get("api_key", ""))
    raise RuntimeApplyRejected(
        "runtime_invalid_request", "模型注册不存在", request_outcome="rejected"
    )


def model_probe_payload(payload: dict[str, Any], text: str) -> dict[str, Any]:
    """Resolve only the selected probe's credential at its backend execution boundary."""
    registration_id = payload.get("registration_id")
    stored = stored_model_credential(text, registration_id) if registration_id else None
    key = credential_value(payload.get("credential"), stored)
    return {
        "provider": payload["provider"],
        "base_url": payload["base_url"],
        "model": payload["model"],
        "api_key": resolve_config_reference(key),
    }


def structured_settings_write(payload: dict[str, Any]) -> DerivedWrite:
    """Derive only changed fields under the existing settings application's lock."""
    patch = payload["patch"]

    def build(current: str) -> str:
        document = tomllib.loads(current)
        changes = patch.get("models", {})
        if changes:
            llm = document.setdefault("llm", {})
            registrations = llm.setdefault("registrations", [])
            by_id = {item["id"].strip(): item for item in registrations}
            ids = [
                item["id"]
                for kind in ("create", "update", "remove")
                for item in changes.get(kind, [])
            ]
            if len(ids) != len(set(ids)):
                raise RuntimeApplyRejected(
                    "runtime_invalid_request",
                    "模型注册变更重复",
                    request_outcome="rejected",
                )
            for item in changes.get("create", []):
                if item["id"] in by_id:
                    raise RuntimeApplyRejected(
                        "runtime_invalid_request",
                        "模型注册已存在",
                        request_outcome="rejected",
                    )
                created = {
                    key: value
                    for key, value in item.items()
                    if key != "credential" and value is not None
                }
                created["api_key"] = credential_value(item["credential"], None)
                registrations.append(created)
            for item in changes.get("update", []):
                model = by_id.get(item["id"])
                if model is None:
                    raise RuntimeApplyRejected(
                        "runtime_invalid_request",
                        "模型注册不存在",
                        request_outcome="rejected",
                    )
                for key, value in item["patch"].items():
                    if key == "credential":
                        model["api_key"] = credential_value(
                            value, str(model.get("api_key", ""))
                        )
                    elif value is None:
                        model.pop(key, None)
                        if key == "model_context_window":
                            model.pop("context_window_tokens", None)
                    else:
                        model[key] = value
            removed = {item["id"] for item in changes.get("remove", [])}
            if removed - by_id.keys():
                raise RuntimeApplyRejected(
                    "runtime_invalid_request",
                    "模型注册不存在",
                    request_outcome="rejected",
                )
            llm["registrations"] = [
                item for item in registrations if item["id"].strip() not in removed
            ]
        for key, value in patch.get("advanced", {}).items():
            path = _ADVANCED_PATHS[key]
            table = document
            for parent in path[:-1]:
                table = table.setdefault(parent, {})
            table[path[-1]] = value
        if "streaming_enabled" in patch:
            document.setdefault("desktop", {}).setdefault("chat", {})[
                "streaming_enabled"
            ] = patch["streaming_enabled"]
        return render_toml(document)

    return DerivedWrite(
        build_config_toml=build,
        fingerprint_payload={"kind": "structured-settings", **payload},
    )
