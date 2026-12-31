from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any


from .chat_requests import DesktopChatRequestHandler
from .account_requests import DesktopAccountRequestHandler
from .identity_requests import DesktopIdentityRequestHandler
from .model_connection_probe import probe_model_connection
from .notification_requests import DesktopNotificationRequestHandler
from .phone_listening_requests import DesktopPhoneListeningRequestHandler
from .phone_memory_requests import DesktopPhoneMemoryRequestHandler
from .phone_requests import DesktopPhoneRequestHandler
from .plugin_requests import DesktopPluginRequestHandler
from .role_requests import DesktopRoleRequestHandler
from .session_task_requests import DesktopSessionTaskRequestHandler

EventEmitter = Callable[[dict[str, Any]], Awaitable[None] | None]


class DesktopBridgeRequestRouter:
    """Routes bridge RPCs to one domain handler without owning bridge lifecycle."""

    def __init__(
        self,
        *,
        roles: DesktopRoleRequestHandler,
        sessions_and_tasks: DesktopSessionTaskRequestHandler,
        chat: DesktopChatRequestHandler,
        plugins: DesktopPluginRequestHandler,
        notifications: DesktopNotificationRequestHandler | None = None,
        accounts: DesktopAccountRequestHandler | None = None,
        identities: DesktopIdentityRequestHandler | None = None,
        phone: DesktopPhoneRequestHandler | None = None,
        phone_memory: DesktopPhoneMemoryRequestHandler | None = None,
        phone_listening: DesktopPhoneListeningRequestHandler | None = None,
    ) -> None:
        self._roles = roles
        self._sessions_and_tasks = sessions_and_tasks
        self._chat = chat
        self._plugins = plugins
        self._notifications = notifications
        self._accounts = accounts
        self._identities = identities
        self._phone = phone
        self._phone_memory = phone_memory
        self._phone_listening = phone_listening

    async def dispatch(
        self,
        method: str,
        payload: dict[str, Any],
        *,
        request_id: str,
        emit_event: EventEmitter,
    ) -> dict[str, Any] | None:
        if method == "health":
            return {"ok": True}
        if method == "models.test":
            # Stateless: probes the unsaved draft without touching runtime state.
            return await probe_model_connection(payload)
        if self._notifications is not None and method.startswith("notifications."):
            return await self._notifications.handle(method, payload)
        plugin_result = await self._plugins.handle(method, payload)
        if plugin_result is not None:
            return plugin_result
        if self._accounts is not None:
            account_result = await self._accounts.handle(method, payload)
            if account_result is not None:
                return account_result
        if self._identities is not None:
            identity_result = await self._identities.handle(method, payload)
            if identity_result is not None:
                return identity_result
        if self._phone is not None:
            phone_result = await self._phone.handle(method, payload)
            if phone_result is not None:
                return phone_result
        if self._phone_memory is not None:
            phone_memory_result = await self._phone_memory.handle(method, payload)
            if phone_memory_result is not None:
                return phone_memory_result
        if self._phone_listening is not None:
            listening_result = await self._phone_listening.handle(method, payload)
            if listening_result is not None:
                return listening_result
        result = await self._roles.handle(method, payload)
        if result is not None:
            return result
        for handler in (self._sessions_and_tasks, self._chat):
            result = await handler.handle(
                method,
                payload,
                request_id=request_id,
                emit_event=emit_event,
            )
            if result is not None:
                return result
        return None
