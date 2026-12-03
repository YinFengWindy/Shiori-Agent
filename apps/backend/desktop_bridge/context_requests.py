"""Desktop context control never persists or submits the composer's draft."""

from agent.looping.core import AgentLoop
from agent.looping.core.context_window import context_unavailable
from shiori_sdk.messages import InboundMessage
from core.roles import RoleAggregateService
from core.roles.model_errors import ModelConfigurationError
from .app_service import DesktopAppService
from .chat_service import DesktopChatService
from .context_projection import public_context_state


class DesktopContextRequests:
    """Resolve desktop ownership once for both the ring and /compact."""

    def __init__(
        self,
        roles: RoleAggregateService,
        app: DesktopAppService,
        chat: DesktopChatService,
        loop: AgentLoop,
    ) -> None:
        self.roles, self.app, self.chat, self.loop = roles, app, chat, loop

    async def invoke(self, role_id: str, *, compact: bool = False) -> dict:
        """Use the role's user context and actual model without creating a turn."""
        aggregate = await self.roles.open_role_async(role_id)
        key = aggregate.session.key
        if self.chat.is_busy(key):
            return self._public_state(
                context_unavailable(key, "正在回复，请稍后重试", busy=True), role_id
            )
        metadata = self.app.build_desktop_user_message_metadata(
            {}, role_id=role_id, chat_id=key
        )
        state = await self.loop.inspect_context_window(
            InboundMessage(
                channel="desktop",
                sender="user",
                chat_id=key,
                content="",
                metadata=metadata,
            ),
            key,
            compact=compact,
        )
        return self._public_state(state, role_id)

    def _public_state(self, state: dict, role_id: str) -> dict:
        # Busy work skips budget rendering, but its actual current model identity
        # is still knowable. Preserve last-known usage only for this same binding.
        registry = self.loop._role_runtime_registry
        if (
            state.get("busy")
            and "model_selection" not in state
            and registry is not None
        ):
            resolver = registry.model_resolver
            if resolver is not None:
                try:
                    selection = resolver.public_selection(role_id)
                except ModelConfigurationError:
                    pass  # Invalid configuration has no usable model identity.
                else:
                    state = {
                        **state,
                        "model_selection": selection,
                        "model": selection["model"],
                        "context_key": "user",
                    }
        return public_context_state(state)
