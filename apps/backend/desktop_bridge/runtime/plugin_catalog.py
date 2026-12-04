"""Opaque exact-candidate identity and safe management views over the real roster."""

import hashlib
import hmac
import json
import secrets
from collections.abc import Iterable
from typing import Any

from agent.plugin_host.record import PluginRecord
from client_api.contracts.plugins import ClientPluginCatalog
from desktop_bridge.operation_context import PROCESS_EPOCH


class PluginCatalog:
    """No second directory: resolve references only against the owner's current records."""

    def __init__(self) -> None:
        self._key = secrets.token_bytes(32)

    def revision(self, kind: str, value: Any) -> str:
        """Keyed identities cannot reveal paths or enable offline guessing of secrets."""
        raw = json.dumps(
            [PROCESS_EPOCH, kind, value],
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode()
        return hmac.new(self._key, raw, hashlib.sha256).hexdigest()

    def candidate_ref(self, record: PluginRecord) -> str:
        """The same real record has one opaque target in private and public views."""
        return self.revision("candidate", [record.source, record.candidate_id])

    def trust_ref(self, record: PluginRecord) -> str | None:
        """Trust separately binds the exact admitted content fingerprint."""
        return (
            self.revision("trust", [self.candidate_ref(record), record.fingerprint])
            if record.fingerprint
            else None
        )

    def resolve(self, reference: str, records: Iterable[PluginRecord]) -> PluginRecord:
        """An obsolete or foreign target cannot silently alias a same-ID candidate."""
        record = next(
            (
                record
                for record in records
                if hmac.compare_digest(self.candidate_ref(record), reference)
            ),
            None,
        )
        if record is None:
            raise ValueError("插件候选已变化，请重新读取")
        return record

    def add_private_refs(
        self, rows: list[dict], records: Iterable[PluginRecord]
    ) -> list[dict]:
        """Add compatibility fields without replacing private frontend/bootstrap data."""
        current = {record.candidate_id: record for record in records}
        for row in rows:
            record = current.get(row["candidate_id"])
            row.update(
                candidate_ref=self.candidate_ref(record) if record else None,
                trust_ref=self.trust_ref(record) if record else None,
            )
        return rows

    def project(
        self, rows: list[dict], records: Iterable[PluginRecord], generation: int
    ) -> dict:
        """Keep conflicts and journal/source rows without granting fabricated targets."""
        current = {record.candidate_id: record for record in records}
        projected = []
        for row in rows:
            record = current.get(row["candidate_id"])
            candidate = self.candidate_ref(record) if record else None
            unique = (
                record is not None
                and sum(
                    item.manifest.id == record.manifest.id for item in current.values()
                )
                == 1
            )
            diagnostic = row.get("diagnostic")
            pending_action = row.get("pending_operation")
            package_error = row.get("package_operation_error")
            dependencies = (
                []
                if record is None
                else [
                    *(
                        {"plugin_id": name, "required": True}
                        for name in record.manifest.dependencies
                    ),
                    *(
                        {"plugin_id": name, "required": False}
                        for name in record.manifest.optional_dependencies
                    ),
                ]
            )
            pending = None
            if pending_action:
                pending = {
                    "action": pending_action,
                    "version": row.get("pending_version", ""),
                    "status": "pending",
                    "error": "",
                }
            elif package_error:
                # A historical journal error has no trustworthy public exception text.
                diagnostic = {"code": "package_failed"}
            if row.get("package_operation_status") == "failed":
                pending = {
                    "action": row["package_operation_action"],
                    "version": row["package_operation_version"],
                    "status": "failed",
                    "error": "插件包应用失败，请检查主机插件状态",
                }
            projected.append(
                {
                    "entry_ref": candidate
                    or self.revision(
                        "readonly-entry", [row.get("source"), row.get("candidate_id")]
                    ),
                    "candidate_ref": candidate,
                    "trust_ref": self.trust_ref(record) if record else None,
                    "plugin_id": row["id"],
                    "name": row["name"],
                    "description": str(
                        (record.manifest.desc or "")
                        if record
                        else row.get("description", "")
                    )[:2048],
                    "version": row.get("version", ""),
                    "source": row["source"],
                    "location_label": (
                        "内置插件" if row["source"] == "builtin" else "工作区插件"
                    ),
                    "category": row["category"],
                    "state": row["state"],
                    "enabled": bool(row["enabled"]),
                    "can_toggle": record is not None and bool(row.get("can_toggle")),
                    "can_trust": record is not None and bool(row.get("can_trust")),
                    "trusted": bool(row.get("trusted")),
                    "supports_hot_unload": bool(row.get("supports_hot_unload")),
                    "trust_pending_restart": bool(row.get("trust_pending_restart")),
                    "activation_pending": bool(row.get("pending_renderer_kinds")),
                    "renderer_failed": bool(
                        diagnostic
                        and diagnostic.get("code")
                        in {
                            "renderer_ui_failed",
                            "renderer_background_failed",
                            "renderer_surface_failed",
                        }
                    ),
                    "account_error_count": len(row.get("account_errors", [])),
                    "diagnostic": (
                        {
                            "code": str(diagnostic.get("code") or "plugin_unavailable"),
                            "message": "插件当前不可用，请检查主机插件状态",
                        }
                        if diagnostic
                        else None
                    ),
                    "channels": (
                        [
                            declaration.to_dict()
                            for declaration in record.manifest.channels
                        ]
                        if record
                        else []
                    ),
                    "dependencies": dependencies,
                    "has_config_schema": bool(row.get("has_config_schema")),
                    "has_custom_entry": bool(record and record.manifest.frontend_entry),
                    "account_managed_schema": "accounts" in row.get("inject", []),
                    "can_uninstall": bool(
                        unique
                        and record
                        and record.source == "workspace"
                        and not pending_action
                    ),
                    "can_update": bool(
                        unique
                        and record
                        and record.source == "workspace"
                        and not pending_action
                    ),
                    "pending": pending,
                }
            )
        return ClientPluginCatalog.model_validate(
            {
                "epoch": PROCESS_EPOCH,
                "generation": generation,
                "revision": self.revision("catalog", projected),
                "plugins": projected,
            }
        ).model_dump()
