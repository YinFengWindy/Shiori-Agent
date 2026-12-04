from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import Any
from collections.abc import Callable
from dataclasses import dataclass
from copy import deepcopy
from client_api.resources import ClientResources
from .operation_context import caller_scope, prepared_files

from core.roles import RoleAggregateService, RoleStore
from core.roles.card_import import RoleCardImportService
from .role_card_import_assets import (
    apply_asset_metadata,
    resolve_emotion_selections,
    stage_assets,
    write_asset_preview,
)


@dataclass
class _ImportPreview:
    source: Path
    attachment_id: str
    scope: str
    result: dict[str, Any]
    release: Callable[[], None]


class DesktopRoleCardImportService:
    """Owns the desktop role-card staging, preview, and commit workflow."""

    def __init__(
        self,
        *,
        workspace: Path,
        role_service: RoleAggregateService,
        role_store: RoleStore,
    ) -> None:
        self._workspace = workspace.resolve()
        self._role_service = role_service
        self._role_store = role_store
        self._parser = RoleCardImportService()
        self._staging_root = (
            self._workspace / "private_runtime" / "imports" / "role-cards"
        ).resolve()
        self._staging_root.mkdir(parents=True, exist_ok=True)
        self._imports: dict[str, _ImportPreview] = {}
        self.resources: ClientResources | None = None
        self._committing: set[str] = set()
        self._invalidated: set[str] = set()
        self._pending_roles: dict[str, str] = {}
        self._borrowed: dict[str, int] = {}

    async def preview(self, payload: dict[str, Any]) -> dict[str, Any]:
        files = prepared_files.get()
        if files is None:
            raise RuntimeError("角色卡文件管理器未装配")
        scope = caller_scope.get()
        identifier = payload["attachment_id"]
        source = files.role_input(identifier, purpose="role_card")
        for import_id, existing in self._imports.items():
            if existing.scope == scope and existing.attachment_id == identifier:
                if import_id in self._committing:
                    raise ValueError("角色卡正在提交，请等待完成")
                return deepcopy(existing.result)
        files.uploads.pin(identifier, device_id=scope, role_id="")
        import_id = uuid.uuid4().hex
        entry = _ImportPreview(
            source, identifier, scope, {}, lambda: files.uploads.release(identifier)
        )
        self._imports[import_id] = entry
        try:
            entry.result = self._build_preview(source, import_id, scope)
            return deepcopy(entry.result)
        except BaseException:
            self._drop_closed(import_id)
            raise

    def _build_preview(
        self, source: Path, import_id: str, scope: str
    ) -> dict[str, Any]:
        preview = self._parser.preview(source)
        result = preview.to_dict()
        preview_dir = self._staging_root / import_id
        for index, (asset, asset_payload) in enumerate(
            zip(preview.assets, result["assets"])
        ):
            if asset.data is None:
                continue
            preview_dir.mkdir(parents=True, exist_ok=True)
            target = preview_dir / f"asset-{index}.png"
            if write_asset_preview(asset.data, target):
                asset_payload["preview_abs"] = str(target)
        for index, item in enumerate(result["assets"]):
            if item.get("preview_abs") and self.resources is not None:
                ref = self.resources.sign(
                    {"kind": "card_preview", "token": import_id, "index": index}
                )
                item["preview_resource"] = self.resources.describe(
                    ref, scope
                ).model_dump()
            item.pop("preview_abs", None)
            item.setdefault("size", None)
            item.setdefault("preview_resource", None)
        result.update(
            import_id=import_id,
            system_prompt=str(
                preview.profile.get("character", {}).get("behavior_rules") or ""
            ),
        )
        return result

    async def commit(self, payload: dict[str, Any]) -> dict[str, Any]:
        import_id = str(payload.get("import_id") or "").strip()
        self._check_scope(import_id, caller_scope.get())
        if import_id in self._committing:
            raise ValueError("角色卡正在提交，请等待完成")
        entry = self._imports.get(import_id)
        if entry is None:
            raise ValueError("角色卡导入预览已失效，请重新选择文件")
        preview = self._parser.preview(entry.source)
        overrides = payload.get("overrides")
        overrides = overrides if isinstance(overrides, dict) else {}
        name = str(overrides.get("name") or preview.name).strip()
        description = str(overrides.get("description", preview.description))
        selections = resolve_emotion_selections(
            preview.assets, payload.get("emotion_selections")
        )
        profile = self._profile_with_overrides(preview, overrides.get("profile"))
        character = dict(profile.get("character") or {})
        requested_prompt = str(overrides.get("system_prompt") or "").strip()
        if requested_prompt:
            character["behavior_rules"] = requested_prompt
        profile["character"] = character
        system_prompt = str(character.get("behavior_rules") or "").strip()
        if not system_prompt:
            system_prompt = "请遵循角色资料进行自然对话。"

        self._rollback_pending_role(import_id)
        self._committing.add(import_id)
        try:
            with stage_assets(preview.assets, self._staging_root) as staged:
                role_id = str(payload["role_id"])
                if self._role_store.get_role(role_id) is not None:
                    raise ValueError("角色已存在")
                self._pending_roles[import_id] = role_id
                aggregate = await self._role_service.create_role_async(
                    role_id=role_id,
                    name=name,
                    description=description,
                    system_prompt=system_prompt,
                    profile=profile,
                    # An explicit empty override removes the card's default avatar.
                    avatar_source=(
                        str(overrides["avatar_source"]).strip() or None
                        if "avatar_source" in overrides
                        else next(
                            (path for asset, path in staged if asset.kind == "avatar"),
                            None,
                        )
                    ),
                    illustration_sources=[path for _, path in staged],
                )
                if staged:
                    aggregate = await apply_asset_metadata(
                        self._role_service,
                        aggregate.role.id,
                        aggregate.role.illustrations,
                        staged,
                        selections,
                    )
            self._pending_roles.pop(import_id, None)
            self._drop_closed(import_id)
            return {"role": aggregate.role.to_dict()}
        except BaseException:
            # Creation can persist the record before awaiting memory initialization.
            # Keep failed rollback IDs so retries cannot silently create duplicates.
            self._rollback_pending_role(import_id)
            raise
        finally:
            self._committing.discard(import_id)
            if import_id in self._invalidated:
                self._invalidated.discard(import_id)
                self._drop_closed(import_id)

    def _rollback_pending_role(self, import_id: str) -> None:
        role_id = self._pending_roles.get(import_id)
        if role_id is None:
            return
        if self._role_store.get_role(role_id) is not None:
            self._role_service.delete_role(role_id)
        self._pending_roles.pop(import_id, None)

    async def cancel(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Cancel either a known preview or the owned input whose response was lost."""
        scope = caller_scope.get()
        if "attachment_id" in payload:
            files = prepared_files.get()
            if files is None:
                raise RuntimeError("角色卡文件管理器未装配")
            identifier = payload["attachment_id"]
            files.check_role_card_cleanup(identifier)
            import_id = next(
                (
                    key
                    for key, entry in self._imports.items()
                    if entry.scope == scope and entry.attachment_id == identifier
                ),
                "",
            )
            if not import_id:
                return {"cancelled": False}
        else:
            import_id = str(payload.get("import_id") or "").strip()
            self._check_scope(import_id, scope)
        if import_id in self._committing:
            raise ValueError("角色卡正在提交，请等待完成")
        self._drop_closed(import_id)
        return {"cancelled": bool(import_id)}

    def _check_scope(self, import_id: str, scope: str) -> None:
        entry = self._imports.get(import_id)
        if entry is not None and entry.scope != scope:
            raise ValueError("角色卡预览不属于当前申请者")

    def resolve_resource(
        self, import_id: str, index: int, scope: str
    ) -> tuple[Path, str]:
        """Only an existing applicant's exact preview image can be read."""
        self._check_scope(import_id, scope)
        if (
            import_id not in self._imports
            or import_id in self._invalidated
            or type(index) is not int
            or index < 0
        ):
            raise FileNotFoundError("角色卡预览已失效")
        path = self._staging_root / import_id / f"asset-{index}.png"
        if not path.is_file():
            raise FileNotFoundError("角色卡预览已失效")
        return path, path.name

    def borrow_resource(self, import_id: str, index: int, scope: str):
        """Retain the preview directory until its actual resource copy ends."""
        self.resolve_resource(import_id, index, scope)
        self._borrowed[import_id] = self._borrowed.get(import_id, 0) + 1
        decremented = False

        def release():
            nonlocal decremented
            if not decremented:
                count = self._borrowed[import_id] - 1
                if count:
                    self._borrowed[import_id] = count
                else:
                    self._borrowed.pop(import_id)
                decremented = True
            if import_id in self._invalidated and import_id not in self._committing:
                self._drop_closed(import_id)

        return release

    def _cleanup_preview_assets(self, import_id: str) -> None:
        if not import_id:
            return
        preview_dir = (self._staging_root / import_id).resolve()
        if preview_dir.parent == self._staging_root and preview_dir.is_dir():
            shutil.rmtree(preview_dir, ignore_errors=True)

    def invalidate_scope(self, scope: str) -> None:
        """Retire previews on authority withdrawal without cancelling accepted commits."""
        for import_id, entry in list(self._imports.items()):
            if entry.scope != scope:
                continue
            if import_id in self._committing:
                self._invalidated.add(import_id)
            else:
                self._drop_closed(import_id)

    async def aclose(self) -> None:
        """Generation drain finishes accepted work before releasing its previews."""
        for import_id in list(self._imports):
            self._drop_closed(import_id)

    def _drop_closed(self, import_id: str) -> None:
        if self._borrowed.get(import_id):
            self._invalidated.add(import_id)
            return
        self._rollback_pending_role(import_id)
        self._cleanup_preview_assets(import_id)
        entry = self._imports.pop(import_id, None)
        if entry is not None:
            entry.release()
        self._invalidated.discard(import_id)

    @staticmethod
    def _profile_with_overrides(preview: Any, raw_overrides: Any) -> dict[str, Any]:
        profile = dict(preview.profile)
        if preview.provenance is not None:
            profile["import_provenance"] = preview.provenance.to_dict()
        overrides = raw_overrides if isinstance(raw_overrides, dict) else {}
        for section in ("character",):
            value = overrides.get(section)
            if isinstance(value, dict):
                profile[section] = {**dict(profile.get(section) or {}), **value}
        return profile
