from __future__ import annotations

import json
from pathlib import Path

import pytest

from core.roles import RoleStore
from core.roles import assets as assets_module


def test_new_unbound_role_remains_unbound_when_models_are_added(tmp_path):
    store = RoleStore(tmp_path)
    store.create_role(name="Mira", system_prompt="mira", role_id="mira")
    restarted = RoleStore(tmp_path)
    assert restarted.migrate_model_selections(dialogue_registration_id="new-model") == 0
    assert (
        restarted.get_role("mira").runtime_config["dialogue_model_registration_id"]
        == ""
    )


def test_selection_migration_only_fills_missing_legacy_fields(tmp_path):
    store = RoleStore(tmp_path)
    store.create_role(name="Mira", system_prompt="mira", role_id="mira")
    store.update_role("mira", runtime_config={"old_setting": True})
    assert store.migrate_model_selections(dialogue_registration_id="first") == 2
    assert store.migrate_model_selections(dialogue_registration_id="second") == 0
    store.update_role(
        "mira", runtime_config={"dialogue_model_registration_id": "deleted"}
    )
    store.migrate_model_selections(dialogue_registration_id="second")
    assert (
        store.get_role("mira").runtime_config["dialogue_model_registration_id"]
        == "deleted"
    )


def test_new_roles_stay_unbound_after_model_selection_migration(tmp_path):
    store = RoleStore(tmp_path)
    store.create_role(name="Mira", system_prompt="mira", role_id="mira")
    store.migrate_model_selections(dialogue_registration_id="new-model")
    next_role = store.create_role(name="Next", system_prompt="next")
    assert next_role.runtime_config["dialogue_model_registration_id"] == ""
    assert store.get_role("mira").runtime_config["dialogue_model_registration_id"] == ""


def test_explicit_model_binding_is_persisted(tmp_path):
    store = RoleStore(tmp_path)
    role = store.create_role(
        name="Mira",
        system_prompt="mira",
        runtime_config={
            "dialogue_model_registration_id": "selected-model",
        },
    )
    assert (
        RoleStore(tmp_path)
        .get_role(role.id)
        .runtime_config["dialogue_model_registration_id"]
        == "selected-model"
    )


@pytest.mark.parametrize("failure_phase", ["copy", "manifest"])
@pytest.mark.parametrize("preexisting_directory", [False, True])
def test_failed_role_creation_cleans_only_its_own_imported_assets(
    tmp_path, monkeypatch, failure_phase, preexisting_directory
):
    store = RoleStore(tmp_path)
    store.create_role(name="Existing", system_prompt="existing", role_id="existing")
    source = tmp_path / "source.png"
    source.write_bytes(b"image")
    directory = store.assets_dir / "new-role"
    if preexisting_directory:
        directory.mkdir()
        (directory / "unrelated.png").write_bytes(b"keep")
    original_copy = assets_module.shutil.copy2
    original_save = store._save_roles
    copies = 0

    def fail_second_copy(source_path, target):
        nonlocal copies
        copies += 1
        if copies == 2:
            Path(target).write_bytes(b"partial")
            raise PermissionError("copy unavailable")
        return original_copy(source_path, target)

    def fail_manifest(_roles):
        raise PermissionError("manifest unavailable")

    if failure_phase == "copy":
        monkeypatch.setattr(assets_module.shutil, "copy2", fail_second_copy)
    else:
        monkeypatch.setattr(store, "_save_roles", fail_manifest)
    with pytest.raises(PermissionError, match=f"{failure_phase} unavailable"):
        store.create_role(
            name="New",
            system_prompt="new",
            role_id="new-role",
            avatar_source=source,
            illustration_sources=[source],
        )
    assert [role.id for role in store.list_roles()] == ["existing"]
    if preexisting_directory:
        assert [path.name for path in directory.iterdir()] == ["unrelated.png"]
        assert (directory / "unrelated.png").read_bytes() == b"keep"
    else:
        assert not directory.exists()
    monkeypatch.setattr(assets_module.shutil, "copy2", original_copy)
    monkeypatch.setattr(store, "_save_roles", original_save)
    assert store.create_role(
        name="New", system_prompt="new", role_id="new-role", avatar_source=source
    ).avatar


def test_profile_update_persists_constraints_without_rewriting_legacy_background(
    tmp_path,
):
    store = RoleStore(tmp_path)
    store.create_role(
        name="Mira", system_prompt="旧规则", background="旧背景", role_id="mira"
    )

    store.update_role(
        "mira",
        profile={
            "character": {
                "profile": "新资料",
                "behavior_rules": "新规则",
                "response_constraints": "新约束",
            },
            "knowledge_base": {"enabled": True, "token_budget": 1},
        },
    )
    reloaded = store.get_role("mira")

    assert reloaded is not None
    assert reloaded.background == "旧背景"
    assert reloaded.profile.character.profile == "新资料"
    assert reloaded.profile.character.response_constraints == "新约束"
    assert "knowledge_base" not in reloaded.to_dict()["profile"]


