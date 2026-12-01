"""Serve only the public client build, never desktop or workspace files."""

from __future__ import annotations

import mimetypes
import sys
from pathlib import Path, PurePosixPath

from bootstrap.paths import resource_root


def client_web_root() -> Path:
    """Locate the same web build in source and packaged runtime layouts."""
    source = Path(__file__).resolve().parents[2] / "client" / "dist"
    if not getattr(sys, "frozen", False) and (source.parent / "package.json").is_file():
        return source
    return resource_root() / "client-web"


class ClientWebAssets:
    """Resolve an explicit public build allowlist without SPA fallback for APIs."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = root if root is not None else client_web_root()

    def resolve(self, request_path: str) -> tuple[Path, str]:
        """Return a public static file; reject traversal, maps and external links."""
        if not (self.root / "index.html").is_file():
            raise RuntimeError("手机页面尚未构建，请先构建共享客户端")
        relative = (
            "index.html" if request_path in {"/", "/pair"} else request_path.lstrip("/")
        )
        parts = PurePosixPath(relative).parts
        if (
            "\\" in relative
            or not parts
            or any(part in {".", ".."} or part.startswith(".") for part in parts)
            or (relative != "index.html" and parts[0] != "assets")
            or Path(relative).suffix.lower()
            not in {
                ".html",
                ".js",
                ".css",
                ".png",
                ".jpg",
                ".jpeg",
                ".webp",
                ".svg",
                ".gif",
                ".avif",
                ".ico",
                ".woff",
                ".woff2",
                ".ttf",
            }
        ):
            raise FileNotFoundError("页面资源不存在")
        root = self.root.resolve(strict=True)
        target = (root / relative).resolve(strict=True)
        if not target.is_relative_to(root) or not target.is_file():
            raise FileNotFoundError("页面资源不存在")
        return (
            target,
            mimetypes.guess_type(target.name)[0] or "application/octet-stream",
        )
