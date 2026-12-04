from __future__ import annotations

from core.roles.errors import RoleNotFoundError

from collections.abc import Callable, Sequence
from copy import deepcopy
import json
import uuid
from pathlib import Path
from typing import Any

from core.accounts import AccountRegistry
from core.channel_avatars import ChannelAvatarStore
from core.identity import BoundUserSenders, UserIdentityStore

from .assets import RoleAssetStore
from .manifest import RoleManifestRepository
from .models import (
    DEFAULT_ASSET_CATEGORY_ID,
    RoleAssetCategory,
    RoleRecord,
    default_asset_category,
)
from shiori_sdk.values import normalize_rel_path, now_iso
from .extensions import RoleExtensions
from .profile_models import RoleProfile
from .mood_patch import normalize_mood_patch


class RoleStore:
    """Compatibility facade for persisted role records and owned sub-stores."""

    def __init__(self, workspace: Path) -> None:
        self.workspace = workspace
        self._repository = RoleManifestRepository(workspace)
        self.roles_dir = self._repository.roles_dir
        self.assets_dir = self._repository.assets_dir
        self.manifest_path = self._repository.manifest_path
        self._lock = self._repository.lock
        self._external_listeners: list[Callable[[str, str], None]] = []
        self._model_catalog: Callable[[], set[str]] | None = None
        self._assets = RoleAssetStore(self.roles_dir, self.assets_dir)
        self.extensions = RoleExtensions(self._repository)
        self.accounts = AccountRegistry(
            lambda role_id: self.get_role(role_id) is not None, lock=self._lock
        )
        # The desktop user's platform identities; user-level, not per role,
        # but shared through the same runtime store as the account index.
        self.identities = UserIdentityStore(workspace)
        self.accounts.add_deleted_listener(self.identities.forget_account)
        # Cached avatars of channel senders and chats (#514): written by plugins
        # through ``ctx.avatars``, read by the phone and identity bridge.
        self.avatars = ChannelAvatarStore(workspace)

    def add_external_listener(self, listener: Callable[[str, str], None]) -> None:
        """Subscribe to durable external-memory invalidations across generations."""
        self._external_listeners.append(listener)

    def remove_external_listener(self, listener: Callable[[str, str], None]) -> None:
        """Withdraw the published transport's observer."""
        self._external_listeners = [
            item for item in self._external_listeners if item != listener
        ]

    def external_memory_changed(self, role_id: str, thread_id: str = "") -> None:
        """A committed external layer remains changed if later consolidation fails."""
        import logging

        for listener in tuple(self._external_listeners):
            try:
                listener(role_id, thread_id)
            except Exception:
                logging.getLogger(__name__).exception("External memory observer failed")

    def bound_user_senders(self, role_id: str) -> BoundUserSenders:
        """The senders on ``role_id``'s channels bound to the user right now.

        Reads the current bindings and the role's accounts once; only this
        runtime store indexes the accounts.
        """
        return BoundUserSenders(
            identities=tuple(self.identities.list()),
            accounts=tuple(
                account.record for account in self.accounts.list(role_id=role_id)
            ),
        )

    def set_model_catalog(self, source: Callable[[], set[str]]) -> None:
        """Validate assignments against the stable settings owner's committed registry."""
        self._model_catalog = source

    def _validate_model_bindings(self, values: dict[str, Any]) -> None:
        if self._model_catalog is None:
            return
        available = self._model_catalog()
        for key in ("dialogue_model_registration_id", "visual_model_registration_id"):
            if value := values.get(key):
                if value not in available:
                    raise ValueError("角色引用了不存在的模型注册")

    @property
    def lock(self):
        """Returns the persistence lock guarding manifest read-modify-write cycles."""
        return self._lock

    def list_roles(self) -> list[RoleRecord]:
        return self._repository.list_roles()

    def get_role(self, role_id: str) -> RoleRecord | None:
        return self._repository.get_role(role_id)

    def migrate_model_selections(
        self,
        *,
        dialogue_registration_id: str,
        visual_registration_id: str = "",
    ) -> int:
        """Assigns migrated defaults only to roles without model selections."""

        changed = 0
        with self._lock:
            roles = self.list_roles()
            for role in roles:
                runtime_config = dict(role.runtime_config)
                if "dialogue_model_registration_id" not in runtime_config:
                    runtime_config["dialogue_model_registration_id"] = (
                        dialogue_registration_id
                    )
                    changed += 1
                if "visual_model_registration_id" not in runtime_config:
                    runtime_config["visual_model_registration_id"] = (
                        visual_registration_id
                    )
                    changed += 1
                role.runtime_config = runtime_config
            if changed:
                self._save_roles(roles)
        return changed

    def create_role(
        self,
        *,
        name: str,
        system_prompt: str,
        description: str = "",
        background: str = "",
        runtime_config: dict[str, Any] | None = None,
        role_id: str | None = None,
        profile: RoleProfile | dict[str, Any] | None = None,
        avatar_source: str | Path | None = None,
        illustration_sources: Sequence[str | Path] | None = None,
    ) -> RoleRecord:
        clean_name = str(name).strip()
        clean_prompt = str(system_prompt).strip()
        if not clean_name:
            raise ValueError("请填写角色名称")
        if not clean_prompt:
            raise ValueError("role.system_prompt 不能为空")

        with self._lock:
            roles = self.list_roles()
            resolved_id = (
                str(role_id).strip() if role_id else f"role-{uuid.uuid4().hex[:12]}"
            )
            if any(role.id == resolved_id for role in roles):
                raise ValueError(f"role 已存在: {resolved_id}")
            now = now_iso()
            resolved_runtime_config = dict(runtime_config or {})
            self._validate_model_bindings(resolved_runtime_config)
            # Persist explicit absence so a later startup migration cannot bind it.
            resolved_runtime_config.setdefault(
                "dialogue_model_registration_id",
                "",
            )
            resolved_runtime_config.setdefault("visual_model_registration_id", "")
            record = RoleRecord(
                id=resolved_id,
                name=clean_name,
                description=str(description),
                system_prompt=clean_prompt,
                background=str(background),
                avatar=None,
                chat_background=None,
                illustrations=[],
                asset_categories=[default_asset_category()],
                asset_category_bindings={},
                runtime_config=resolved_runtime_config,
                proactive={},
                memory_init_state={},
                created_at=now,
                updated_at=now,
            )
            record.profile = (
                profile
                if isinstance(profile, RoleProfile)
                else (
                    RoleProfile.from_dict(profile)
                    if isinstance(profile, dict)
                    else RoleProfile.from_legacy(
                        system_prompt=clean_prompt,
                        background=str(background),
                    )
                )
            )
            asset_directory = (self.assets_dir / resolved_id).resolve()
            if asset_directory.parent != self.assets_dir.resolve():
                raise ValueError("角色素材路径越界")
            directory_existed = asset_directory.exists()
            created_assets: list[str] = []
            try:
                if avatar_source is not None:
                    record.avatar = self.import_asset(
                        resolved_id, avatar_source, prefix="avatar"
                    )
                    created_assets.append(record.avatar)
                for source in illustration_sources or []:
                    imported_path = self.import_asset(
                        resolved_id, source, prefix="illustration"
                    )
                    created_assets.append(imported_path)
                    record.illustrations.append(imported_path)
                record.asset_category_bindings = {
                    path: DEFAULT_ASSET_CATEGORY_ID for path in record.illustrations
                }
                roles.append(record)
                self._save_roles(roles)
            except BaseException as error:
                # The manifest is atomic; undo only files copied by this attempt.
                for path in created_assets:
                    try:
                        self._assets.remove(path)
                    except OSError as cleanup_error:
                        error.add_note(f"角色素材回滚失败: {cleanup_error}")
                if not directory_existed and asset_directory.exists():
                    try:
                        asset_directory.rmdir()
                    except OSError as cleanup_error:
                        error.add_note(f"角色素材目录清理失败: {cleanup_error}")
                raise
            return record

    def update_role(
        self,
        role_id: str,
        *,
        name: str | None = None,
        description: str | None = None,
        system_prompt: str | None = None,
        background: str | None = None,
        profile: RoleProfile | dict[str, Any] | None = None,
        runtime_config: dict[str, Any] | None = None,
        profile_patch: dict[str, Any] | None = None,
        runtime_patch: dict[str, Any] | None = None,
        runtime_unset: list[str] | None = None,
        asset_category_bindings_patch: dict[str, str | None] | None = None,
        required_asset_keys: list[str] | None = None,
        memory_init_state: dict[str, Any] | None = None,
        avatar_source: str | Path | None = None,
        avatar_asset: str | None = None,
        chat_background: str | None = None,
        clear_chat_background: bool = False,
        clear_avatar: bool = False,
        illustration_sources: Sequence[str | Path] | None = None,
        illustration_category_id: str | None = None,
        removed_illustrations: list[str] | None = None,
        clear_illustrations: bool = False,
        asset_categories: Sequence[RoleAssetCategory | dict[str, Any]] | None = None,
        asset_category_bindings: dict[str, str] | None = None,
        plugin_drafts: dict[str, Any] | None = None,
        change_affection_stage_prompts: (
            Callable[[dict[str, str]], dict[str, str]] | None
        ) = None,
    ) -> RoleRecord:
        """Applies the given changes to one role under the manifest lock.

        ``change_affection_stage_prompts`` maps the current stage guidance
        overrides to the new ones; it runs under the lock, so concurrent
        writes of different stages each apply to the latest overrides.
        """
        with self._lock:
            roles = self.list_roles()
            for index, role in enumerate(roles):
                if role.id != role_id:
                    continue
                previous_assets = self._asset_references(role)
                previous_runtime = deepcopy(role.runtime_config)
                previous_illustrations = set(role.illustrations)
                created_assets: list[str] = []
                if required_asset_keys is not None:
                    if any(key not in previous_assets for key in required_asset_keys):
                        raise ValueError("角色素材不存在")
                if profile_patch is not None:
                    profile = role.profile.to_dict()
                    profile["character"] = {
                        **profile["character"],
                        **profile_patch.get("character", {}),
                    }
                if runtime_patch is not None or runtime_unset:
                    runtime_config = deepcopy(role.runtime_config)
                    for key in runtime_unset or []:
                        runtime_config.pop(key, None)
                    for key, value in (runtime_patch or {}).items():
                        if key == "mood_illustration_bindings":
                            bindings = dict(runtime_config.get(key) or {})
                            for mood, asset in value.items():
                                mood = str(mood).strip()
                                if not mood:
                                    raise ValueError("心情名称不能为空")
                                if asset is None:
                                    bindings.pop(mood, None)
                                else:
                                    if asset not in role.illustrations:
                                        raise ValueError("心情素材不存在")
                                    bindings[mood] = asset
                            runtime_config[key] = bindings
                        else:
                            runtime_config[key] = value
                if asset_category_bindings_patch is not None or (
                    asset_category_bindings is None
                    and asset_categories is not None
                    and (removed_illustrations or clear_illustrations)
                ):
                    # Retired illustrations must not carry an old category into
                    # validation of this patch. Files still retire after commit.
                    asset_category_bindings = (
                        {}
                        if clear_illustrations
                        else dict(role.asset_category_bindings)
                    )
                    for key in removed_illustrations or []:
                        asset_category_bindings.pop(normalize_rel_path(key) or "", None)
                    default_category = (
                        asset_categories[0]
                        if asset_categories
                        else role.asset_categories[0]
                    )
                    default_id = (
                        default_category["id"]
                        if isinstance(default_category, dict)
                        else default_category.id
                    )
                    for key, value in (asset_category_bindings_patch or {}).items():
                        asset_category_bindings[key] = (
                            value if value is not None else default_id
                        )
                self._validate_model_bindings(
                    {
                        **{
                            key: value
                            for key, value in (runtime_config or {}).items()
                            if value != role.runtime_config.get(key)
                        },
                        **(runtime_patch or {}),
                    }
                )
                self._update_fields(
                    role,
                    name=name,
                    description=description,
                    system_prompt=system_prompt,
                    background=background,
                    profile=profile,
                    runtime_config=runtime_config,
                    memory_init_state=memory_init_state,
                )
                if change_affection_stage_prompts is not None:
                    role.affection_stage_prompts = change_affection_stage_prompts(
                        dict(role.affection_stage_prompts)
                    )
                self._update_asset_categories(
                    role,
                    asset_categories=asset_categories,
                    asset_category_bindings=asset_category_bindings,
                )
                extension_data = self.extensions.prepare_save(role_id, plugin_drafts)
                try:
                    self._update_asset_files(
                        role,
                        created_assets=created_assets,
                        avatar_source=avatar_source,
                        avatar_asset=avatar_asset,
                        chat_background=chat_background,
                        clear_chat_background=clear_chat_background,
                        clear_avatar=clear_avatar,
                        illustration_sources=illustration_sources,
                        illustration_category_id=illustration_category_id,
                        removed_illustrations=removed_illustrations,
                        clear_illustrations=clear_illustrations,
                    )
                    bindings = role.runtime_config.get("mood_illustration_bindings")
                    removed_bindings: set[str] = set()
                    removed_assets = previous_illustrations - set(role.illustrations)
                    if isinstance(bindings, dict) and removed_assets:
                        removed_bindings = {
                            key
                            for key, value in bindings.items()
                            if value in removed_assets
                        }
                        role.runtime_config["mood_illustration_bindings"] = {
                            key: value
                            for key, value in bindings.items()
                            if key not in removed_bindings
                        }
                    normalize_mood_patch(
                        role.runtime_config,
                        previous_runtime,
                        runtime_patch,
                        removed_bindings,
                    )
                    role.updated_at = now_iso()
                    roles[index] = role
                    self._repository.save_roles(roles, plugin_data=extension_data)
                except BaseException as error:
                    for key in created_assets:
                        try:
                            self._assets.remove(key)
                        except OSError as cleanup_error:
                            error.add_note(f"角色素材回滚失败: {cleanup_error}")
                    raise
                # Only retire files after the manifest has committed, and only
                # when no surviving avatar/background/illustration refers to them.
                for key in previous_assets - self._asset_references(role):
                    self._assets.remove(key)
                return role
        raise RoleNotFoundError(role_id)

    def write_plugin_proactive(self, role_id: str, value: dict[str, Any]) -> None:
        """Write the ``proactive`` namespace for ``ROLES.plugin_settings``.

        Values are opaque: validation and retired-field policy belong to the
        plugin. The existing role JSON location and other fields are preserved.
        """
        normalized = deepcopy(value)
        json.dumps(normalized, allow_nan=False)
        with self._lock:
            roles = self.list_roles()
            for index, role in enumerate(roles):
                if role.id != role_id:
                    continue
                role.proactive = normalized
                role.updated_at = now_iso()
                roles[index] = role
                self._repository.save_roles(roles)
                return
        raise RoleNotFoundError(role_id)

    def delete_role(self, role_id: str, *, remove_assets: bool = True) -> bool:
        with self._lock:
            roles = self.list_roles()
            kept = [role for role in roles if role.id != role_id]
            if len(kept) == len(roles):
                return False
            self._save_roles(kept)
            self._assets.delete_role_data(role_id, remove_assets=remove_assets)
            return True

    def import_asset(
        self,
        role_id: str,
        source: str | Path,
        *,
        prefix: str,
    ) -> str:
        """Imports one file into the role-owned asset directory."""
        return self._assets.import_asset(role_id, source, prefix=prefix)

    def resolve_role_asset_path(self, role_id: str, rel_path: str) -> Path | None:
        """Returns a validated absolute path for one asset owned by a role."""
        normalized = normalize_rel_path(rel_path)
        if not normalized or not self._assets.is_role_asset_path(role_id, normalized):
            return None
        return self._assets.resolve_path(normalized)

    @staticmethod
    def _update_fields(
        role: RoleRecord,
        *,
        name: str | None,
        description: str | None,
        system_prompt: str | None,
        background: str | None,
        profile: RoleProfile | dict[str, Any] | None,
        runtime_config: dict[str, Any] | None,
        memory_init_state: dict[str, Any] | None,
    ) -> None:
        if name is not None:
            clean_name = str(name).strip()
            if not clean_name:
                raise ValueError("请填写角色名称")
            role.name = clean_name
        if description is not None:
            role.description = str(description)
        if profile is None and system_prompt is not None:
            clean_prompt = str(system_prompt).strip()
            if not clean_prompt:
                raise ValueError("role.system_prompt 不能为空")
            role.system_prompt = clean_prompt
            role.profile.character.behavior_rules = clean_prompt
        if profile is None and background is not None:
            role.background = str(background)
            role.profile.character.profile = str(background).strip()
        if profile is not None:
            role.profile = (
                profile
                if isinstance(profile, RoleProfile)
                else RoleProfile.from_dict(profile)
            )
            role.system_prompt = role.profile.character.behavior_rules.strip()
            if not role.system_prompt:
                role.system_prompt = role.profile.character.profile.strip()
        if runtime_config is not None:
            role.runtime_config = dict(runtime_config)
        if memory_init_state is not None:
            role.memory_init_state = dict(memory_init_state)

    def _update_asset_categories(
        self,
        role: RoleRecord,
        *,
        asset_categories: Sequence[RoleAssetCategory | dict[str, Any]] | None,
        asset_category_bindings: dict[str, str] | None,
    ) -> None:
        next_categories = (
            self._assets.normalize_categories(asset_categories)
            if asset_categories is not None
            else role.asset_categories
        )
        next_bindings = (
            self._assets.normalize_category_bindings(
                role,
                asset_category_bindings,
                categories=next_categories,
            )
            if asset_category_bindings is not None
            else role.asset_category_bindings
        )
        if asset_categories is not None and asset_category_bindings is None:
            category_ids = {category.id for category in next_categories}
            invalid_binding = next(
                (
                    category_id
                    for category_id in role.asset_category_bindings.values()
                    if category_id not in category_ids
                ),
                None,
            )
            if invalid_binding is not None:
                raise ValueError(f"素材分类仍被图片使用: {invalid_binding}")
        role.asset_categories = next_categories
        role.asset_category_bindings = next_bindings

    @staticmethod
    def _asset_references(role: RoleRecord) -> set[str]:
        return {
            key
            for key in [role.avatar, role.chat_background, *role.illustrations]
            if key
        }

    def _update_asset_files(
        self,
        role: RoleRecord,
        *,
        created_assets: list[str],
        avatar_source: str | Path | None,
        avatar_asset: str | None,
        chat_background: str | None,
        clear_chat_background: bool,
        clear_avatar: bool,
        illustration_sources: Sequence[str | Path] | None,
        illustration_category_id: str | None,
        removed_illustrations: list[str] | None,
        clear_illustrations: bool,
    ) -> None:
        if clear_avatar:
            role.avatar = None
        if avatar_source is not None:
            role.avatar = self.import_asset(role.id, avatar_source, prefix="avatar")
            created_assets.append(role.avatar)
        if avatar_asset is not None:
            clean_avatar_asset = normalize_rel_path(avatar_asset)
            if clean_avatar_asset and not self._assets.is_role_asset_path(
                role.id, clean_avatar_asset
            ):
                raise ValueError(f"角色素材不存在: {clean_avatar_asset}")
            role.avatar = clean_avatar_asset
        if clear_chat_background:
            role.chat_background = None
        if chat_background is not None:
            clean_chat_background = normalize_rel_path(chat_background)
            if clean_chat_background and not self._assets.is_role_asset_path(
                role.id, clean_chat_background
            ):
                raise ValueError(f"角色素材不存在: {clean_chat_background}")
            role.chat_background = clean_chat_background
        if clear_illustrations:
            self._remove_illustrations(role, list(role.illustrations))
            role.asset_category_bindings = {}
        self._remove_illustrations(role, removed_illustrations)
        if illustration_sources:
            category_id = str(illustration_category_id or "").strip()
            if not category_id:
                category_id = role.asset_categories[0].id
            if category_id not in {category.id for category in role.asset_categories}:
                raise ValueError(f"角色素材分类不存在: {category_id}")
            imported = []
            for source in illustration_sources:
                key = self.import_asset(role.id, source, prefix="illustration")
                created_assets.append(key)
                imported.append(key)
            role.illustrations.extend(imported)
            role.asset_category_bindings.update(
                {path: category_id for path in imported}
            )

    def _remove_illustrations(
        self, role: RoleRecord, removed_illustrations: list[str] | None
    ) -> None:
        if not removed_illustrations:
            return
        removed_set = {
            normalize_rel_path(str(path)) or ""
            for path in removed_illustrations
            if str(path).strip()
        }
        if not removed_set:
            return
        kept: list[str] = []
        for rel_path in role.illustrations:
            normalized = normalize_rel_path(rel_path) or ""
            if normalized not in removed_set:
                kept.append(rel_path)
                continue
            if role.avatar == normalized:
                role.avatar = None
            if role.chat_background == normalized:
                role.chat_background = None
            role.asset_category_bindings.pop(normalized, None)
        role.illustrations = kept

    # Private compatibility methods remain for existing diagnostics and tests.
    def _load_payload(self) -> dict[str, Any]:
        return self._repository.load_payload()

    def _save_roles(self, roles: list[RoleRecord]) -> None:
        self._repository.save_roles(roles)

    def _resolve_asset_path(self, rel_path: str | None) -> Path | None:
        return self._assets.resolve_path(rel_path)

    def _remove_asset_relpath(self, rel_path: str | None) -> None:
        self._assets.remove(rel_path)

    def _is_role_asset_path(self, role_id: str, rel_path: str) -> bool:
        return self._assets.is_role_asset_path(role_id, rel_path)

    def _normalize_asset_categories(
        self,
        categories: list[RoleAssetCategory | dict[str, Any]],
    ) -> list[RoleAssetCategory]:
        return self._assets.normalize_categories(categories)

    def _normalize_asset_category_bindings(
        self,
        role: RoleRecord,
        bindings: dict[str, str],
        *,
        categories: list[RoleAssetCategory] | None = None,
    ) -> dict[str, str]:
        return self._assets.normalize_category_bindings(
            role, bindings, categories=categories
        )
