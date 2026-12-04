"""Bounded authenticated image staging with durable, device-owned references."""

from __future__ import annotations

import asyncio
import json
import re
import secrets
import time
from collections.abc import AsyncIterator, Callable
from pathlib import Path

from PIL import Image, UnidentifiedImageError
from .file_policy import validate_file, file_policy
from .contracts.resources import FilePurpose
from shiori_sdk.files.text import atomic_save_text

UPLOAD_TTL_SECONDS = 24 * 60 * 60
_FORMATS = {
    "PNG": (".png", "image/png"),
    "JPEG": (".jpg", "image/jpeg"),
    "WEBP": (".webp", "image/webp"),
    "GIF": (".gif", "image/gif"),
    "BMP": (".bmp", "image/bmp"),
}
_TOKEN = re.compile(r"^[A-Za-z0-9_-]{32}$")


class UploadMissingError(ValueError):
    """The well-formed upload identity has no remaining ownership record."""


class RemoteUploads:
    """Keep unsubmitted images bounded; retain submitted references for safe retries."""

    def __init__(self, workspace: Path) -> None:
        self.workspace = workspace.resolve()
        self.files = self.workspace / "imports" / "remote"
        self.records = self.workspace / "private_runtime" / "mobile-uploads"
        self._active: set[str] = set()
        self._inflight: dict[str, int] = {}

    def _directory(self, path: Path) -> Path:
        path.mkdir(parents=True, exist_ok=True)
        if path.resolve() != path or not path.resolve().is_relative_to(self.workspace):
            raise ValueError("附件目录无效")
        return path

    def _record_path(self, upload_id: str) -> Path:
        if not isinstance(upload_id, str) or not _TOKEN.fullmatch(upload_id):
            raise ValueError("附件引用无效")
        path = self._directory(self.records) / f"{upload_id}.json"
        if path.is_symlink() or (
            path.exists() and path.resolve().parent != self.records.resolve()
        ):
            raise ValueError("附件记录无效")
        return path

    def _asset(self, upload_id: str, record: dict) -> Path:
        suffix = record.get("suffix")
        if suffix not in {entry[0] for entry in _FORMATS.values()} | {
            ".jpeg",
            ".md",
            ".txt",
            ".apng",
            ".json",
            ".charx",
            ".zip",
        }:
            raise ValueError("附件类型无效")
        path = self._directory(self.files) / f"{upload_id}{suffix}"
        if path.is_symlink() or path.resolve().parent != self.files.resolve():
            raise ValueError("附件位置无效")
        return path

    def _load(
        self,
        upload_id: str,
        device_id: str,
        role_id: str | None = None,
        *,
        allow_expired: bool = False,
    ) -> dict:
        try:
            record = json.loads(
                self._record_path(upload_id).read_text(encoding="utf-8")
            )
        except FileNotFoundError as exc:
            raise UploadMissingError("附件引用不存在或已过期") from exc
        if (
            not isinstance(record, dict)
            or not device_id
            or record.get("device_id")
            not in {
                device_id,
                (
                    device_id.removeprefix("device:")
                    if device_id.startswith("device:")
                    else device_id
                ),
            }
            or (role_id is not None and record.get("role_id") != role_id)
            or (
                not allow_expired
                and not record.get("submitted")
                and upload_id not in self._inflight
                and record["created_at"] + UPLOAD_TTL_SECONDS <= time.time()
            )
        ):
            raise ValueError("附件已失效或不属于当前设备和角色")
        return record

    def cleanup(self) -> list[dict]:
        """Remove expired unsubmitted files; submitted files belong to chat history."""
        pending = []
        for path in self._directory(self.records).glob("*.json"):
            upload_id = path.stem
            self._record_path(upload_id)
            record = json.loads(path.read_text(encoding="utf-8"))
            if (
                record["created_at"] + UPLOAD_TTL_SECONDS <= time.time()
                and upload_id not in self._inflight
            ):
                # Message persistence has already adopted its own copy under
                # sessions/media. These are only retry/preview staging files.
                self._asset(upload_id, record).unlink(missing_ok=True)
                path.unlink()
            elif not record.get("submitted"):
                pending.append(record)
        # An interrupted process may leave a partial file, never an authorized ref.
        for path in self._directory(self.files).glob("*.part"):
            if (
                path.resolve().parent == self.files.resolve()
                and path.stat().st_mtime + UPLOAD_TTL_SECONDS <= time.time()
            ):
                path.unlink()
        return pending

    async def receive(
        self,
        chunks: AsyncIterator[bytes],
        *,
        device_id: str,
        role_id: str,
        content_type: str,
        name: str,
        authorize: Callable[[], object],
        purpose: FilePurpose = "chat",
        role_draft_id: str | None = None,
    ) -> tuple[str, Path, str]:
        """Stream one real image into a bounded staging area and issue an owned ref."""
        authorize()
        if purpose not in {"chat", "role_asset", "role_card", "plugin_package"}:
            raise ValueError("文件用途无效")
        pending = self.cleanup()
        if (
            device_id in self._active
            or len(self._active) >= 4
            or len(pending) + len(self._active) >= 32
            or sum(item["device_id"] == device_id for item in pending) >= 8
        ):
            raise ValueError("待发送附件过多，请发送或移除后重试")
        self._active.add(device_id)
        upload_id = secrets.token_urlsafe(24)
        temporary = self.files / f"{upload_id}.part"
        target: Path | None = None
        try:
            self._directory(self.files)
            async with asyncio.timeout(60):
                with temporary.open("xb") as output:
                    size = 0
                    async for chunk in chunks:
                        authorize()
                        size += len(chunk)
                        if size > file_policy(purpose).max_file_bytes:
                            raise ValueError("文件超过该用途的大小上限")
                        output.write(chunk)
                suffix, mime = validate_file(temporary, name, purpose, content_type)
                record = {
                    "device_id": device_id,
                    "purpose": purpose,
                    "role_id": role_id,
                    "role_draft_id": role_draft_id,
                    "created_at": time.time(),
                    "submitted": False,
                    "suffix": suffix,
                    "mime_type": mime,
                    "size_bytes": size,
                    "name": "".join(
                        c
                        for c in name.replace("\\", "/").rsplit("/", 1)[-1]
                        if ord(c) >= 32
                    )[:160]
                    or f"image{suffix}",
                }
                authorize()
                target = self._asset(upload_id, record)
                temporary.replace(target)
                atomic_save_text(
                    self._record_path(upload_id), json.dumps(record, ensure_ascii=False)
                )
                return upload_id, target, record["name"]
        except (
            Image.DecompressionBombError,
            Image.DecompressionBombWarning,
            UnidentifiedImageError,
            SyntaxError,
        ) as exc:
            raise ValueError("图片无法解码") from exc
        except BaseException:
            if target is not None:
                target.unlink(missing_ok=True)
            raise
        finally:
            temporary.unlink(missing_ok=True)
            self._active.discard(device_id)

    def describe(self, upload_id: str, *, device_id: str) -> dict:
        """Read a current caller-owned preparation without consuming it."""
        return dict(self._load(upload_id, device_id))

    def resolve(self, upload_id: str, *, device_id: str, role_id: str) -> Path:
        """Resolve only a durable ref belonging to the authenticated device and role."""
        record = self._load(upload_id, device_id, role_id)
        path = self._asset(upload_id, record)
        if not path.is_file():
            raise ValueError("附件文件不可用")
        return path

    def retain(self, upload_id: str, *, device_id: str, role_id: str) -> None:
        """Mark a successfully accepted attachment as owned by persistent history."""
        record = self._load(upload_id, device_id, role_id)
        if not record["submitted"]:
            record["submitted"] = True
            atomic_save_text(
                self._record_path(upload_id), json.dumps(record, ensure_ascii=False)
            )

    def pin(self, upload_id: str, *, device_id: str, role_id: str) -> None:
        """Prevent delete/expiry while an accepted dispatcher operation still runs."""
        self.resolve(upload_id, device_id=device_id, role_id=role_id)
        self._inflight[upload_id] = self._inflight.get(upload_id, 0) + 1

    def release(self, upload_id: str) -> None:
        """Release exactly one completed dispatcher invocation's attachment pin."""
        count = self._inflight[upload_id] - 1
        if count:
            self._inflight[upload_id] = count
        else:
            del self._inflight[upload_id]

    def describe_for_cleanup(self, upload_id: str, *, device_id: str) -> dict | None:
        """Missing is safe to clear; an existing record still requires its owner."""
        try:
            return dict(self._load(upload_id, device_id, allow_expired=True))
        except UploadMissingError:
            return None

    def discard(self, upload_id: str, *, device_id: str) -> None:
        """Delete only a still-unsubmitted owned attachment, never a history asset."""
        record = self.describe_for_cleanup(upload_id, device_id=device_id)
        if record is None:
            return
        if record["submitted"] or upload_id in self._inflight:
            raise ValueError("附件已提交，不能移除历史资源")
        self._asset(upload_id, record).unlink(missing_ok=True)
        self._record_path(upload_id).unlink()
