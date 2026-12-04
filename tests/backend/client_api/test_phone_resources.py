"""Real external slots remain separate from main chat and lose old authorization."""

import io
import json
from PIL import Image
from conversation.service import LegacySessionDescriptor
from core.channel_avatars import AvatarKey
from core.identity import IdentityChat
from client_api.gateway import RemoteGateway
from shiori_sdk.accounts.models import AccountRecord
from shiori_sdk.channels.message_source import MessageSource, REPLY_TO_MEDIA_KEY
from tests.backend.client_api.test_gateway import create_role, call


async def test_phone_media_and_quote_keep_positions_and_recheck_thread_ownership(
    local_bridge,
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    conversations = service.conversation_service
    thread = conversations.ensure_thread_for_session(
        LegacySessionDescriptor(
            session_key="qq:group", role_id="mira", channel="qq", chat_id="group"
        )
    )
    root = service.workspace / "media"
    root.mkdir(exist_ok=True)
    asset = root / "image.png"
    asset.write_bytes(b"image")
    session = service.session_manager.get_or_create("role:mira")
    session.add_message(
        "user",
        "external",
        media=[str(root / "missing.png"), str(asset)],
        metadata={"thread_id": thread.id, REPLY_TO_MEDIA_KEY: [str(asset)]},
    )
    service.session_manager.save(session)
    gateway = RemoteGateway(local_bridge, service.workspace)
    result = await call(
        gateway,
        "phone.conversation.messages",
        {"role_id": "mira", "thread_id": thread.id},
    )
    assert result["error"] is None, result
    row = result["payload"]["messages"][0]
    assert [item["availability"] for item in row["media_items"]] == [
        "missing",
        "available",
    ]
    assert (
        row["media"][0] == ""
        and row["quote"]["media_items"][0]["availability"] == "available"
    )
    assert str(service.workspace) not in json.dumps(result)
    refs = [row["media_items"][1]["id"], row["quote"]["media_items"][0]["id"]]
    resources = gateway.files.resources
    assert all(
        resources.local(ref, "device:test-device").size_bytes == 5 for ref in refs
    )
    forged = resources.sign(
        {"kind": "message", "role_id": "mira", "message_id": row["id"], "index": 1}
    )
    assert resources.describe(forged, "local").availability == "missing"
    conversations._store._conn.execute(
        "UPDATE threads SET archived = 1 WHERE id = ?", (thread.id,)
    )
    conversations._store._conn.commit()
    assert all(
        resources.describe(ref, "local").availability == "missing" for ref in refs
    )
    denied = await call(
        gateway,
        "phone.conversation.messages",
        {"role_id": "mira", "thread_id": thread.id},
    )
    assert denied["error"] is not None


async def test_avatar_positions_recheck_sender_thread_and_identity_binding(
    local_bridge,
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    roles = local_bridge.role_store
    conversations = service.conversation_service
    thread = conversations.ensure_thread_for_session(
        LegacySessionDescriptor(
            session_key="qq:group", role_id="mira", channel="qq", chat_id="group"
        )
    )
    avatar_bytes = io.BytesIO()
    Image.new("RGB", (2, 2), "blue").save(avatar_bytes, format="PNG")
    for kind, subject in (("chat", "group"), ("sender", "peer")):
        roles.avatars.save(
            AvatarKey.parse(kind, "qq", subject),
            avatar_bytes.getvalue(),
            plugin_id="qq-test",
        )
    session = service.session_manager.get_or_create("role:mira")
    session.add_message(
        "user",
        "external",
        metadata={
            "thread_id": thread.id,
            "message_source": MessageSource(
                channel="qq", chat_id="group", chat_type="group", sender_id="peer"
            ).to_metadata(),
        },
    )
    service.session_manager.save(session)
    record = AccountRecord("qq-test:owner", "qq-test", "qq", "owner", "owner", "mira")
    code = roles.identities.create_pairing_code()
    identity = roles.identities.pair(
        code.code,
        record=record,
        user_id="peer",
        scope="platform",
        chat=IdentityChat(record.id, "qq", "private"),
    )
    assert identity is not None
    gateway = RemoteGateway(local_bridge, service.workspace)
    listing = await call(gateway, "phone.conversations.list", {"role_id": "mira"})
    messages = await call(
        gateway,
        "phone.conversation.messages",
        {"role_id": "mira", "thread_id": thread.id},
    )
    identities = await call(gateway, "identities.list")
    assert listing["error"] is messages["error"] is identities["error"] is None
    chat_avatar = listing["payload"]["conversations"][0]["avatar_resource"]
    sender_avatar = messages["payload"]["messages"][0]["sender_avatar_resource"]
    identity_avatar = identities["payload"]["identities"][0]["avatar_resource"]
    resources = gateway.files.resources
    for item in (chat_avatar, sender_avatar, identity_avatar):
        assert item["availability"] == "available"
        local = resources.local(item["id"], "device:test-device")
        assert local.size_bytes > 0
    assert str(service.workspace) not in json.dumps([listing, messages, identities])
    sender_owner = resources.address(sender_avatar["id"])
    wrong_sender = resources.sign({**sender_owner, "sender_id": "other"})
    assert resources.describe(wrong_sender, "local").availability == "missing"
    roles.identities.unbind(identity.id)
    assert resources.describe(identity_avatar["id"], "local").availability == "missing"
    conversations._store._conn.execute(
        "UPDATE threads SET archived = 1 WHERE id = ?", (thread.id,)
    )
    conversations._store._conn.commit()
    for item in (chat_avatar, sender_avatar):
        assert resources.describe(item["id"], "local").availability == "missing"
