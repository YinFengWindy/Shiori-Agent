"""Stable signed business positions, resolved by their actual data owners."""

from __future__ import annotations
import base64
import hashlib
import hmac
import json
import os
import mimetypes
import secrets
from pathlib import Path
from urllib.parse import quote
from typing import Any, TYPE_CHECKING
from collections.abc import Callable
from dataclasses import dataclass
from conversation.context_scope import in_desktop_view
from session.manager.models import message_thread_id
from session.media_assets import original_media_path
from .contracts.resources import ClientResource, ClientLocalResource
from .uploads import RemoteUploads
from .file_policy import MAX_FILE_BYTES, MAX_CARD_BYTES

if TYPE_CHECKING:
    from .diagnostics import ClientDiagnostics


@dataclass(frozen=True)
class ResourceReadLease:
    """The original file descriptor and the owning temporary resource's release."""

    resource: ClientLocalResource
    release: Callable[[], None]
    validate: Callable[[], ClientLocalResource]


class ClientResources:
    """Resource IDs carry no file paths and never replace owner authorization."""

    def __init__(
        self,
        workspace: Path,
        role_store: Any,
        session_store: Any,
        *,
        uploads: RemoteUploads | None = None,
        card_resource: Callable[[dict, str], tuple[Path, str]] | None = None,
        card_borrow: Callable | None = None,
        conversations=None,
    ) -> None:
        self.workspace = workspace.resolve()
        self.roles = role_store
        self.sessions = session_store
        self.uploads = uploads
        self.card_resource = card_resource
        self.card_borrow = card_borrow
        self.diagnostics: ClientDiagnostics | None = None
        self.conversations = conversations
        directory = self.workspace / "private_runtime" / "client-resources"
        directory.mkdir(parents=True, exist_ok=True)
        if not directory.resolve().is_relative_to(self.workspace):
            raise ValueError("资源目录无效")
        key_path = directory / "identity.key"
        if key_path.is_symlink():
            raise ValueError("资源身份文件无效")
        temporary = directory / (secrets.token_hex(16) + ".key")
        try:
            temporary.write_bytes(secrets.token_bytes(32))
            try:
                os.link(temporary, key_path)
            except FileExistsError:
                pass
        finally:
            temporary.unlink(missing_ok=True)
        self._key = key_path.read_bytes()
        if len(self._key) != 32:
            raise ValueError("资源身份文件无效")

    def sign(self, owner: dict[str, Any]) -> str:
        """Issue a stable opaque reference to a known business position."""
        data = json.dumps(
            owner, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode()
        encoded = base64.urlsafe_b64encode(data).decode().rstrip("=")
        digest = hmac.new(self._key, data, hashlib.sha256).hexdigest()
        return encoded + "." + digest

    def address(self, ref: str) -> dict[str, Any]:
        """Reject tampered addresses before any owner or filesystem lookup."""
        try:
            encoded, digest = ref.rsplit(".", 1)
            data = base64.b64decode(
                encoded + "=" * (-len(encoded) % 4), altchars=b"-_", validate=True
            )
            if not hmac.compare_digest(
                hmac.new(self._key, data, hashlib.sha256).hexdigest(), digest
            ):
                raise ValueError("资源引用无效")
            result = json.loads(data)
            if not isinstance(result, dict):
                raise ValueError("资源引用无效")
            return result
        except (ValueError, TypeError, UnicodeError) as exc:
            raise ValueError("资源引用无效") from exc

    def require_scene_cg(self, ref: str) -> None:
        """Only an explicitly marked assistant scene may supply notification pixels."""
        owner = self.address(ref)
        if owner.get("kind") != "message":
            raise FileNotFoundError("场景图不可用")
        store = self.sessions() if callable(self.sessions) else self.sessions
        row = store.get_message(owner["message_id"])
        if (
            not row
            or row.get("role") != "assistant"
            or (row.get("metadata") or {}).get("scene_cg") is not True
        ):
            raise FileNotFoundError("场景图不可用")

    def source(self, ref: str, scope: str) -> tuple[Path, str]:
        """Resolve through current membership, never a client-supplied path."""
        owner = self.address(ref)
        kind = owner.get("kind")
        from .phone_resources import PHONE_KINDS, phone_resource_source

        if kind in PHONE_KINDS:
            return phone_resource_source(self, owner)
        if kind == "message":
            role_id = owner["role_id"]
            store = self.sessions() if callable(self.sessions) else self.sessions
            message = store.get_message(owner["message_id"])
            if (
                self.roles.get_role(role_id) is None
                or message is None
                or message.get("session_key") != "role:" + role_id
                or not in_desktop_view(role_id, message_thread_id(message))
            ):
                raise FileNotFoundError("消息资源不可用")
            index = owner["index"]
            media = message.get("media") or []
            if type(index) is not int or index < 0 or index >= len(media):
                raise FileNotFoundError("消息资源不可用")
            path = Path(media[index])
            return path, path.name
        if kind == "role":
            role = self.roles.get_role(owner["role_id"])
            if role is None:
                raise FileNotFoundError("角色资源不可用")
            slot, key = owner["slot"], owner["key"]
            valid = (
                key in role.illustrations
                if slot == "illustration"
                else key == getattr(role, slot, None)
            )
            if (
                slot not in {"illustration", "avatar", "chat_background"}
                or not key
                or not valid
            ):
                raise FileNotFoundError("角色资源不可用")
            path = self.roles.roles_dir / key
            return path, path.name
        if kind == "upload":
            if self.uploads is None:
                raise FileNotFoundError("附件服务不可用")
            record = self.uploads.describe(owner["upload_id"], device_id=scope)
            return self.uploads._asset(owner["upload_id"], record), record["name"]
        if kind == "diagnostic":
            if self.diagnostics is None:
                raise FileNotFoundError("诊断报告服务不可用")
            return self.diagnostics.resolve(owner, scope)
        if kind in {"card_preview", "export"}:
            if self.card_resource is None:
                raise FileNotFoundError("卡片资源不可用")
            return self.card_resource(owner, scope)
        raise ValueError("资源种类无效")

    def canonical(
        self,
        path: Path,
        *,
        read_limit_bytes: int = MAX_FILE_BYTES,
        avatar_owner: bool = False,
        diagnostic_owner: bool = False,
    ) -> Path:
        """Require both a managed root and its current target to remain owned."""
        roots = [
            self.workspace / value
            for value in (
                "roles/assets",
                "imports",
                "media",
                "plugin-data",
                "sessions/media",
                "private_runtime/imports/role-cards",
                "private_runtime/client-card-resources",
            )
        ]
        if avatar_owner:
            roots = [self.workspace / "private_runtime/channel-avatars"]
        if diagnostic_owner:
            if self.diagnostics is None:
                raise FileNotFoundError("诊断报告服务不可用")
            roots = [self.diagnostics.root]
        resolved = path.resolve(strict=True)
        if not resolved.is_relative_to(self.workspace) or not any(
            root.resolve().is_relative_to(self.workspace)
            and resolved.is_relative_to(root.resolve())
            for root in roots
        ):
            raise FileNotFoundError("资源位置无效")
        if not resolved.is_file() or resolved.stat().st_size > read_limit_bytes:
            raise FileNotFoundError("资源不可用")
        return resolved

    def describe(
        self, ref: str, scope: str, *, fallback_name: str = ""
    ) -> ClientResource:
        """A missing resource retains its signed position in the original list."""
        self.address(ref)
        try:
            path, name = self.source(ref, scope)
            resolved = self.canonical(
                path,
                read_limit_bytes=self.read_limit(ref, scope),
                avatar_owner=self.address(ref).get("kind")
                in {"phone_chat_avatar", "phone_sender_avatar", "identity_avatar"},
                diagnostic_owner=self.address(ref).get("kind") == "diagnostic",
            )
            stat = resolved.stat()
            original = original_media_path(self.workspace, str(resolved))
            source_id = hmac.new(
                self._key, original.encode(), hashlib.sha256
            ).hexdigest()
            mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
            return ClientResource(
                id=ref,
                version=f"{stat.st_mtime_ns}:{stat.st_size}",
                name=name,
                mime_type=mime,
                kind=(
                    "image"
                    if mime.startswith("image/")
                    else "audio" if mime.startswith("audio/") else "file"
                ),
                size_bytes=stat.st_size,
                availability="available",
                source_id=source_id,
                url="shiori-asset://resource/" + quote(ref, safe=""),
            )
        except (FileNotFoundError, OSError):
            name = fallback_name or "不可用文件"
            mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
            return ClientResource(
                id=ref,
                version="",
                name=name,
                mime_type=mime,
                kind=(
                    "image"
                    if mime.startswith("image/")
                    else "audio" if mime.startswith("audio/") else "file"
                ),
                size_bytes=None,
                availability="missing",
                source_id=None,
                url=None,
            )

    def read_limit(self, ref: str, scope: str) -> int:
        """Limits come from the verified owner, never a native caller hint."""
        owner = self.address(ref)
        if owner.get("kind") == "diagnostic":
            return 1024 * 1024
        if owner.get("kind") in {
            "phone_chat_avatar",
            "phone_sender_avatar",
            "identity_avatar",
        }:
            from core.channel_avatars import MAX_AVATAR_BYTES

            return MAX_AVATAR_BYTES
        if owner.get("kind") == "export":
            return MAX_CARD_BYTES
        if owner.get("kind") == "upload" and self.uploads is not None:
            record = self.uploads.describe(owner["upload_id"], device_id=scope)
            if record.get("purpose") == "role_card":
                return MAX_CARD_BYTES
        return MAX_FILE_BYTES

    def local(self, ref: str, scope: str) -> ClientLocalResource:
        """Native delivery rechecks these exact file identity values after opening."""
        path, name = self.source(ref, scope)
        limit = self.read_limit(ref, scope)
        canonical = self.canonical(
            path,
            read_limit_bytes=limit,
            avatar_owner=self.address(ref).get("kind")
            in {"phone_chat_avatar", "phone_sender_avatar", "identity_avatar"},
            diagnostic_owner=self.address(ref).get("kind") == "diagnostic",
        )
        stat = canonical.stat()
        return ClientLocalResource(
            path=str(path),
            canonical_path=str(canonical),
            name=name,
            mime_type=mimetypes.guess_type(name)[0] or "application/octet-stream",
            size_bytes=stat.st_size,
            version=f"{stat.st_mtime_ns}:{stat.st_size}",
            device=str(stat.st_dev),
            inode=str(stat.st_ino),
            read_limit_bytes=limit,
        )

    def borrow(self, ref: str, scope: str) -> ResourceReadLease:
        """Borrow temporary owners; persistent assets still recheck their live membership."""
        owner = self.address(ref)
        kind = owner.get("kind")

        def release():
            return None

        temporary = kind in {"diagnostic", "card_preview", "export"}
        if kind == "diagnostic":
            if self.diagnostics is None:
                raise FileNotFoundError("诊断报告服务不可用")
            release = self.diagnostics.borrow(owner, scope)
        elif kind == "upload" and self.uploads is not None:
            record = self.uploads.describe(owner["upload_id"], device_id=scope)
            self.uploads.pin(
                owner["upload_id"], device_id=scope, role_id=record["role_id"]
            )
            released = False

            def release():
                nonlocal released
                if not released:
                    self.uploads.release(owner["upload_id"])
                    released = True

        elif kind in {"card_preview", "export"}:
            if self.card_borrow is None:
                raise FileNotFoundError("卡片资源借用服务不可用")
            release = self.card_borrow(owner, scope)
        try:
            resource = self.local(ref, scope)
        except BaseException:
            release()
            raise
        return ResourceReadLease(
            resource=resource,
            release=release,
            validate=(
                (lambda: resource) if temporary else lambda: self.local(ref, scope)
            ),
        )
