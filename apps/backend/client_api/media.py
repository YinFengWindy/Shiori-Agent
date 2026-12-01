"""Exact, authenticated media grants issued only by the public DTO projection."""

from __future__ import annotations

import secrets
import mimetypes
from collections import OrderedDict
from pathlib import Path

_MEDIA_SUFFIXES = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".avif",
        ".bmp",
        ".mp3",
        ".wav",
        ".ogg",
        ".flac",
        ".m4a",
    }
)
_MAX_BYTES = 32 * 1024 * 1024


class RemoteMedia:
    """Grant opaque URLs to referenced managed media, never arbitrary path reads.

    The HTTP owner must authenticate every download. Grants expire with this
    process and may be renewed by rereading role/history DTOs after a restart.
    """

    def __init__(self, workspace: Path, *, max_grants: int = 4096) -> None:
        self._workspace = workspace.resolve()
        self._roots = tuple(
            self._workspace / name
            for name in (
                "roles/assets",
                "imports",
                "media",
                "plugin-data",
                "sessions/media",
            )
        )
        self._max_grants = max_grants
        self._grants: OrderedDict[str, tuple[Path, Path]] = OrderedDict()
        self._by_path: dict[Path, str] = {}

    def _canonical(self, path: Path) -> Path:
        resolved = path.resolve(strict=True)
        # The configured media root must itself remain inside this workspace.
        if not resolved.is_relative_to(self._workspace) or not any(
            root.resolve().is_relative_to(self._workspace)
            and resolved.is_relative_to(root.resolve())
            for root in self._roots
        ):
            raise FileNotFoundError("媒体不可用")
        if (
            resolved.suffix.lower() not in _MEDIA_SUFFIXES
            or not resolved.is_file()
            or resolved.stat().st_size > _MAX_BYTES
        ):
            raise FileNotFoundError("媒体不可用")
        return resolved

    def grant(self, value: object) -> str | None:
        """Project one trusted role/message media field into an opaque URL."""
        if not isinstance(value, str) or value.startswith(("\\\\", "//")):
            return None
        path = Path(value)
        if not path.is_absolute():
            return None
        try:
            canonical = self._canonical(path)
        except (OSError, ValueError):
            return None
        existing = self._by_path.get(canonical)
        if existing is not None:
            self._grants.move_to_end(existing)
            return f"/api/media/{existing}"
        token = secrets.token_urlsafe(24)
        self._grants[token] = (path, canonical)
        self._by_path[canonical] = token
        if len(self._grants) > self._max_grants:
            _, (_, removed) = self._grants.popitem(last=False)
            self._by_path.pop(removed, None)
        return f"/api/media/{token}"

    def resolve(self, asset_id: str) -> Path:
        """Recheck an existing grant at download time; no path interpretation."""
        grant = self._grants.get(asset_id)
        if grant is None:
            raise FileNotFoundError("媒体不可用")
        path, canonical = grant
        if self._canonical(path) != canonical:
            raise FileNotFoundError("媒体不可用")
        self._grants.move_to_end(asset_id)
        return canonical

    def describe(self, value: object, *, name: str | None = None) -> dict | None:
        """Expose explicit media type without requiring clients to inspect a URL suffix."""
        url = self.grant(value)
        if url is None:
            return None
        path = self.resolve(url.rsplit("/", 1)[1])
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        return {
            "url": url,
            "mime_type": mime,
            "name": name or path.name,
            "kind": "image" if mime.startswith("image/") else "audio",
        }
