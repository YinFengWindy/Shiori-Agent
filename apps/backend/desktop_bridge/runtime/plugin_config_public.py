"""Public configuration projection and patch intent over RuntimePluginConfig's owner."""

from __future__ import annotations

from agent.config import has_config_reference, resolve_config_references
from agent.plugin_host.settings import PLUGIN_ENABLED_CONFIG_KEY
from client_api.contracts.plugin_config import (
    ClientPluginConfigSnapshot,
    PluginConfigPatch,
)
from desktop_bridge.operation_context import PROCESS_EPOCH, request_caller
from .apply import (
    DerivedWrite,
    RuntimeApplyError,
    RuntimeApplyRejected,
    read_plugin_table,
)
from .plugin_config import RuntimePluginConfig
from .plugin_catalog import PluginCatalog
from .plugin_config_edits import apply_config_changes, assert_explicit_clears
from .plugin_config_projection import project_plugin_config
from .plugin_config_schema import analyze_plugin_schema

_FAILURES = {
    "runtime_epoch_conflict": "后端已重新启动，请重新读取配置",
    "runtime_generation_conflict": "配置已更新，请重新读取后保存",
    "runtime_operation_conflict": "操作 ID 已用于其他配置，请重新读取状态",
    "runtime_commit_failed": "配置持久化失败，请重新读取状态",
    "runtime_apply_failed": "配置未能完成应用，请重新读取状态",
    "plugin_config_invalid": "配置内容无效，请检查字段或重新读取",
    "plugin_config_unsupported": "插件配置暂不可编辑",
    "plugin_config_changed": "插件或配置结构已变化，请重新读取",
    "plugin_config_field_conflict": "数组内容已变化，请重新读取后修改",
    "plugin_config_unrepresentable": "配置值无法保存，请检查字段",
    "plugin_reload_busy": "插件仍在执行任务，请等待后重新读取状态",
    "plugin_reload_failed": "插件更新失败，请重新读取状态",
}


def safe_config_failure(error: Exception) -> RuntimeApplyError:
    """Never disclose arbitrary model validators, resolved references or plugin errors."""
    code = (
        error.code if isinstance(error, RuntimeApplyError) else "runtime_apply_failed"
    )
    if code not in _FAILURES:
        code = "runtime_apply_failed"
    failure = (
        RuntimeApplyRejected
        if isinstance(error, RuntimeApplyRejected)
        else RuntimeApplyError
    )
    return failure(code, _FAILURES[code])


