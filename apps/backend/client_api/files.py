"""Shared file preparation and resource requests, independent of the transport."""

from __future__ import annotations
from datetime import datetime, timezone
from pathlib import Path
import os
import re
from pydantic import TypeAdapter
from typing import Any
from .admission import PreparedPayload
from .contracts.resources import (
    ClientPreparedAttachment,
    FilePurpose,
    ClientFileContext,
    LocalFileImportRequest,
)
from .file_policy import file_policy
from .resources import ClientResources
from .uploads import RemoteUploads, UPLOAD_TTL_SECONDS
from desktop_bridge.operation_context import caller_scope


class ClientFiles:
    """One process owner holds upload pins through accepted dispatcher work."""

    def __init__(
        self,
        workspace: Path,
        roles: Any,
        sessions: Any,
        *,
        card_resource=None,
        card_borrow=None,
        conversations=None,
    ) -> None:
        self.workspace = workspace.resolve()
        self.uploads = RemoteUploads(workspace)
        self.resources = ClientResources(
            workspace,
            roles,
            sessions,
            uploads=self.uploads,
            card_resource=card_resource,
            card_borrow=card_borrow,
            conversations=conversations,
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
        role_draft_id: str | None = None,
    ) -> ClientPreparedAttachment:
        """Both input transports use the same validation and ownership record."""
        context = {"purpose": purpose}
        if role_id:
            context["roleId"] = role_id
        if role_draft_id is not None:
            context["roleDraftId"] = role_draft_id
        TypeAdapter(ClientFileContext).validate_python(context)
        if role_draft_id is not None:
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", role_draft_id):
                raise ValueError("角色草稿标识无效")
            if self.resources.roles.get_role(role_draft_id) is not None:
                raise ValueError("角色草稿已创建")
        elif (
            purpose not in {"role_card", "plugin_package"}
            and self.resources.roles.get_role(role_id) is None
        ):
            raise ValueError("角色不存在")
        identifier, _, _ = await self.uploads.receive(
            chunks,
            device_id=scope,
            role_id=role_id,
            purpose=purpose,
            role_draft_id=role_draft_id,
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
            payload = LocalFileImportRequest.model_validate(payload).model_dump()
            context = payload["context"]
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
                purpose=context["purpose"],
                role_id=context.get("roleId", ""),
                role_draft_id=context.get("roleDraftId"),
                name=payload.get("name") or source.name,
                content_type="",
                authorize=lambda: None,
            )
            return result.model_dump()
        return None

    def role_input(
        self,
        attachment_id: str,
        *,
        purpose: FilePurpose,
        role_id: str = "",
        draft_id: str | None = None,
    ) -> Path:
        """Resolve the exact prepared purpose, applicant and existing/draft target."""
        scope = caller_scope.get()
        record = self.uploads.describe(attachment_id, device_id=scope)
        if (
            record.get("purpose", "chat") != purpose
            or record.get("role_id", "") != role_id
            or record.get("role_draft_id") != draft_id
        ):
            raise ValueError("附件用途或角色目标不匹配")
        return self.uploads.resolve(attachment_id, device_id=scope, role_id=role_id)

    def check_role_card_cleanup(self, attachment_id: str) -> None:
        """Allow missing/expired cleanup without admitting a foreign or wrong-purpose input."""
        record = self.uploads.describe_for_cleanup(
            attachment_id, device_id=caller_scope.get()
        )
        if record is not None and (
            record.get("purpose", "chat") != "role_card"
            or record.get("role_id", "")
            or record.get("role_draft_id") is not None
        ):
            raise ValueError("附件用途或角色目标不匹配")

    def _prepare_role(self, method: str, payload: dict[str, Any]) -> PreparedPayload:
        scope = caller_scope.get()
        target = (
            payload.get("update", payload) if method == "roles.updateLocal" else payload
        )
        role_id = target.get("role_id", "")
        draft = method in {"roles.create", "roles.cardImport.commit"}
        pinned: list[str] = []
        result = dict(payload)
        target = dict(target)

        def pin(identifier: str, purpose: FilePurpose, *, card: bool = False) -> str:
            existing_id = "" if draft or card else role_id
            path = self.role_input(
                identifier,
                purpose=purpose,
                role_id=existing_id,
                draft_id=role_id if draft and not card else None,
            )
            self.uploads.pin(identifier, device_id=scope, role_id=existing_id)
            pinned.append(identifier)
            return str(path)

        def release() -> None:
            for identifier in pinned:
                self.uploads.release(identifier)

        try:
            if method == "roles.cardImport.preview":
                pin(payload["attachment_id"], "role_card", card=True)
            elif method == "roles.cardImport.commit":
                overrides = dict(payload.get("overrides") or {})
                if "avatar_attachment_id" in overrides:
                    identifier = overrides.pop("avatar_attachment_id")
                    overrides["avatar_source"] = (
                        pin(identifier, "role_asset") if identifier is not None else ""
                    )
                result["overrides"] = overrides
            elif method == "roles.assets.add":
                source = payload["source"]
                if source["kind"] == "prepared":
                    result["illustration_sources"] = [
                        pin(item, "role_asset") for item in source["attachment_ids"]
                    ]
                else:
                    ref = source["resource_id"]
                    address = self.resources.address(ref)
                    if address.get("kind") != "message":
                        raise ValueError("只能使用消息图片")
                    resource = self.resources.describe(ref, scope)
                    if resource.kind != "image" or resource.availability != "available":
                        raise ValueError("消息图片不可用")
                    result["illustration_sources"] = [
                        str(
                            self.resources.canonical(
                                self.resources.source(ref, scope)[0]
                            )
                        )
                    ]
            elif "avatar_attachment_id" in target:
                target["avatar_source"] = pin(
                    target.pop("avatar_attachment_id"), "role_asset"
                )
                if method == "roles.updateLocal":
                    result["update"] = target
                else:
                    result = target
        except BaseException:
            release()
            raise
        return PreparedPayload(result, lambda: None, release)

    def prepare(self, method: str, payload: dict[str, Any]) -> PreparedPayload:
        """Receipt precheck precedes this conversion; fingerprints retain input IDs."""
        if method in {
            "roles.create",
            "roles.update",
            "roles.updateLocal",
            "roles.assets.add",
            "roles.cardImport.preview",
            "roles.cardImport.commit",
        }:
            return self._prepare_role(method, payload)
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
