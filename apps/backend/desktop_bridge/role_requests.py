"""One role request owner for all clients and the narrow native plugin adapter."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from core.roles import RoleAggregateService
from core.roles.profile_models import RoleProfile
from core.roles.mood_patch import normalize_mood_patch
from .operation_context import caller_scope
from .role_presenter import DesktopRolePresenter
from .role_card_export_service import DesktopRoleCardExportService


class DesktopRoleRequestHandler:
    """Apply public role edits and publish only persisted changes."""

    def __init__(
        self,
        *,
        role_service: RoleAggregateService,
        role_presenter: DesktopRolePresenter,
        card_import_service: Any | None = None,
        card_export_service: DesktopRoleCardExportService | None = None,
        publish_event: Callable[[dict[str, Any]], Awaitable[None]],
        model_options: Callable[[], Any] = lambda: (),
    ) -> None:
        self._role_service = role_service
        self._role_presenter = role_presenter
        self._card_import_service = card_import_service
        self._card_export_service = card_export_service
        self._publish_event = publish_event
        self._model_options = model_options

    async def _changed(self, role_id: str) -> None:
        await self._publish_event(
            {
                "id": "",
                "type": "event",
                "method": "roles.updated",
                "payload": {"role_id": role_id},
            }
        )

    async def handle(
        self, method: str, payload: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Notify persisted changes even if later cleanup or session work fails."""
        mutation = method in {
            "roles.create",
            "roles.update",
            "roles.updateLocal",
            "roles.delete",
            "roles.assets.add",
            "roles.assets.update",
            "roles.cardImport.commit",
        }
        target = (
            payload.get("update", payload) if method == "roles.updateLocal" else payload
        )
        role_id = str(target.get("role_id", ""))
        store = self._role_service.repository.store
        before_role = store.get_role(role_id) if mutation else None
        before = before_role.to_dict() if before_role is not None else None
        notified = False

        async def changed(changed_id: str) -> None:
            nonlocal notified
            notified = True
            await self._changed(changed_id)

        try:
            return await self._handle(method, payload, changed)
        except BaseException as error:
            if mutation and not notified:
                try:
                    after_role = store.get_role(role_id)
                    after = after_role.to_dict() if after_role is not None else None
                    if before != after:
                        await changed(role_id)
                except BaseException as notification_error:
                    error.add_note(f"已提交角色的更新通知失败: {notification_error}")
            raise

    async def _handle(
        self,
        method: str,
        payload: dict[str, Any],
        changed: Callable[[str], Awaitable[None]],
    ) -> dict[str, Any] | None:
        """Requests arrive validated and with owned preparations held by the dispatcher."""
        service = self._role_service
        if method == "roles.list":
            return {
                "roles": [
                    self._role_presenter.serialize(role)
                    for role in service.repository.list_roles()
                ]
            }
        if method == "roles.modelOptions":
            return {
                "registrations": [
                    {"id": item.id, "model": item.model, "effort": item.effort}
                    for item in self._model_options()
                ]
            }
        if method == "roles.create":
            profile = RoleProfile.from_legacy(
                system_prompt=payload["system_prompt"],
                background=payload.get("background", ""),
            ).to_dict()
            profile["character"].update(payload.get("profile", {}).get("character", {}))
            runtime_patch = dict(payload.get("runtime_patch", {}))
            bindings = runtime_patch.get("mood_illustration_bindings", {})
            if any(value is not None for value in bindings.values()):
                raise ValueError("新角色尚无可绑定的素材")
            if "mood_illustration_bindings" in runtime_patch:
                runtime_patch["mood_illustration_bindings"] = {}
            normalize_mood_patch(runtime_patch, {}, runtime_patch, set())
            aggregate = await service.create_role_async(
                role_id=payload["role_id"],
                name=payload["name"],
                system_prompt=payload["system_prompt"],
                description=payload.get("description", ""),
                background=payload.get("background", ""),
                profile=profile,
                runtime_config=runtime_patch,
                avatar_source=payload.get("avatar_source"),
            )
            await changed(aggregate.role.id)
            return {"role": self._role_presenter.serialize(aggregate.role)}
        if method.startswith("roles.cardImport."):
            if self._card_import_service is None:
                raise RuntimeError("role card import service unavailable")
            handlers = {
                "roles.cardImport.preview": self._card_import_service.preview,
                "roles.cardImport.commit": self._card_import_service.commit,
                "roles.cardImport.cancel": self._card_import_service.cancel,
            }
            if method not in handlers:
                return None
            result = await handlers[method](payload)
            if method == "roles.cardImport.commit":
                role_id = result["role"]["id"]
                await changed(role_id)
                result["role"] = self._role_presenter.serialize(
                    service.repository.get_required(role_id)
                )
            return result
        if method.startswith("roles.cardExport."):
            if self._card_export_service is None:
                raise RuntimeError("role card export service unavailable")
            handlers = {
                "roles.cardExport.preview": self._card_export_service.preview,
                "roles.cardExport.release": self._card_export_service.release,
            }
            if method not in handlers:
                return None
            return await handlers[method](payload)
        if method in {"roles.update", "roles.updateLocal"}:
            extensions: dict[str, Any] = {}
            if method == "roles.updateLocal":
                if caller_scope.get() != "local":
                    raise ValueError("插件角色扩展仅本机可用")
                extensions = {
                    "plugin_drafts": payload.get("plugin_drafts"),
                    "runtime_unset": payload.get("runtime_unset"),
                }
                runtime_patch = {
                    **payload.get("runtime_set", {}),
                    **payload["update"].get("runtime_patch", {}),
                }
                payload = payload["update"]
            else:
                runtime_patch = payload.get("runtime_patch")
            fields = dict(payload.get("fields", {}))
            profile_patch = fields.pop("profile", None)
            aggregate = await service.update_role_async(
                payload["role_id"],
                **fields,
                profile_patch=profile_patch,
                runtime_patch=runtime_patch,
                avatar_source=payload.get("avatar_source"),
                **extensions,
            )
            await changed(aggregate.role.id)
            return {"role": self._role_presenter.serialize(aggregate.role)}
        if method == "roles.assets.add":
            aggregate = await service.update_role_async(
                payload["role_id"],
                illustration_sources=payload["illustration_sources"],
                illustration_category_id=payload.get("category_id"),
            )
            await changed(aggregate.role.id)
            return {"role": self._role_presenter.serialize(aggregate.role)}
        if method == "roles.assets.update":
            required = list(payload.get("removed_asset_keys", [])) + list(
                payload.get("asset_category_bindings", {})
            )
            changes: dict[str, Any] = {
                "asset_categories": payload.get("asset_categories"),
                "asset_category_bindings_patch": payload.get("asset_category_bindings"),
                "removed_illustrations": payload.get("removed_asset_keys"),
                "runtime_patch": payload.get("runtime_patch"),
            }
            for key, internal, clearing in (
                ("avatar_asset_key", "avatar_asset", "clear_avatar"),
                (
                    "chat_background_asset_key",
                    "chat_background",
                    "clear_chat_background",
                ),
            ):
                if key in payload:
                    if payload[key] is None:
                        changes[clearing] = True
                    else:
                        required.append(payload[key])
                        changes[internal] = payload[key]
            aggregate = await service.update_role_async(
                payload["role_id"], required_asset_keys=required, **changes
            )
            await changed(aggregate.role.id)
            return {"role": self._role_presenter.serialize(aggregate.role)}
        if method == "roles.delete":
            role_id = payload["role_id"]
            service.repository.get_required(role_id)
            deleted_accounts = (
                await service.repository.store.accounts.delete_role_accounts(role_id)
            )
            deleted, session_deleted = service.delete_role(role_id)
            await changed(role_id)
            return {
                "deleted": deleted,
                "session_deleted": session_deleted,
                "deleted_accounts": deleted_accounts,
            }
        return None
