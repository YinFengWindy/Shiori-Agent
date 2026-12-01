from __future__ import annotations
import asyncio

from collections.abc import Awaitable, Callable
from typing import Any, Literal, cast

from shiori_sdk.channels.message_source import PERSISTED_USER_CONTENT_KEY
from core.roles import RoleAggregateService
from shiori_sdk.channels.reply_context import build_inbound_text_with_reply_context

from .app_service import DesktopAppService
from .chat_service import ChatTurnBusyError, DesktopChatService
from .session_presenter import DesktopSessionPresenter
from .context_requests import DesktopContextRequests
from shiori_sdk.commands import normalize_command
from session.manager import Session
from .chat_operations import operation_for_send, read_operation
from .operation_context import operation_fingerprint
from .operation_context import PROCESS_EPOCH

EventEmitter = Callable[[dict[str, Any]], Awaitable[None] | None]


class ChatSendRejected(ValueError):
    """A chat-send refusal proven to precede persistence and turn acceptance."""

    def __init__(
        self,
        message: str,
        *,
        code: Literal["invalid_request", "chat_busy"] = "invalid_request",
    ) -> None:
        super().__init__(message)
        self.code = code


class DesktopChatRequestHandler:
    """Owns desktop chat request normalization and turn dispatch."""

    def __init__(
        self,
        *,
        role_service: RoleAggregateService,
        app_service: DesktopAppService,
        chat_service: DesktopChatService,
        start_chat_turn: Callable[..., None],
        session_presenter: DesktopSessionPresenter,
        context_requests: DesktopContextRequests | None = None,
    ) -> None:
        self._role_service = role_service
        self._app_service = app_service
        self._chat_service = chat_service
        self._start_chat_turn = start_chat_turn
        self._session_presenter = session_presenter
        self._context_requests = context_requests
        self._operation_lock = asyncio.Lock()

    async def handle(
        self,
        method: str,
        payload: dict[str, Any],
        *,
        request_id: str,
        emit_event: EventEmitter,
    ) -> dict[str, Any] | None:
        if method in {"chat.context.status", "chat.context.compact"}:
            if self._context_requests is None:
                raise RuntimeError("上下文压缩尚未就绪")
            return await self._context_requests.invoke(
                str(payload.get("role_id") or "").strip(),
                compact=method == "chat.context.compact",
            )
        if method == "chat.send":
            if "operation_id" in payload:
                async with self._operation_lock:
                    return await self._send(
                        payload, request_id=request_id, emit_event=emit_event
                    )
            return await self._send(
                payload, request_id=request_id, emit_event=emit_event
            )
        if method == "chat.operation":
            async with self._operation_lock:
                return read_operation(
                    self, payload, fingerprint=operation_fingerprint.get()
                )
        if method == "session.sync":
            role_id = str(payload.get("role_id") or "").strip()
            self._role_service.repository.get_required(role_id)
            # Sync is a read: no lazy session creation or maintenance migration.
            session = Session(key=f"role:{role_id}")
            result = self._session_presenter.serialize_snapshot(session)
            result["epoch"] = PROCESS_EPOCH
            result["active_turn"] = self._chat_service.active_turn_state(session.key)
            return result
        if method == "chat.cancel":
            result = await self._chat_service.cancel_chat_turn_async(
                str(payload.get("session_key") or "").strip(),
                str(payload.get("turn_id") or "").strip(),
            )
            response: dict[str, Any] = {
                "status": result.status,
                "message": result.message,
                "session_key": result.session_key,
                "turn_id": result.turn_id,
            }
            if result.session is not None and result.interrupted_message is not None:
                response["session"] = self._session_presenter.serialize_summary(
                    result.session
                )
                response["message_payload"] = self._session_presenter.serialize_message(
                    result.interrupted_message
                )
            return response
        if method == "chat.retry":
            return await self._retry(
                payload, request_id=request_id, emit_event=emit_event
            )
        return None

    async def _retry(
        self,
        payload: dict[str, Any],
        *,
        request_id: str,
        emit_event: EventEmitter,
    ) -> dict[str, Any]:
        """Re-runs the latest failed turn on its already persisted user message.

        A failed desktop turn persists the user message and nothing after it
        (errors are never stored), so the retryable turn is exactly "the
        desktop conversation ends with this user message". Anything else — a
        reply already followed, or another desktop message arrived — is
        refused, and the timeline is never rewritten or given a duplicate user
        message. Channel messages stored in the same role session since then
        are not part of the desktop conversation and do not block the retry.
        """
        role_id = str(payload.get("role_id") or "").strip()
        turn_id = str(payload.get("turn_id") or "").strip()
        user_message_id = str(payload.get("user_message_id") or "").strip()
        if not turn_id:
            raise ValueError("turn_id 不能为空")
        if not user_message_id:
            raise ValueError("user_message_id 不能为空")
        aggregate = await self._role_service.open_role_async(role_id)
        session = aggregate.session
        if self._chat_service.is_busy(session.key):
            raise ChatTurnBusyError("当前会话已有正在执行的聊天任务")
        desktop_messages = self._session_presenter.desktop_messages(
            session.key, session.messages
        )
        user_message = desktop_messages[-1] if desktop_messages else None
        if (
            user_message is None
            or user_message.get("role") != "user"
            or str(user_message.get("id") or "") != user_message_id
        ):
            raise ValueError("只能重试最近一次失败的回合")

        content = str(user_message.get("content") or "")
        raw_metadata = user_message.get("metadata")
        stored_metadata = (
            cast(dict[str, object], raw_metadata)
            if isinstance(raw_metadata, dict)
            else {}
        )
        raw_media = user_message.get("media")
        media = (
            [str(item) for item in cast(list[object], raw_media)]
            if isinstance(raw_media, list)
            else []
        )
        metadata: dict[str, object] = dict(stored_metadata)
        metadata.update(
            {
                "request_id": request_id,
                "delivery_key": request_id,
                "turn_id": turn_id,
                "trigger_user_message_id": user_message_id,
            }
        )
        reply_to_content = str(metadata.get("reply_to_content") or "").strip()
        inbound_content = (
            build_inbound_text_with_reply_context(
                user_text=content,
                reply_text=reply_to_content,
                reply_sender=str(metadata.get("reply_to_sender") or "").strip(),
            )
            if reply_to_content
            else content
        )
        self._start_chat_turn(
            request_id=request_id,
            turn_id=turn_id,
            session_key=session.key,
            content=inbound_content,
            media=media,
            metadata=metadata,
            omit_user_turn=True,
            emit_event=emit_event,
        )
        return {
            "session": self._session_presenter.serialize_summary(session),
            "message": self._session_presenter.serialize_message(user_message),
            "turn_id": turn_id,
            "events": [],
        }

    async def _send(
        self,
        payload: dict[str, Any],
        *,
        request_id: str,
        emit_event: EventEmitter,
    ) -> dict[str, Any]:
        role_id = str(payload.get("role_id") or "").strip()
        turn_id = str(
            payload.get("turn_id") or payload.get("client_message_id") or request_id
        ).strip()
        content = str(payload.get("content") or "").strip()
        if normalize_command(content) == "/compact":
            if "operation_id" in payload:
                raise ChatSendRejected("上下文操作不支持聊天 operation_id")
            if self._context_requests is None:
                raise RuntimeError("上下文压缩尚未就绪")
            return {
                "context": await self._context_requests.invoke(role_id, compact=True)
            }
        raw_media = payload.get("media")
        media = (
            [str(item).strip() for item in raw_media if str(item).strip()]
            if isinstance(raw_media, list)
            else []
        )
        if not content and not media:
            raise ChatSendRejected("content 和 media 不能同时为空")
        if not turn_id:
            raise ChatSendRejected("turn_id 不能为空")
        aggregate = await self._role_service.open_role_async(role_id)
        session = aggregate.session
        operation = operation_for_send(payload, turn_id)
        if operation is not None:
            existing = read_operation(self, payload, fingerprint=operation.fingerprint)
            if existing["found"]:
                return existing
        try:
            self._chat_service.supersede_chat_turn(session.key)
        except ChatTurnBusyError as exc:
            # This refusal is before _persist_and_start; a busy error from
            # starting the accepted turn later must remain uncertain.
            raise ChatSendRejected(str(exc), code="chat_busy") from exc

        reply_to_content = str(payload.get("reply_to_content") or "").strip()
        reply_to_sender = str(payload.get("reply_to_sender") or "").strip()
        inbound_content = content
        metadata = self._build_metadata(payload, request_id=request_id)
        if reply_to_content:
            metadata["reply_to_content"] = reply_to_content
            metadata[PERSISTED_USER_CONTENT_KEY] = content
            inbound_content = build_inbound_text_with_reply_context(
                user_text=content,
                reply_text=reply_to_content,
                reply_sender=reply_to_sender,
            )
        metadata = self._app_service.build_desktop_user_message_metadata(
            metadata,
            role_id=aggregate.role.id,
            chat_id=session.key,
        )
        try:
            persisted_message = await self._persist_and_start(
                session=session,
                aggregate=aggregate,
                content=content,
                inbound_content=inbound_content,
                media=media,
                metadata=metadata,
                operation=operation,
                request_id=request_id,
                turn_id=turn_id,
                emit_event=emit_event,
            )
        except BaseException:
            if operation is not None:
                self._app_service.session_manager._store.interrupt_chat_operation(
                    operation
                )
            raise
        return {
            "session": self._session_presenter.serialize_summary(session),
            "message": self._session_presenter.serialize_message(persisted_message),
            "turn_id": turn_id,
            **(
                {
                    "operation_id": operation.operation_id,
                    "status": "accepted",
                    "found": True,
                }
                if operation
                else {}
            ),
            "events": [],
        }

    async def _persist_and_start(
        self,
        *,
        session,
        aggregate,
        content,
        inbound_content,
        media,
        metadata,
        operation,
        request_id,
        turn_id,
        emit_event,
    ):
        persisted_message = await self._app_service.persist_desktop_user_message(
            session=session,
            role_id=aggregate.role.id,
            content=content,
            media=media,
            metadata=metadata,
            **({"operation": operation} if operation is not None else {}),
        )
        # Attempts may change turn_id (chat.retry), but every reply keeps the
        # exact original user row as its anchor. Do not rewrite that row's IDs.
        metadata = {**metadata, "trigger_user_message_id": str(persisted_message["id"])}
        self._start_chat_turn(
            request_id=request_id,
            turn_id=turn_id,
            session_key=session.key,
            content=inbound_content,
            media=media,
            metadata=metadata,
            omit_user_turn=True,
            emit_event=emit_event,
        )
        return persisted_message

    def _build_metadata(
        self,
        payload: dict[str, Any],
        *,
        request_id: str,
    ) -> dict[str, object]:
        metadata: dict[str, object] = {
            "request_id": request_id,
            "delivery_key": request_id,
        }
        client_message_id = str(payload.get("client_message_id") or "").strip()
        if client_message_id:
            metadata["client_message_id"] = client_message_id
        turn_id = str(payload.get("turn_id") or client_message_id or request_id).strip()
        if turn_id:
            metadata["turn_id"] = turn_id
        reply_to_message_id = str(payload.get("reply_to_message_id") or "").strip()
        if reply_to_message_id:
            metadata["reply_to_message_id"] = reply_to_message_id
        reply_to_sender = str(payload.get("reply_to_sender") or "").strip()
        if reply_to_sender:
            metadata["reply_to_sender"] = reply_to_sender
        return metadata
