"""Member edits retain untouched fields and recheck authorization at persistence."""

import pytest
from conversation.service import LegacySessionDescriptor
from core.memory.member_profiles import MemberKey, MemberProfile, MemberProfiles
from core.identity import UserIdentity
from tests.backend.client_api.test_gateway import create_role


async def test_member_patch_retains_history_and_rechecks_new_binding_inside_write_lock(
    local_bridge, monkeypatch
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    thread = service.conversation_service.ensure_thread_for_session(
        LegacySessionDescriptor(
            session_key="qq:peer", role_id="mira", channel="qq", chat_id="peer"
        )
    )
    store = MemberProfiles(service.workspace)
    key = MemberKey("qq", "peer")
    original = MemberProfile(
        key,
        nicknames=("old", "new"),
        thread_ids=(thread.id, "other"),
        brief="short",
        profile="long",
    )
    store.write("mira", original)
    handler = service.request_router._phone_memory
    payload = {
        "role_id": "mira",
        "thread_id": thread.id,
        "sender_id": "peer",
        "brief": "edited",
    }
    await handler.handle("phone.member.profile.save", payload)
    saved = store.read("mira", key)
    assert (
        saved.brief == "edited"
        and saved.profile == "long"
        and saved.nicknames == original.nicknames
        and saved.thread_ids == original.thread_ids
    )
    service.role_store.accounts.register(
        plugin_id="qq",
        platform="qq",
        platform_account_id="one",
        config_ref="saved",
        token="token",
        role_id="mira",
        generation=service.role_store.accounts._runtime.published_generation,
    )
    initial = handler._member
    calls = 0

    def changed_before_lock(value):
        nonlocal calls
        calls += 1
        if calls == 2:
            service.role_store.identities._write(
                [
                    UserIdentity(
                        id="bound",
                        plugin_id="qq",
                        user_id="peer",
                        scope="platform",
                        account_id="",
                        bound_at="now",
                    )
                ]
            )
        return initial(value)

    monkeypatch.setattr(handler, "_member", changed_before_lock)
    with pytest.raises(ValueError, match="用户本人"):
        await handler.handle(
            "phone.member.profile.save", {**payload, "brief": "must not save"}
        )
    assert store.read("mira", key) == saved
