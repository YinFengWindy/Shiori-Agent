"""Exact external conversation and identity resource positions."""

from pathlib import Path
from shiori_sdk.channels.message_source import MessageSource, REPLY_TO_MEDIA_KEY
from session.manager.models import message_thread_id
from desktop_bridge.identity_requests import identity_avatar

AVATAR_KINDS = {"phone_chat_avatar", "phone_sender_avatar", "identity_avatar"}
PHONE_KINDS = {"phone_media", *AVATAR_KINDS}


def phone_resource_source(resources, owner: dict) -> tuple[Path, str]:
    """Recheck live role/thread/message/binding ownership for every signed position."""
    kind = owner["kind"]
    avatars = resources.roles.avatars.index()
    if kind == "identity_avatar":
        identity = next(
            (
                item
                for item in resources.roles.identities.list()
                if item.id == owner["identity_id"]
                and item.bound_at == owner["bound_at"]
            ),
            None,
        )
        if identity is None:
            raise FileNotFoundError("身份头像不可用")
        path = identity_avatar(
            identity, avatars, [item.record for item in resources.roles.accounts.list()]
        )
    else:
        role_id = owner["role_id"]
        if resources.roles.get_role(role_id) is None or resources.conversations is None:
            raise FileNotFoundError("会话资源不可用")
        conversations = (
            resources.conversations()
            if callable(resources.conversations)
            else resources.conversations
        )
        thread = conversations.role_channel_thread(role_id, owner["thread_id"])
        if thread is None:
            raise FileNotFoundError("会话资源不可用")
        if kind == "phone_chat_avatar":
            path = avatars.chat(thread.channel, thread.external_thread_id)
        else:
            if owner.get("stream") == "listening":
                row = conversations.listening.get_message(
                    thread.id, owner["message_id"]
                )
                if row is None or kind != "phone_sender_avatar":
                    raise FileNotFoundError("旁听资源不可用")
                source = row.message_source()
                message = None
            else:
                store = (
                    resources.sessions()
                    if callable(resources.sessions)
                    else resources.sessions
                )
                message = store.get_message(owner["message_id"])
                if (
                    message is None
                    or message.get("session_key") != "role:" + role_id
                    or message_thread_id(message) != thread.id
                ):
                    raise FileNotFoundError("消息资源不可用")
                source = MessageSource.from_metadata(
                    message.get("metadata") or {}, session_key="role:" + role_id
                )
            if kind == "phone_sender_avatar":
                if source.sender_id != owner["sender_id"] or (
                    message is not None and message.get("role") == "assistant"
                ):
                    raise FileNotFoundError("发送者头像不可用")
                path = avatars.sender(thread.channel, source.sender_id)
            else:
                if message is None:
                    raise FileNotFoundError("消息资源不可用")
                slot = owner.get("source")
                media = (
                    message.get("media")
                    if slot == "media"
                    else (
                        (message.get("metadata") or {}).get(REPLY_TO_MEDIA_KEY)
                        if slot == "quote"
                        else None
                    )
                )
                index = owner["index"]
                if (
                    not isinstance(media, list)
                    or type(index) is not int
                    or index < 0
                    or index >= len(media)
                ):
                    raise FileNotFoundError("消息资源不可用")
                path = media[index]
    if not path:
        raise FileNotFoundError("资源不可用")
    result = Path(path)
    return result, result.name


def project_phone_message(resources, row: dict, role_id: str, thread_id: str) -> dict:
    """Grant only explicit persisted media/quote/sender positions."""
    scope = {
        "role_id": role_id,
        "thread_id": thread_id,
        "message_id": row["id"],
        "stream": "listening" if row["listened"] else "conversation",
    }

    def media(paths, source):
        if row["listened"]:
            return []
        return [
            resources.describe(
                resources.sign(
                    {**scope, "kind": "phone_media", "source": source, "index": index}
                ),
                "local",
                fallback_name=Path(path).name,
            ).model_dump()
            for index, path in enumerate(paths)
        ]

    items = media(row["media"], "media")
    quote = row["quote"]
    if quote is not None:
        quote_items = media(quote["media"], "quote")
        quote = {
            **quote,
            "media_items": quote_items,
            "media": [item["url"] or "" for item in quote_items],
        }
    avatar = (
        resources.describe(
            resources.sign(
                {**scope, "kind": "phone_sender_avatar", "sender_id": row["sender_id"]}
            ),
            "local",
        ).model_dump()
        if row["sender_avatar_abs"]
        else None
    )
    return {
        **row,
        "media_items": items,
        "media": [item["url"] or "" for item in items],
        "quote": quote,
        "sender_avatar_resource": avatar,
        "sender_avatar_abs": avatar["url"] if avatar else None,
    }
