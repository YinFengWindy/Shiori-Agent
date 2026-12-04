"""Permission merging and account reincarnation protect real persisted state."""

from types import SimpleNamespace
import pytest
from core.accounts import AccountRegistry


def account(registry, token="token"):
    return registry.register(
        plugin_id="channel",
        platform="channel",
        platform_account_id="one",
        config_ref="saved",
        token=token,
        role_id="mira",
    )


async def test_patch_preserves_disjoint_edits_and_stale_incarnation_cannot_grant_or_delete():
    registry = AccountRegistry(lambda role: role == "mira")
    row = account(registry)
    identity = row.record.id
    version = registry.version(identity)
    saved = []
    registry.set_rules_handler("channel", lambda ref, rules: saved.append(rules))
    changes = []
    registry.add_change_listener(changes.append)
    registry.patch_response_rules(
        identity,
        role_id="mira",
        account_version=version,
        patch={"private_enabled": False},
    )
    registry.patch_response_rules(
        identity,
        role_id="mira",
        account_version=version,
        patch={"blocked_sender_ids": ["blocked"]},
    )
    assert saved[-1].private_enabled is False and saved[-1].blocked_sender_ids == (
        "blocked",
    )
    assert changes == [identity, identity]
    assert registry.version(identity) == version
    completed = []

    async def disconnect():
        completed.append("disconnect")

    async def purge():
        completed.append("purge")

    registry.set_delete_handler(
        "channel", lambda _: SimpleNamespace(disconnect=disconnect, purge=purge)
    )
    await registry.delete(identity, role_id="mira", account_version=version)
    account(registry)
    assert registry.version(identity) != version
    with pytest.raises(ValueError):
        registry.patch_response_rules(
            identity,
            role_id="mira",
            account_version=version,
            patch={"allow_full_tools": True},
        )
    with pytest.raises(ValueError):
        await registry.delete(identity, role_id="mira", account_version=version)
    assert completed == ["disconnect", "purge"]
    assert not registry.get(identity).record.response_rules.allow_full_tools


async def test_persistence_rejection_and_partial_delete_keep_actual_retryable_state():
    registry = AccountRegistry(lambda _: True)
    row = account(registry)
    key, version = row.record.id, registry.version(row.record.id)

    def reject(_ref, _rules):
        raise ValueError("fixed peer refuses")

    registry.set_rules_handler("channel", reject)
    with pytest.raises(ValueError):
        registry.patch_response_rules(
            key,
            role_id="mira",
            account_version=version,
            patch={"allow_full_tools": True},
        )
    assert not registry.get(key).record.response_rules.allow_full_tools

    async def disconnect():
        registry.unregister(key, "token")

    async def purge():
        raise OSError("failed purge")

    registry.set_delete_handler(
        "channel", lambda _: SimpleNamespace(disconnect=disconnect, purge=purge)
    )
    with pytest.raises(OSError):
        await registry.delete(key, role_id="mira", account_version=version)
    assert not registry.get(key).runtime_active
    assert registry.version(key) == version
