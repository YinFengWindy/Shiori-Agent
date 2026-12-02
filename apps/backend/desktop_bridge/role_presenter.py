from __future__ import annotations

from collections.abc import Callable
from typing import Any

from client_api.contracts.models import ClientRole
from client_api.resources import ClientResources
from desktop_bridge.operation_context import caller_scope
from shiori_sdk.values import normalize_rel_path


class DesktopRolePresenter:
    """Builds desktop-safe role payloads without owning role operations."""

    def __init__(
        self,
        role_store: Any,
        *,
        resources: ClientResources | None = None,
        last_message_for_role: Callable[[str], dict[str, Any] | None] | None = None,
    ) -> None:
        self._role_store = role_store
        self._resources = resources
        self._last_message_for_role = last_message_for_role

    def serialize(self, role: Any) -> dict[str, Any]:
        """Returns role fields plus desktop asset and runtime state views."""
        payload = {
            "id": role.id,
            "name": role.name,
            "description": role.description,
            "system_prompt": role.system_prompt,
            "background": role.background,
            "profile": role.profile.to_dict(),
            "runtime_config": dict(role.runtime_config),
            "memory_init_state": dict(role.memory_init_state),
            "avatar": normalize_rel_path(role.avatar),
            "chat_background": normalize_rel_path(role.chat_background),
            "illustrations": [
                normalize_rel_path(path) or "" for path in role.illustrations
            ],
            "asset_categories": [
                category.to_dict() for category in role.asset_categories
            ],
            "asset_category_bindings": {
                normalize_rel_path(path): category
                for path, category in role.asset_category_bindings.items()
                if normalize_rel_path(path)
            },
            "created_at": role.created_at,
            "updated_at": role.updated_at,
        }
        avatar = payload.get("avatar")
        illustrations = payload.get("illustrations") or []
        payload["avatar_abs"] = (
            str((self._role_store.roles_dir / avatar).resolve())
            if isinstance(avatar, str) and avatar
            else None
        )
        chat_background = payload.get("chat_background")
        payload["chat_background_abs"] = (
            str((self._role_store.roles_dir / chat_background).resolve())
            if isinstance(chat_background, str) and chat_background
            else None
        )
        payload["illustrations_abs"] = [
            str((self._role_store.roles_dir / relative_path).resolve())
            for relative_path in illustrations
            if isinstance(relative_path, str) and relative_path
        ]
        if self._resources is not None:

            def descriptor(slot, key):
                ref = self._resources.sign(
                    {"kind": "role", "role_id": role.id, "slot": slot, "key": key}
                )
                return self._resources.describe(
                    ref,
                    caller_scope.get(),
                    fallback_name=str(key).replace("\\", "/").rsplit("/", 1)[-1],
                ).model_dump()

            payload["avatar_resource"] = (
                descriptor("avatar", role.avatar) if role.avatar else None
            )
            payload["chat_background_resource"] = (
                descriptor("chat_background", role.chat_background)
                if role.chat_background
                else None
            )
            payload["illustration_resources"] = [
                {"asset_key": key, "resource": descriptor("illustration", key)}
                for key in role.illustrations
            ]
        payload["plugin_state"] = self._role_store.extensions.project(role.id)
        if self._last_message_for_role is not None:
            # Chat list preview: the newest message of the role's single session.
            payload["last_message"] = self._last_message_for_role(role.id)
        return ClientRole.model_validate(payload).model_dump(exclude_unset=True)
