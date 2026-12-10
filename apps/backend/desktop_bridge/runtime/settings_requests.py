"""Formal settings requests using the stable runtime application and no second state."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from core.roles.model_updates import model_references
from desktop_bridge.model_connection_probe import probe_model_connection
from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.apply import RuntimeApplyError, RuntimeApplyRejected
from .settings_projection import (
    model_probe_payload,
    settings_snapshot,
    stored_model_credential,
    structured_settings_write,
)

if TYPE_CHECKING:
    from .service import ReloadableDesktopService

_PUBLIC_FAILURES = {
    "runtime_invalid_request": "设置内容无效，请检查字段或重新读取配置",
    "runtime_epoch_conflict": "后端已重新启动，请重新读取配置",
    "runtime_generation_conflict": "配置已更新，请重新读取后保存",
    "runtime_operation_conflict": "操作 ID 已用于其他配置，请重新读取状态",
    "runtime_config_invalid": "配置值无效，或模型引用已变化，请重新读取后确认",
    "runtime_commit_failed": "配置持久化失败，请重新读取状态",
    "runtime_apply_failed": "配置未能完成应用，请重新读取状态",
    "plugin_reload_busy": "插件仍在执行任务，请等待后重新读取状态",
    "plugin_reload_failed": "插件更新失败，请重新读取状态",
    "plugin_restart_required": "此配置需要重启应用才能生效",
}


async def handle_settings_request(
    owner: ReloadableDesktopService,
    method: str,
    payload: dict[str, Any],
    request_id: str,
) -> dict[str, Any]:
    """Route one admitted command without exposing private configuration diagnostics."""
    try:
        if method == "settings.read":
            return settings_snapshot(
                owner.app.config, owner.settings.config_text, owner.app.generation
            )
        if method == "models.credential.readLocal":
            if payload["expected_epoch"] != PROCESS_EPOCH:
                raise RuntimeApplyRejected("runtime_epoch_conflict", "后端已变化")
            if payload["expected_generation"] != owner.app.generation:
                raise RuntimeApplyRejected("runtime_generation_conflict", "配置已变化")
            return {
                "credential": stored_model_credential(
                    owner.settings.config_text, payload["id"]
                )
            }
        if method == "settings.operation":
            return owner.settings.operation(
                payload["operation_id"], payload["expected_epoch"]
            )
        if method == "models.removalPlan":
            if payload["id"] not in {
                item.id for item in owner.app.config.model_registrations
            }:
                raise RuntimeApplyRejected(
                    "runtime_invalid_request",
                    "模型注册不存在",
                    request_outcome="rejected",
                )
            return {
                "epoch": PROCESS_EPOCH,
                "generation": owner.app.generation,
                "id": payload["id"],
                "references": model_references(owner.roles, payload["id"]),
            }
        if method == "models.test":
            return await probe_model_connection(
                model_probe_payload(payload, owner.settings.config_text)
            )
        result = await owner.settings.apply(
            payload,
            prepare_service=owner._prepare,
            publish_service=owner._publish,
            derive=structured_settings_write(payload),
        )
        await owner._notify_applied(request_id, result)
        if payload["patch"].get("models", {}).get("remove"):
            await owner.publish_event(
                {
                    "id": request_id,
                    "type": "event",
                    "method": "roles.updated",
                    "payload": {},
                }
            )
        return {
            "epoch": PROCESS_EPOCH,
            "generation": result["generation"],
            "changed": result["changed"],
        }
    except Exception as error:
        # Never scan configuration for secrets to redact an arbitrary exception:
        # a new ENV reference may have resolved to a key absent from the old state.
        # Stable host codes and fixed messages disclose no provider/plugin text.
        code = (
            error.code
            if isinstance(error, RuntimeApplyError)
            and isinstance(error.code, str)
            and error.code in _PUBLIC_FAILURES
            else "runtime_apply_failed"
        )
        raise RuntimeApplyError(
            code,
            _PUBLIC_FAILURES[code],
            **(
                {"request_outcome": "rejected"}
                if isinstance(error, RuntimeApplyRejected)
                else {}
            ),
        ) from None
