from __future__ import annotations

from collections.abc import Collection, Iterable
from pathlib import Path
from typing import Any

from client_api.resources import ClientResources
from desktop_bridge.operation_context import caller_scope, PROCESS_EPOCH
from conversation.context_scope import desktop_view_thread_ids, in_desktop_view
from client_api.contracts.models import (
    ClientMessage,
    ClientMessageMetadata,
    ClientMessagePage,
    ClientSessionMetadata,
    ClientSessionSummary,
)
from session.manager import Session
from session.manager.helpers import (
    ROLE_SESSION_PREFIX,
    is_role_session_key,
    role_id_from_session_key,
)
from session.manager.models import message_thread_id

# The chat list shows one line; the renderer strips Markdown from this prefix.
_PREVIEW_MAX_CHARS = 200
# Messages per page when a chat (desktop or phone) asks without a limit.
MESSAGE_PAGE_SIZE = 50


def message_preview(message: dict[str, Any]) -> dict[str, Any]:
    """A stored message as a light chat-list preview (content capped)."""
    return {
        "role": str(message.get("role") or ""),
        "content": str(message.get("content") or "")[:_PREVIEW_MAX_CHARS],
        "timestamp": str(message.get("timestamp") or ""),
        "has_media": bool(message.get("media")),
    }


