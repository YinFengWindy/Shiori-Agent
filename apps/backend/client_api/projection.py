"""Explicit public chat DTOs; private bridge payloads are not a public schema."""

from __future__ import annotations

from typing import Any

from conversation.context_scope import in_desktop_view
from session.manager.models import message_thread_id

from .media import RemoteMedia


def fields(value: dict[str, Any], names: tuple[str, ...]) -> dict[str, Any]:
    """Pick only documented scalar fields from an internal payload."""
    return {
        name: value[name]
        for name in names
        if name in value
        and isinstance(value[name], (str, int, float, bool, type(None)))
    }


class RemoteProjection:
    """Own the role/message/session view shared by responses and live events."""

    def __init__(self, media: RemoteMedia) -> None:
        self.media = media

    def role(self, value: dict[str, Any]) -> dict[str, Any]:
        """Project a role card without runtime configuration or plugin state."""
        result = fields(value, ("id", "name", "description"))
        result["avatar"] = self.media.grant(value.get("avatar_abs"))
        result["background"] = self.media.grant(value.get("chat_background_abs"))
        preview = value.get("last_message")
        if isinstance(preview, dict):
            result["last_message"] = fields(
                preview, ("role", "content", "timestamp", "has_media")
            )
        return result

    def session(self, value: dict[str, Any]) -> dict[str, Any]:
        """Project shared session identity and dates, never arbitrary metadata."""
        return fields(value, ("key", "created_at", "updated_at", "revision"))

    def message(self, value: dict[str, Any], role_id: str) -> dict[str, Any] | None:
        """Only the role's desktop conversation is visible in main chat."""
        if not in_desktop_view(role_id, message_thread_id(value)):
            return None
        result = fields(
            value, ("id", "seq", "role", "content", "timestamp", "reasoning_content")
        )
        media = value.get("media")
        result["media_items"] = (
            [
                {**ref, "index": index}
                for index, item in enumerate(media)
                for ref in [self.media.describe(item)]
                if ref is not None
            ]
            if isinstance(media, list)
            else []
        )
        result["media"] = [item["url"] for item in result["media_items"]]
        metadata = value.get("metadata")
        result["metadata"] = fields(
            metadata if isinstance(metadata, dict) else {},
            (
                "turn_id",
                "client_message_id",
                "operation_id",
                "trigger_user_message_id",
                "reply_to_message_id",
                "reply_to_content",
                "reply_to_sender",
                "interrupted",
                "streamed_reply",
            ),
        )
        metrics = metadata.get("turn_metrics") if isinstance(metadata, dict) else None
        if isinstance(metrics, dict):
            result["metadata"]["turn_metrics"] = fields(
                metrics, ("total_tokens", "thinking_duration_ms")
            )
        # Tool arguments/results remain chat content; their paths are not grants.
        groups = value.get("tool_chain")
        result["tool_chain"] = []
        if isinstance(groups, list):
            for group in groups:
                if not isinstance(group, dict):
                    continue
                calls = group.get("calls")
                result["tool_chain"].append(
                    {
                        **fields(group, ("text", "reasoning_content")),
                        "calls": (
                            [
                                {
                                    **fields(
                                        call, ("call_id", "name", "status", "result")
                                    ),
                                    **{
                                        name: (
                                            dict(call[name])
                                            if isinstance(call.get(name), dict)
                                            else {}
                                        )
                                        for name in ("arguments", "final_arguments")
                                    },
                                }
                                for call in calls
                                if isinstance(call, dict)
                            ]
                            if isinstance(calls, list)
                            else []
                        ),
                    }
                )
        return result

    def messages(self, value: object, role_id: str) -> list[dict[str, Any]]:
        """Filter every row, including messages carried by live update events."""
        if not isinstance(value, list):
            return []
        return [
            projected
            for item in value
            if isinstance(item, dict)
            for projected in [self.message(item, role_id)]
            if projected is not None
        ]

    def payload(self, value: dict[str, Any], role_id: str) -> dict[str, Any]:
        """Project known chat response/update shapes without recursive passthrough."""
        result = fields(
            value,
            (
                "turn_id",
                "session_key",
                "role_id",
                "status",
                "change",
                "operation_id",
                "found",
                "revision",
                "epoch",
            ),
        )
        if "active_turn" in value:
            active = value["active_turn"]
            result["active_turn"] = (
                fields(active, ("turn_id", "status"))
                if isinstance(active, dict)
                else None
            )
        if isinstance(value.get("message"), str):
            result["message"] = value["message"]
        for name in ("session",):
            if isinstance(value.get(name), dict):
                result[name] = self.session(value[name])
        page = value.get("page")
        if isinstance(page, dict):
            result["page"] = {
                **fields(
                    page,
                    (
                        "has_more",
                        "next_before_seq",
                        "total_count",
                        "limit",
                        "before_seq",
                        "oldest_seq",
                        "newest_seq",
                        "session_oldest_seq",
                        "session_newest_seq",
                        "revision",
                    ),
                ),
                "messages": self.messages(page.get("messages"), role_id),
            }
        for name in ("message", "message_payload"):
            if isinstance(value.get(name), dict):
                result[name] = self.message(value[name], role_id)
            elif name in value and value[name] is None:
                result[name] = None
        if "messages" in value:
            result["messages"] = self.messages(value["messages"], role_id)
        return result
