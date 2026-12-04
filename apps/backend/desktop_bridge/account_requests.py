"""Bridge commands over the account index of the loaded plugins."""

from __future__ import annotations

from typing import Any

from core.accounts import AccountRegistry
from shiori_sdk.accounts.models import AccountSnapshot
from shiori_sdk.accounts.rules import response_rules_to_dict


def _serialize(snapshot: AccountSnapshot, version: str) -> dict[str, Any]:
    row = snapshot.record
    return {
        "id": row.id,
        "account_version": version,
        "plugin_id": row.plugin_id,
        "platform": row.platform,
        "platform_account_id": row.platform_account_id,
        "config_ref": row.config_ref,
        "display_name": row.display_name,
        "avatar_url": row.avatar_url,
        "role_id": row.role_id,
        "runtime_active": snapshot.runtime_active,
        "connection": snapshot.connection,
        "capabilities": sorted(snapshot.capabilities),
        "error": "账号连接失败，请查看主机日志" if snapshot.error else "",
        "response_rules": response_rules_to_dict(row.response_rules),
    }


class DesktopAccountRequestHandler:
    """Exposes the account index to the desktop bridge."""

    def __init__(self, accounts: AccountRegistry) -> None:
        self._accounts = accounts

    async def handle(
        self, method: str, payload: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Handles account listing, detail, response rules, and deletion."""
        if method == "accounts.list":
            role_id = str(payload["role_id"])
            return {
                "accounts": [
                    _serialize(snapshot, version)
                    for snapshot, version in self._accounts.list_versioned(role_id)
                ]
            }
        if method == "accounts.get":
            snapshot, version = self._accounts.get_versioned(
                str(payload["account_id"]), str(payload["role_id"])
            )
            return {"account": _serialize(snapshot, version)}
        if method == "accounts.rules.set":
            account_id = str(payload["account_id"])
            snapshot = self._accounts.patch_response_rules(
                account_id,
                role_id=payload["role_id"],
                account_version=payload["account_version"],
                patch=payload["patch"],
            )
            return {"account": _serialize(snapshot, payload["account_version"])}
        if method == "accounts.delete":
            account_id = str(payload.get("account_id") or "").strip()
            role_id = str(payload.get("role_id") or "").strip()
            if not account_id or not role_id:
                raise ValueError("account_id 和 role_id 不能为空")
            await self._accounts.delete(
                account_id, role_id=role_id, account_version=payload["account_version"]
            )
            return {
                "account_id": account_id,
                "account_version": payload["account_version"],
            }
        return None