class DesktopSessionPresenter:
    """Builds desktop session payloads from formal thread and runtime state.

    A role session also stores the role's channel threads; every read here
    shows only the desktop conversation (``in_desktop_view``).
    """

    def __init__(
        self,
        conversation_service,
        *,
        resources: ClientResources | None = None,
    ) -> None:
        self._conversation_service = conversation_service
        self._resources = resources

    def serialize(self, session: Session) -> dict[str, Any]:
        """Returns the desktop-compatible role session snapshot."""
        payload = self.serialize_summary(session)
        payload["messages"] = [
            self.serialize_message(message)
            for message in self.desktop_messages(session.key, session.messages)
        ]
        return payload

    def serialize_summary(self, session: Session) -> dict[str, Any]:
        """Returns session metadata without the full message history."""
        return ClientSessionSummary.model_validate(
            {
                "key": session.key,
                "created_at": session.created_at.isoformat(),
                "updated_at": session.updated_at.isoformat(),
                "last_consolidated": session.last_consolidated,
                "metadata": self._session_metadata(session.metadata),
                "revision": self._session_store().session_revision(session.key),
            }
        ).model_dump(exclude_unset=True)

    def serialize_stored_summary(self, session_key: str) -> dict[str, Any]:
        """Read authoritative metadata without loading or creating a cached session."""
        store = self._session_store()
        meta = store.get_session_meta(session_key)
        summary = self.serialize_summary(Session(key=session_key))
        if meta is not None:
            summary.update(
                {
                    key: meta[key]
                    for key in (
                        "created_at",
                        "updated_at",
                        "last_consolidated",
                        "metadata",
                    )
                }
            )
        summary["metadata"] = self._session_metadata(summary["metadata"])
        return ClientSessionSummary.model_validate(summary).model_dump(
            exclude_unset=True
        )

    def serialize_snapshot(self, session: Session) -> dict[str, Any]:
        """Read summary and latest page under one database snapshot."""
        store = self._session_store()
        with store.transaction():
            summary = self.serialize_stored_summary(session.key)
            page = self.serialize_page(session)
            return {"session": summary, "page": page, "revision": summary["revision"]}

    def serialize_message(self, message: dict[str, Any]) -> dict[str, Any]:
        """Serializes one message using the same desktop sanitization contract."""
        serialized = self._serialize_message(message)
        serialized["media_items"] = self._media_items(message)

        if message.get("seq") is not None:
            serialized["seq"] = int(message["seq"])
        if message.get("session_key"):
            serialized["session_key"] = str(message["session_key"])
        if message.get("is_target") is not None:
            serialized["is_target"] = bool(message["is_target"])
        return ClientMessage.model_validate(serialized).model_dump(exclude_unset=True)

    def serialize_page(
        self,
        session: Session,
        *,
        before_seq: int | None = None,
        limit: int = MESSAGE_PAGE_SIZE,
    ) -> dict[str, Any]:
        """Reads a bounded message page directly from the session store."""
        store = self._session_store()
        page = store.fetch_messages_page(
            session.key,
            before_seq=before_seq,
            limit=limit,
            thread_ids=self._desktop_thread_ids(session.key),
        )
        page["messages"] = [
            self.serialize_message(message) for message in page["messages"]
        ]
        page["revision"] = store.session_revision(session.key)
        return ClientMessagePage.model_validate(page).model_dump(exclude_unset=True)

    def serialize_around(
        self, message_id: str, *, session_key: str, context: int = 5
    ) -> dict[str, Any]:
        """Read a visible target, its neighbours and revision in one snapshot."""
        store = self._session_store()
        with store.transaction():
            result = store.fetch_message_around(
                message_id,
                context=context,
                thread_ids_for_session=self._desktop_thread_ids,
            )
            if not result.get("messages") or result.get("session_key") != session_key:
                raise ValueError("消息不存在或不属于当前角色主聊天")
            result["messages"] = [self.serialize_message(m) for m in result["messages"]]
            summary = self.serialize_stored_summary(session_key)
            return {
                "role_id": role_id_from_session_key(session_key),
                "epoch": PROCESS_EPOCH,
                "revision": summary["revision"],
                "session": summary,
                "around": result,
            }

    def serialize_search(
        self,
        query: str,
        *,
        current_role_ids: Collection[str],
        session_key: str | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> dict[str, Any]:
        """Filter current-role membership and each row's projection before paging."""
        current_roles = frozenset(current_role_ids)

        def include(message):
            role_id = role_id_from_session_key(message["session_key"])
            return role_id in current_roles and in_desktop_view(
                role_id, message_thread_id(message)
            )

        with self._session_store().transaction():
            results, total = self._session_store().search_message_previews(
                query,
                session_key=session_key,
                limit=limit,
                offset=offset,
                session_prefix=ROLE_SESSION_PREFIX,
                include=include,
            )
        for result in results:
            result["role_id"] = role_id_from_session_key(result["session_key"])
        safe_limit = max(1, min(int(limit), 100))
        safe_offset = max(0, int(offset))
        return {
            "results": results,
            "total_count": total,
            "query": query,
            "limit": safe_limit,
            "offset": safe_offset,
            "has_more": safe_offset + len(results) < total,
        }

    def serialize_image_history(self, session_key: str) -> dict[str, Any]:
        """Read the complete media-only index and revision in one snapshot."""
        store = self._session_store()
        with store.transaction():
            rows = store.fetch_image_history(
                session_key, thread_ids=self._desktop_thread_ids(session_key)
            )
            return {
                "role_id": role_id_from_session_key(session_key),
                "session_key": session_key,
                "epoch": PROCESS_EPOCH,
                "revision": store.session_revision(session_key),
                "media_items": [
                    {
                        "message_id": row["id"],
                        "seq": row["seq"],
                        "timestamp": row["timestamp"],
                        "media_items": self._media_items(
                            {**row, "session_key": session_key}
                        ),
                    }
                    for row in rows
                ],
            }

    def _media_items(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        """Describe original resource slots without manufacturing chat fields."""
        if self._resources is None:
            return []
        message_id = message.get("id") or ""
        persisted = (
            self._session_store().get_message(message_id) if message_id else None
        )
        session_key = str(
            message.get("session_key") or (persisted or {}).get("session_key") or ""
        )
        if not session_key.startswith(ROLE_SESSION_PREFIX):
            return []
        return [
            {
                **self._resources.describe(
                    self._resources.sign(
                        {
                            "kind": "message",
                            "role_id": role_id_from_session_key(session_key),
                            "message_id": message_id,
                            "index": index,
                        }
                    ),
                    caller_scope.get(),
                    fallback_name=Path(location).name,
                ).model_dump(),
                "index": index,
            }
            for index, location in enumerate(message.get("media") or [])
        ]

    def last_message_preview(self, session_key: str) -> dict[str, Any] | None:
        """Returns the newest desktop message as a light chat-list preview."""
        messages = self._session_store().fetch_messages_page(
            session_key,
            limit=1,
            thread_ids=self._desktop_thread_ids(session_key),
        )["messages"]
        return message_preview(messages[-1]) if messages else None

    def newest_thread_messages(
        self, session_key: str, thread_ids: Collection[str]
    ) -> dict[str, dict[str, Any]]:
        """The newest stored message of each thread in ``session_key``, by thread."""
        return self._session_store().fetch_newest_thread_messages(
            session_key, thread_ids
        )

    def thread_messages_page(
        self,
        session_key: str,
        thread_id: str,
        *,
        before_seq: int | None = None,
        limit: int = MESSAGE_PAGE_SIZE,
    ) -> dict[str, Any]:
        """One page of a single thread's stored messages in ``session_key``.

        Raw store rows, oldest first, with the store's ``has_more`` and
        ``next_before_seq`` cursor (see ``fetch_messages_page``).
        """
        return self._session_store().fetch_messages_page(
            session_key, before_seq=before_seq, limit=limit, thread_ids=[thread_id]
        )

    def desktop_messages(
        self, session_key: str, messages: Iterable[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Keeps the messages the desktop chat shows; other sessions keep all."""
        if not is_role_session_key(session_key):
            return list(messages)
        role_id = role_id_from_session_key(session_key)
        return [
            message
            for message in messages
            if in_desktop_view(role_id, message_thread_id(message))
        ]

    def _desktop_thread_ids(self, session_key: str) -> frozenset[str] | None:
        """The threads of a role session the desktop chat shows; None elsewhere."""
        if not is_role_session_key(session_key):
            return None
        return desktop_view_thread_ids(
            role_id_from_session_key(session_key),
            self._session_store().session_thread_ids(session_key),
        )

    def _session_store(self):
        manager = getattr(self._conversation_service, "_session_manager", None)
        store = getattr(manager, "_store", None)
        if store is None:
            raise RuntimeError("session store unavailable for desktop pagination")
        return store

    @staticmethod
    def _session_metadata(value: dict[str, Any]) -> dict[str, Any]:
        """Keep only the formal role display state needed by owner clients."""
        return ClientSessionMetadata.model_validate(
            {
                key: value[key]
                for key in ClientSessionMetadata.model_fields
                if key in value
            }
        ).model_dump(exclude_unset=True)

    @staticmethod
    def _serialize_message(message: dict[str, Any]) -> dict[str, Any]:
        metadata = message.get("metadata")
        merged_metadata = {
            key: metadata[key]
            for key in ClientMessageMetadata.model_fields
            if isinstance(metadata, dict) and key in metadata
        }
        # Proactive is a formal stored message column, not arbitrary metadata.
        if isinstance(message.get("proactive"), bool):
            merged_metadata["proactive"] = message["proactive"]
        raw_turn_metrics = merged_metadata.get("turn_metrics")
        if isinstance(raw_turn_metrics, dict):
            turn_metrics = {
                key: value
                for key in ("total_tokens", "thinking_duration_ms")
                if type(value := raw_turn_metrics.get(key)) is int and value >= 0
            }
            if turn_metrics:
                merged_metadata["turn_metrics"] = turn_metrics
            else:
                merged_metadata.pop("turn_metrics", None)
        media = list(message.get("media") or [])
        return {
            **({"id": message["id"]} if message.get("id") is not None else {}),
            "role": str(message.get("role") or ""),
            "content": str(message.get("content") or ""),
            **(
                {"timestamp": message["timestamp"]}
                if message.get("timestamp") is not None
                else {}
            ),
            "reasoning_content": message.get("reasoning_content"),
            "tool_chain": DesktopSessionPresenter._sanitize_tool_chain(
                message.get("tool_chain")
            ),
            "media": media,
            "media_items": [],
            "metadata": merged_metadata,
        }

    @staticmethod
    def _sanitize_tool_chain(value: object) -> list[dict[str, Any]]:
        if not isinstance(value, list):
            return []
        groups: list[dict[str, Any]] = []
        for raw_group in value:
            if not isinstance(raw_group, dict):
                continue
            calls: list[dict[str, Any]] = []
            for raw_call in raw_group.get("calls") or []:
                if not isinstance(raw_call, dict):
                    continue
                call_id = str(raw_call.get("call_id") or "").strip()
                tool_name = str(raw_call.get("name") or "").strip()
                if not call_id or not tool_name:
                    continue
                calls.append(
                    {
                        "call_id": call_id,
                        "name": tool_name,
                        "status": str(raw_call.get("status") or "success"),
                        "arguments": (
                            raw_call.get("arguments")
                            if isinstance(raw_call.get("arguments"), dict)
                            else {}
                        ),
                        "final_arguments": (
                            raw_call.get("final_arguments")
                            if isinstance(raw_call.get("final_arguments"), dict)
                            else {}
                        ),
                        "result": str(raw_call.get("result") or ""),
                    }
                )
            if calls:
                groups.append(
                    {
                        "text": str(raw_group.get("text") or ""),
                        "reasoning_content": str(
                            raw_group.get("reasoning_content") or ""
                        ),
                        "calls": calls,
                    }
                )
        return groups