def test_legacy_manifest_knowledge_is_ignored_and_removed_on_next_save(tmp_path):
    store = RoleStore(tmp_path)
    store.create_role(name="Mira", system_prompt="mira", role_id="mira")
    payload = json.loads(store.manifest_path.read_text(encoding="utf-8"))
    payload["roles"][0]["profile"]["knowledge_base"] = {
        "enabled": True,
        "entries": [{"content": "旧知识"}],
    }
    store.manifest_path.write_text(json.dumps(payload), encoding="utf-8")

    role = RoleStore(tmp_path).get_role("mira")
    assert "knowledge_base" not in role.profile.to_dict()
    store.update_role("mira", name="Mira updated")

    saved = json.loads(store.manifest_path.read_text(encoding="utf-8"))
    assert "knowledge_base" not in saved["roles"][0]["profile"]


def test_structured_profile_can_clear_rules_without_legacy_validation_or_background_write(
    tmp_path,
):
    store = RoleStore(tmp_path)
    store.create_role(
        name="Mira", system_prompt="旧规则", background="旧背景", role_id="mira"
    )

    store.update_role(
        "mira",
        system_prompt="",
        background="不应保存的旧表单值",
        profile={
            "character": {
                "profile": "资料",
                "behavior_rules": "",
                "response_constraints": "约束",
            }
        },
    )

    reloaded = store.get_role("mira")
    assert reloaded is not None
    assert reloaded.background == "旧背景"
    assert reloaded.profile.character.behavior_rules == ""
    assert reloaded.profile.character.profile == "资料"
    assert reloaded.profile.character.response_constraints == "约束"

    with pytest.raises(ValueError, match="role.system_prompt"):
        store.update_role("mira", system_prompt="")


def test_role_store_raises_for_corrupted_manifest(tmp_path):
    store = RoleStore(tmp_path)
    store.manifest_path.write_text("{broken", encoding="utf-8")

    with pytest.raises(json.JSONDecodeError):
        store.list_roles()


def test_role_store_rejects_invalid_manifest_shape(tmp_path):
    store = RoleStore(tmp_path)
    store.manifest_path.write_text("[]", encoding="utf-8")

    with pytest.raises(ValueError, match="角色清单格式无效"):
        store.list_roles()


def test_plugin_settings_preserves_opaque_data_during_other_role_edits(tmp_path):
    from core.roles.plugin_capability import HostRoles

    store = RoleStore(tmp_path)
    store.create_role(name="Mira", system_prompt="mira", role_id="mira")
    storage = HostRoles(store).plugin_settings("mira", "proactive")
    original = {"enabled": True, "profile": "quiet", "future": {"opaque": [1, 2]}}
    storage.write(original)
    original["future"]["opaque"].append(3)
    store.update_role("mira", description="edited")
    reloaded = RoleStore(tmp_path).get_role("mira")
    assert reloaded is not None
    assert reloaded.proactive == {
        "enabled": True,
        "profile": "quiet",
        "future": {"opaque": [1, 2]},
    }
    assert reloaded.description == "edited"
    with pytest.raises(KeyError):
        HostRoles(store).plugin_settings("mira", "other")
    with pytest.raises(TypeError):
        storage.write({"invalid": object()})
    assert storage.read() == reloaded.proactive


@pytest.mark.asyncio
async def test_deleting_a_role_forgets_the_user_identity_on_its_accounts(tmp_path):
    from shiori_sdk.accounts.models import AccountDeletionPlan
    from core.identity import IdentityChat

    store = RoleStore(tmp_path)
    store.create_role(name="Mira", system_prompt="mira", role_id="mira")
    account = store.accounts.register(
        plugin_id="qqbot",
        platform="qqbot",
        platform_account_id="app",
        config_ref="app",
        token="live",
        role_id="mira",
    )

    async def done() -> None:
        return None

    store.accounts.set_delete_handler(
        "qqbot", lambda _ref: AccountDeletionPlan(done, done)
    )
    store.identities.pair(
        store.identities.create_pairing_code().code,
        record=account.record,
        user_id="open-1",
        scope="account",
        chat=IdentityChat(account.record.id, "qqbot", "c2c:open-1"),
    )

    await store.accounts.delete_role_accounts("mira")

    assert store.identities.list() == []


