"""Retain bounded, immutable export snapshots until the desktop saves or closes."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any
from pathlib import Path
from client_api.resources import ClientResources
from .operation_context import caller_scope, PROCESS_EPOCH

from core.roles import RoleStore
from core.roles.card_export import export_role_card


class DesktopRoleCardExportService:
    """Own export snapshot IDs; never accept a renderer supplied filesystem path."""

    def __init__(self, role_store: RoleStore) -> None:
        self._store = role_store
        self.resources: ClientResources | None = None
        self._scopes: dict[str, str] = {}
        self._scope_versions: dict[str, int] = {}
        self._paths: dict[str, Path] = {}
        self._base = (
            role_store.roles_dir.parent / "private_runtime" / "client-card-resources"
        )
        self._base.mkdir(parents=True, exist_ok=True)
        self._canonical_base = self._base.resolve()
        if not self._canonical_base.is_relative_to(
            role_store.roles_dir.parent.resolve()
        ):
            raise ValueError("导出目录无效")
        # Only a previous process's bounded export directories are orphaned.
        # Draining generations in this process keep their own live snapshots.
        for directory in self._base.iterdir():
            if (
                directory.name == PROCESS_EPOCH
                or len(directory.name) != 32
                or any(c not in "0123456789abcdef" for c in directory.name)
            ):
                continue
            if (
                directory.is_symlink()
                or directory.is_junction()
                or not directory.is_dir()
            ):
                continue
            if directory.resolve().parent != self._canonical_base:
                raise ValueError("导出目录无效")
            for item in directory.iterdir():
                if (
                    len(item.stem) == 32
                    and all(c in "0123456789abcdef" for c in item.stem)
                    and item.suffix in {".json", ".png", ".charx"}
                ):
                    if (
                        item.is_symlink()
                        or item.resolve().parent != directory.resolve()
                    ):
                        raise ValueError("导出文件无效")
                    item.unlink()
            if not any(directory.iterdir()):
                directory.rmdir()
        self._root = self._base / PROCESS_EPOCH
        self._root.mkdir(exist_ok=True)
        self._canonical_root = self._root.resolve()
        if self._canonical_root.parent != self._canonical_base:
            raise ValueError("导出目录无效")
        self._exports: dict[str, dict[str, Any]] = {}
        self._borrowed: dict[str, int] = {}
        self._withdrawn: set[str] = set()

    async def preview(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Read the selected role once and retain exactly the previewed bytes."""
        scope = caller_scope.get()
        version = self._scope_versions.setdefault(scope, 0)
        role = self._store.get_role(str(payload.get("role_id") or ""))
        if role is None:
            raise ValueError("角色不存在")
        data, preview = await asyncio.to_thread(
            export_role_card, role, self._store, str(payload.get("format"))
        )
        if self._scope_versions.get(scope) != version:
            raise ValueError("导出申请者授权已失效")
        export_id = uuid.uuid4().hex
        # Closed renderers cannot retain unbounded image snapshots.
        owned = [key for key in self._exports if self._scopes[key] == scope]
        while len(owned) >= 4:
            victim = next((key for key in owned if not self._borrowed.get(key)), None)
            if victim is None:
                raise ValueError("导出资源正在保存，请等待完成")
            self._drop(victim)
            owned.remove(victim)
        while len(self._exports) >= 16:
            victim = next(
                (key for key in self._exports if not self._borrowed.get(key)), None
            )
            if victim is None:
                raise ValueError("导出资源正在保存，请等待完成")
            self._drop(victim)
        self._check_directory()
        path = self._root / (export_id + "." + preview["format"])
        with path.open("xb") as output:
            try:
                output.write(data)
            except BaseException:
                output.close()
                self._check_directory()
                path.unlink(missing_ok=True)
                raise
        self._paths[export_id] = path
        self._exports[export_id] = preview
        self._scopes[export_id] = scope
        result = {**preview, "export_id": export_id}
        if self.resources is not None:
            ref = self.resources.sign({"kind": "export", "token": export_id})
            result["resource"] = self.resources.describe(ref, scope).model_dump()
        return result

    async def release(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Drop a closed or superseded preview without touching source roles."""
        export_id = str(payload.get("export_id") or "")
        self._check_scope(export_id, caller_scope.get())
        self._drop(export_id)
        return {"released": True}

    def _check_scope(self, export_id: str, scope: str) -> None:
        if export_id in self._exports and self._scopes.get(export_id) != scope:
            raise ValueError("导出预览不属于当前申请者")

    def _check_directory(self) -> None:
        if (
            self._base.resolve() != self._canonical_base
            or self._root.resolve() != self._canonical_root
        ):
            raise ValueError("导出目录已变化")

    def invalidate_scope(self, scope: str) -> None:
        """Invalidate in-flight preview reads and release this applicant's snapshots."""
        self._scope_versions[scope] = self._scope_versions.get(scope, 0) + 1
        for export_id, owner in list(self._scopes.items()):
            if owner == scope:
                self._drop(export_id)

    async def aclose(self) -> None:
        """Release this generation's snapshots without touching another owner."""
        for export_id in list(self._exports):
            self._drop(export_id)

    def _drop(self, export_id: str) -> None:
        self._check_directory()
        if self._borrowed.get(export_id):
            self._withdrawn.add(export_id)
            return
        path = self._paths.get(export_id)
        if path is not None:
            path.unlink(missing_ok=True)
        self._exports.pop(export_id, None)
        self._scopes.pop(export_id, None)
        self._paths.pop(export_id, None)
        self._withdrawn.discard(export_id)

    def resolve_resource(self, export_id: str, scope: str) -> tuple[Path, str]:
        """Resolve the exact immutable preview while its owner still retains it."""
        self._check_scope(export_id, scope)
        self._check_directory()
        if export_id not in self._exports or export_id in self._withdrawn:
            raise FileNotFoundError("导出预览已失效")
        preview = self._exports[export_id]
        return self._paths[export_id], preview["name"] + "." + preview["format"]

    def borrow_resource(self, export_id: str, scope: str):
        """Hold immutable export bytes through an actual native or HTTP copy."""
        self.resolve_resource(export_id, scope)
        self._borrowed[export_id] = self._borrowed.get(export_id, 0) + 1
        decremented = False

        def release():
            nonlocal decremented
            if not decremented:
                count = self._borrowed[export_id] - 1
                if count:
                    self._borrowed[export_id] = count
                else:
                    self._borrowed.pop(export_id)
                decremented = True
            if export_id in self._withdrawn:
                self._drop(export_id)

        return release