class PublicPluginConfig:
    """No independent persistence or lock: every write uses the existing settings owner."""

    def __init__(self, private: RuntimePluginConfig, catalog: PluginCatalog) -> None:
        self.private = private
        self.catalog = catalog

    def _source(self, candidate_ref: str):
        kernel = self.private._plugin_kernel()
        if kernel is None:
            raise RuntimeApplyRejected("plugin_config_changed", "插件已变化")
        try:
            record = self.catalog.resolve(candidate_ref, kernel.discover())
        except ValueError:
            raise RuntimeApplyRejected("plugin_config_changed", "插件已变化") from None
        plugin_id = record.manifest.id
        model = kernel.config_schemas.model_for(plugin_id)
        schema = kernel.config_schemas.schema_for(plugin_id)
        if record.is_conflicting or model is None or schema is None:
            raise RuntimeApplyRejected(
                "plugin_config_unsupported", "插件配置暂不可编辑"
            )
        revision = self.catalog.revision(
            "schema", [candidate_ref, record.fingerprint, schema]
        )
        defaults = kernel.config_schemas.defaults_for(plugin_id) or {}
        return plugin_id, model, schema, defaults, revision

    def _field_revision(self, candidate, schema_revision):
        return lambda path, value: self.catalog.revision(
            "config_field", [candidate, schema_revision, path, value]
        )

    def read(self, candidate_ref: str) -> dict:
        """Capture the committed table, identity and safe projection synchronously."""
        try:
            plugin_id, _model, schema, defaults, schema_revision = self._source(
                candidate_ref
            )
            stored = read_plugin_table(self.private._settings.config_text, plugin_id)
            stored.pop(PLUGIN_ENABLED_CONFIG_KEY, None)
            projection = project_plugin_config(
                analyze_plugin_schema(schema),
                stored,
                defaults,
                reference_available=lambda value: not has_config_reference(
                    resolve_config_references(value)
                ),
                revision_for=self._field_revision(candidate_ref, schema_revision),
            )
            return ClientPluginConfigSnapshot(
                **projection.model_dump(),
                epoch=PROCESS_EPOCH,
                generation=self.private._app.generation,
                candidate_ref=candidate_ref,
                plugin_id=plugin_id,
                schema_revision=schema_revision,
                config_revision=self.catalog.revision(
                    "config", [candidate_ref, stored]
                ),
            ).model_dump()
        except Exception as error:
            raise safe_config_failure(error) from None

    async def patch(self, payload: dict, *, prepare_service, publish_service) -> dict:
        """Memo first, then resolve the exact current schema inside the apply lock."""
        request = PluginConfigPatch.model_validate(payload)
        # The reload target is selected inside derive. A callback is used instead
        # of capturing a mutable candidate/model while waiting for the lock.
        target = {}

        def derive(current_text):
            # Waiting for the settings owner does not retain an expired device
            # grant. Recheck before deriving any new write under that exact lock.
            caller = request_caller.get()
            if caller is not None:
                caller.recheck()
            plugin_id, model, schema, defaults, revision = self._source(
                request.candidate_ref
            )
            if revision != request.schema_revision:
                raise RuntimeApplyRejected(
                    "plugin_config_changed", "插件配置结构已变化"
                )
            stored = read_plugin_table(current_text, plugin_id)
            stored.pop(PLUGIN_ENABLED_CONFIG_KEY, None)
            values = apply_config_changes(
                analyze_plugin_schema(schema),
                stored,
                defaults,
                request.changes,
                revision_for=self._field_revision(request.candidate_ref, revision),
            )
            _persisted, merge = self.private._validated_replacement(
                model,
                plugin_id,
                values,
                preserve_raw=True,
                after_validation=lambda normalized: assert_explicit_clears(
                    normalized, request.changes
                ),
            )
            target["plugin_id"] = plugin_id
            return merge(current_text)

        try:
            result = await self.private._settings.apply(
                {
                    "operation_id": request.operation_id,
                    "expected_epoch": request.expected_epoch,
                },
                prepare_service=prepare_service,
                publish_service=publish_service,
                derive=DerivedWrite(
                    build_config_toml=derive,
                    fingerprint_payload={
                        "method": "plugin.config.patch",
                        "payload": payload,
                    },
                    reload_plugin=lambda: target["plugin_id"],
                ),
            )
            return {
                "operation_id": request.operation_id,
                "epoch": PROCESS_EPOCH,
                "generation": result["generation"],
                "changed": result["changed"],
            }
        except Exception as error:
            raise safe_config_failure(error) from None

    def operation(self, operation_id: str, expected_epoch: str) -> dict:
        """Return only safe receipt fields; private full SDK values stay in the memo."""
        receipt = self.private._settings.operation(operation_id, expected_epoch)
        result = receipt.get("result")
        return {
            "found": receipt["found"],
            "operation_id": operation_id,
            "epoch": PROCESS_EPOCH,
            "result": ({"operation_id": operation_id, **result} if result else None),
        }

    def invalidation(self, *, candidate_ref=None, plugin_id=None) -> dict | None:
        """Current committed identities only; a removed candidate has no config view."""
        if candidate_ref is None:
            kernel = self.private._plugin_kernel()
            matches = (
                [
                    record
                    for record in kernel.discover()
                    if record.manifest.id == plugin_id
                ]
                if kernel
                else []
            )
            if len(matches) != 1:
                return None
            candidate_ref = self.catalog.candidate_ref(matches[0])
        try:
            current_id, _model, _schema, _defaults, revision = self._source(
                candidate_ref
            )
        except RuntimeApplyRejected:
            return None
        stored = read_plugin_table(self.private._settings.config_text, current_id)
        stored.pop(PLUGIN_ENABLED_CONFIG_KEY, None)
        return {
            "epoch": PROCESS_EPOCH,
            "candidate_ref": candidate_ref,
            "schema_revision": revision,
            "config_revision": self.catalog.revision("config", [candidate_ref, stored]),
        }