def test_clearing_shared_avatar_keeps_illustration_file(tmp_path):
    store = RoleStore(tmp_path)
    source = tmp_path / "source.png"
    source.write_bytes(b"image")
    role = store.create_role(
        name="Role", system_prompt="role", role_id="role", illustration_sources=[source]
    )
    key = role.illustrations[0]
    store.update_role(role.id, avatar_asset=key)
    store.update_role(role.id, clear_avatar=True)
    assert (store.roles_dir / key).read_bytes() == b"image"


def test_asset_removal_prunes_mood_binding(tmp_path):
    store = RoleStore(tmp_path)
    source = tmp_path / "source.png"
    source.write_bytes(b"image")
    role = store.create_role(
        name="Role", system_prompt="role", role_id="role", illustration_sources=[source]
    )
    key = role.illustrations[0]
    store.update_role(
        role.id,
        runtime_config={
            "mood_catalog": ["happy"],
            "default_mood": "happy",
            "mood_illustration_bindings": {"happy": key},
        },
    )
    role = store.update_role(role.id, removed_illustrations=[key])
    assert "happy" not in role.runtime_config["mood_illustration_bindings"]


def test_failed_asset_update_retains_old_files_and_removes_new_copy(
    tmp_path, monkeypatch
):
    store = RoleStore(tmp_path)
    source = tmp_path / "source.png"
    source.write_bytes(b"image")
    role = store.create_role(
        name="Role",
        system_prompt="role",
        role_id="role",
        avatar_source=source,
        illustration_sources=[source],
    )
    default_category = role.asset_categories[0].to_dict()
    role = store.update_role(
        role.id,
        asset_categories=[default_category, {"id": "extra", "name": "Extra"}],
        asset_category_bindings_patch={role.illustrations[0]: "extra"},
    )
    original = set((store.assets_dir / role.id).iterdir())

    def fail(*args, **kwargs):
        raise PermissionError("manifest unavailable")

    monkeypatch.setattr(store._repository, "save_roles", fail)
    with pytest.raises(PermissionError, match="manifest unavailable"):
        store.update_role(
            role.id,
            avatar_source=source,
            asset_categories=[default_category],
            removed_illustrations=role.illustrations,
        )
    assert set((store.assets_dir / role.id).iterdir()) == original
    assert all(path.read_bytes() == b"image" for path in original)
    unchanged = store.get_role(role.id)
    assert unchanged is not None and unchanged.to_dict() == role.to_dict()


def test_role_patches_keep_disjoint_fields_provenance_and_plugin_runtime(tmp_path):
    store = RoleStore(tmp_path)
    store.create_role(
        role_id="role",
        name="Role",
        system_prompt="role",
        profile={
            "character": {"profile": "initial", "behavior_rules": "rule"},
            "import_provenance": {"format": "ccv3", "creator": "author"},
        },
        runtime_config={
            "plugin_owned": {"nested": True},
            "dialogue_model_registration_id": "first",
        },
    )
    store.update_role(
        "role",
        profile_patch={"character": {"nickname": "nick"}},
        runtime_patch={"natural_chat_enabled": False},
    )
    store.update_role(
        "role",
        profile_patch={"character": {"personality": "new"}},
        runtime_patch={"dialogue_model_registration_id": "second"},
    )
    role = store.get_role("role")
    assert (
        role.profile.character.nickname == "nick"
        and role.profile.character.personality == "new"
    )
    assert role.profile.import_provenance.creator == "author"
    assert role.runtime_config["plugin_owned"] == {"nested": True}
    assert role.runtime_config["natural_chat_enabled"] is False
    assert role.runtime_config["dialogue_model_registration_id"] == "second"


def test_mood_binding_patch_preserves_independent_unillustrated_moods(tmp_path):
    store = RoleStore(tmp_path)
    source = tmp_path / "source.png"
    source.write_bytes(b"image")
    role = store.create_role(
        role_id="role",
        name="Role",
        system_prompt="role",
        illustration_sources=[source],
        runtime_config={"mood_catalog": ["无图"], "default_mood": "无图"},
    )
    key = role.illustrations[0]
    bound = store.update_role(
        "role", runtime_patch={"mood_illustration_bindings": {"开心": key}}
    )
    assert bound.runtime_config["mood_catalog"] == ["无图", "开心"]
    assert bound.runtime_config["default_mood"] == "无图"
    unbound = store.update_role("role", removed_illustrations=[key])
    assert unbound.runtime_config["mood_catalog"] == ["无图"]
    assert unbound.runtime_config["mood_illustration_bindings"] == {}
    assert unbound.runtime_config["default_mood"] == "无图"
