"""Shared file preparation and resource requests, independent of the transport."""

from __future__ import annotations
from datetime import datetime, timezone
from pathlib import Path
import os
from typing import Any
from .admission import PreparedPayload
from .contracts.resources import ClientPreparedAttachment, FilePurpose
from .file_policy import file_policy
from .resources import ClientResources
from .uploads import RemoteUploads, UPLOAD_TTL_SECONDS
from desktop_bridge.operation_context import caller_scope


class ClientFiles:
    """One process owner holds upload pins through accepted dispatcher work."""

    def __init__(
        self, workspace: Path, roles: Any, sessions: Any, *, card_resource=None
    ) -> None:
        self.workspace = workspace.resolve()
        self.uploads = RemoteUploads(workspace)
        self.resources = ClientResources(
            workspace,
            roles,
            sessions,
            uploads=self.uploads,
            card_resource=card_resource,
        )

    def describe(self, attachment_id: str, scope: str) -> ClientPreparedAttachment:
        """Expose an owned preparation without consuming it."""
        record = self.uploads.describe(attachment_id, device_id=scope)
        ref = self.resources.sign({"kind": "upload", "upload_id": attachment_id})
        return ClientPreparedAttachment(
            attachment_id=attachment_id,
            resource=self.resources.describe(ref, scope, fallback_name=record["name"]),
            purpose=record.get("purpose", "chat"),
            expires_at=datetime.fromtimestamp(
                record["created_at"] + UPLOAD_TTL_SECONDS, timezone.utc
            ).isoformat(),
        )

    async def receive(
        self,
        chunks,
        *,
        scope: str,
        role_id: str,
        purpose: FilePurpose,
        name: str,
        content_type: str,
        authorize,
    ) -> ClientPreparedAttachment:
        """Both input transports use the same validation and ownership record."""
        if purpose != "role_card" and self.resources.roles.get_role(role_id) is None:
            raise ValueError("角色不存在")
        identifier, _, _ = await self.uploads.receive(
            chunks,
            device_id=scope,
            role_id=role_id,
            purpose=purpose,
            name=name,
            content_type=content_type,
            authorize=authorize,
        )
        return self.describe(identifier, scope)

    async def handle(
        self, method: str, payload: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Structured controls share one implementation on local and paired clients."""
        scope = caller_scope.get()
        if method == "files.policy":
            return file_policy(payload["purpose"]).model_dump()
        if method == "files.describe":
            return {
                "attachments": [
                    self.describe(item, scope).model_dump()
                    for item in payload["attachment_ids"]
                ]
            }
        if method == "files.discard":
            for item in payload["attachment_ids"]:
                self.uploads.discard(item, device_id=scope)
            return {"discarded": payload["attachment_ids"]}
        if method == "resources.describe":
            return {
                "resources": [
                    self.resources.describe(item, scope).model_dump()
                    for item in payload["refs"]
                ]
            }
        if method == "resources.resolveLocal":
            if scope != "local":
                raise ValueError("仅本机资源交付可用")
            return self.resources.local(payload["ref"], scope).model_dump()
        if method == "files.importLocal":
            if scope != "local":
                raise ValueError("仅本机文件选择可用")
            source = Path(payload["source"])
            root = self.workspace / "private_runtime" / "imports" / "client-files"
            canonical = source.resolve(strict=True)
            if (
                root.resolve() != root
                or not root.resolve().is_relative_to(self.workspace)
                or not canonical.is_relative_to(root.resolve())
                or source.is_symlink()
            ):
                raise ValueError("文件必须来自本机受管选择目录")

            async def chunks():
                with source.open("rb") as stream:
                    initial = os.fstat(stream.fileno())
                    if (
                        source.resolve() != canonical
                        or initial.st_ino != canonical.stat().st_ino
                    ):
                        raise ValueError("选择的文件已变化")
                    while chunk := stream.read(64 * 1024):
                        yield chunk
                    if os.fstat(stream.fileno()).st_size != initial.st_size:
                        raise ValueError("选择的文件已变化")

            result = await self.receive(
                chunks(),
                scope=scope,
                purpose=payload["purpose"],
                role_id=payload.get("role_id", ""),
                name=payload.get("name") or source.name,
                content_type="",
                authorize=lambda: None,
            )
            return result.model_dump()
        return None

    def prepare(self, method: str, payload: dict[str, Any]) -> PreparedPayload:
        """Receipt precheck precedes this conversion; fingerprints retain input IDs."""
        scope, role_id = caller_scope.get(), str(payload.get("role_id", "")).strip()
        items = payload.get("media", []) if method == "chat.send" else []
        paths, pinned = [], []
        legacy = [Path(item).is_absolute() for item in items]
        if any(legacy):
            if scope != "local" or not all(legacy):
                raise ValueError("不能混用文件路径与准备引用")
            return PreparedPayload(payload, lambda: None, lambda: None)

        def release():
            for item in pinned:
                self.uploads.release(item)

        try:
            for item in items:
                record = self.uploads.describe(item, device_id=scope)
                if record.get("purpose", "chat") != "chat":
                    raise ValueError("附件用途不匹配")
                path = self.uploads.resolve(item, device_id=scope, role_id=role_id)
                self.uploads.pin(item, device_id=scope, role_id=role_id)
                pinned.append(item)
                paths.append(str(path))
        except BaseException:
            release()
            raise

        def accepted():
            for item in pinned:
                self.uploads.retain(item, device_id=scope, role_id=role_id)

        return PreparedPayload(
            {**payload, **({"media": paths} if items else {})}, accepted, release
        )
