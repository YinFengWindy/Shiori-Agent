"""Owner-only, persisted main-chat notifications for desktop and paired clients."""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable
from typing import Any

from client_api.resources import ClientResources
from conversation.context_scope import in_desktop_view
from core.roles import RoleAggregateService, RoleRecord
from session.manager.models import message_thread_id
from session.store import SessionStore
from shiori_sdk.redaction import redact_secrets

from .operation_context import request_caller
from .resource_descriptors import message_resource, role_resource

# A notification can appear on a locked screen. Withhold the whole excerpt for
# paths/URLs and credential-bearing lines instead of guessing where values end.
_PRIVATE = re.compile(
    r"[/\\]|(?:data|file):|(?:cookie|authorization|password|token|secret|api[_-]?key)"
    r"[\"']?\s*[:=]|bearer\s+",
    re.IGNORECASE,
)


def _preview(content: str, kind: str) -> str:
    text = " ".join(content.split())
    if not text or _PRIVATE.search(text) or redact_secrets(text) != text:
        return {"cg": "[CG]", "image": "[图片]", "text": "新消息"}[kind]
    return text[:160]


def _visible(role_id: str, row: dict[str, Any]) -> bool:
    metadata = row["metadata"]
    return (
        row["role"] in ("assistant", "user")
        and in_desktop_view(role_id, message_thread_id(row))
        and not row["streaming"]
        and not metadata.get("streaming")
        and (row["delivery_status"] or metadata.get("delivery_status"))
        not in {"pending", "failed", "uncertain"}
        and bool(row["content"].strip() or row["media"])
    )


class DesktopNotificationRequestHandler:
    """Project only the current owner's roles; never consult live turn drafts."""

    def __init__(
        self,
        *,
        roles: RoleAggregateService,
        store: SessionStore,
        resources: ClientResources,
        publish_event: Callable[[dict[str, Any]], Awaitable[None]],
    ) -> None:
        self._roles = roles
        self._store = store
        self._resources = resources
        self._publish_event = publish_event

    async def handle(
        self, method: str, payload: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Serve authenticated scans and publish an invalidation only after commit."""
        if method not in {
            "notifications.sync",
            "notifications.page",
            "notifications.read",
        }:
            return None
        caller = request_caller.get()
        if caller is None or caller.authority not in {"local_owner", "paired_owner"}:
            raise ValueError("通知请求需要已认证的客户端")
        caller.recheck()
        if method == "notifications.sync":
            return self._sync(payload["_instance_id"])

        role = self._roles.repository.get_required(payload["role_id"])
        key = self._roles.sessions.derive_session_key(role.id)
        if role.id != payload["role_id"] or key != payload["session_key"]:
            raise ValueError("role_id 与 session_key 不匹配")
        if method == "notifications.page":
            return self._store.notification_page(
                key,
                generation=payload["generation"],
                after_seq=payload["after_seq"],
                through_seq=payload["through_seq"],
                active_ids=payload["active_ids"],
                project=self._projector(role),
            )

        state, advanced = self._store.advance_notification_read(
            key,
            message_id=payload["message_id"],
            timestamp=payload["timestamp"],
            visible=lambda row: _visible(role.id, row),
        )
        state["role_id"] = role.id
        if advanced:
            await self._publish_event(
                {
                    "type": "event",
                    "id": "",
                    "method": "notifications.changed",
                    "payload": state,
                }
            )
        return state

    def _sync(self, instance_id: str) -> dict[str, Any]:
        # Pin the session snapshot while authorizing against one manifest. The
        # role repository treats a missing file as an empty workspace; a feed
        # cannot do that because absence would withdraw every existing alert.
        repository = self._roles.repository
        with self._store.transaction(), repository.store.lock:
            if not repository.store.manifest_path.is_file():
                raise ValueError("角色清单不可用，请重新同步")
            roles = {
                self._roles.sessions.derive_session_key(role.id): role.id
                for role in repository.list_roles()
            }
            heads = self._store.notification_heads(roles.keys())
        return {
            "instance_id": instance_id,
            "sessions": [
                {**head, "role_id": roles[head["session_key"]]} for head in heads
            ],
        }

    def _projector(self, role: RoleRecord):
        # Bound repeated display text before paging it across the notification socket.
        title = role.name[:100]
        avatar = (
            role_resource(self._resources, role.id, "avatar", role.avatar)
            if role.avatar
            else None
        )

        def project(row: dict[str, Any]) -> dict[str, Any] | None:
            metadata = row["metadata"]
            if (
                not _visible(role.id, row)
                or row["imported"]
                or metadata.get("imported")
                or metadata.get("source") in {"import", "history_import"}
            ):
                return None
            image = None
            kind = "text"
            for index, location in enumerate(row["media"]):
                resource = message_resource(
                    self._resources, role.id, row["id"], index, location
                )
                if resource.kind == "image":
                    kind = "cg" if metadata.get("scene_cg") is True else "image"
                    if resource.availability == "available":
                        image = resource.model_dump()
                        break
            return {
                "message_id": row["id"],
                "seq": row["seq"],
                "role_name": title,
                "preview": _preview(row["content"], kind),
                "kind": kind,
                "avatar": (
                    avatar.model_dump()
                    if avatar and avatar.availability == "available"
                    else None
                ),
                "image": image,
            }

        return project
