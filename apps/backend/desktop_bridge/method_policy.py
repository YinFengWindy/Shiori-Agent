"""One declarative policy record per bridge method.

Both request scheduling (`request_dispatcher`) and endpoint routing
(`desktop_bridge.runtime.service`) read this table, so adding a method
means declaring its concurrency lane, reload admission and cancellation
ownership in exactly one place. Unregistered methods keep the historical
conservative defaults: serial mutation lane, subject to reload admission,
served by the current generation.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from enum import Enum
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    # Only for type annotations: keeps the plugin kernel package out of this
    # module's import chain.
    from desktop_bridge.plugin_rpc.rpc import PluginRpcRegistry


from shiori_sdk.rpc import Concurrency
from agent.plugin_host.rpc_names import plugin_method_owner


class Handler(Enum):
    """Which endpoint branch of ReloadableDesktopService serves the request."""

    GENERATION = "generation"
    SETTINGS = "settings"
    ROLE_TASKS = "role_tasks"
    PLUGIN_CONFIG = "plugin_config"
    PLUGIN_MANAGEMENT = "plugin_management"
    DESKTOP_PRESENCE = "desktop_presence"
    PROCESS_CONTROL = "process_control"


class OwnerRouting(Enum):
    """How the endpoint picks the runtime generation that serves the request."""

    CURRENT = "current"
    BUSY_CHAT_SESSION = "busy_chat_session"


@dataclass(frozen=True)
class MethodPolicy:
    concurrency: Concurrency = Concurrency.MUTATION
    admission_exempt: bool = False
    owner_routing: OwnerRouting = OwnerRouting.CURRENT
    handler: Handler = Handler.GENERATION


_DEFAULT_POLICY = MethodPolicy()

METHOD_POLICIES: dict[str, MethodPolicy] = {
    **{
        method: MethodPolicy(
            concurrency=Concurrency.READ_ONLY,
            admission_exempt=True,
            handler=Handler.PROCESS_CONTROL,
        )
        for method in (
            "instance.info",
            "instance.host.status",
            "instance.host.operation",
            "instance.host.prepare",
            "diagnostics.operation",
            "diagnostics.release",
        )
    },
    **{
        method: MethodPolicy(
            concurrency=Concurrency.PLUGIN_TRANSPORT,
            admission_exempt=True,
            handler=Handler.PROCESS_CONTROL,
        )
        for method in (
            "instance.host.update.check",
            "instance.host.backend.restart",
            "instance.host.application.relaunch",
            "instance.host.update.install",
            "diagnostics.export",
            "resources.borrowLocal",
            "resources.releaseLocal",
        )
    },
    **{
        method: MethodPolicy(
            concurrency=Concurrency.READ_ONLY,
            admission_exempt=True,
            handler=Handler.PLUGIN_CONFIG,
        )
        for method in ("plugin.config.read", "plugin.config.operation")
    },
    **{
        method: MethodPolicy(
            concurrency=Concurrency.SETTINGS_APPLY,
            admission_exempt=True,
            handler=Handler.PLUGIN_CONFIG,
        )
        for method in ("plugin.config.patch", "plugin.config.patchLocal")
    },
    **{
        method: MethodPolicy(
            concurrency=Concurrency.READ_ONLY,
            admission_exempt=True,
            handler=Handler.SETTINGS,
        )
        for method in ("settings.read", "settings.operation", "models.removalPlan")
    },
    "settings.apply": MethodPolicy(
        concurrency=Concurrency.SETTINGS_APPLY,
        admission_exempt=True,
        handler=Handler.SETTINGS,
    ),
    "chat.operation": MethodPolicy(
        concurrency=Concurrency.READ_ONLY, admission_exempt=True
    ),
    "session.sync": MethodPolicy(
        concurrency=Concurrency.READ_ONLY, admission_exempt=True
    ),
    **{
        # Revocation must stay available while an ordinary mutation is waiting.
        method: MethodPolicy(concurrency=Concurrency.PLUGIN_TRANSPORT)
        for method in (
            "remote.status",
            "remote.configure",
            "remote.pairing.create",
            "remote.devices.revoke",
            "remote.check",
            "remote.operation",
        )
    },
    **{
        method: MethodPolicy(
            concurrency=Concurrency.MUTATION,
            admission_exempt=True,
            handler=Handler.PLUGIN_MANAGEMENT,
        )
        for method in (
            "plugins.install.preview",
            "plugins.install.confirm",
            "plugins.install.cancel",
            "plugins.uninstall",
        )
    },
    "health": MethodPolicy(concurrency=Concurrency.READ_ONLY, admission_exempt=True),
    "runtime.status": MethodPolicy(
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.SETTINGS,
    ),
    "runtime.apply": MethodPolicy(
        concurrency=Concurrency.SETTINGS_APPLY,
        admission_exempt=True,
        handler=Handler.SETTINGS,
    ),
    "plugin.config.get": MethodPolicy(
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.PLUGIN_CONFIG,
    ),
    "plugin.config.set": MethodPolicy(
        # 写入复用设置事务自己的串行锁，语义与 runtime.apply 一致
        concurrency=Concurrency.SETTINGS_APPLY,
        admission_exempt=True,
        handler=Handler.PLUGIN_CONFIG,
    ),
    "plugins.list": MethodPolicy(
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.PLUGIN_MANAGEMENT,
    ),
    **{
        method: MethodPolicy(
            concurrency=Concurrency.READ_ONLY,
            admission_exempt=True,
            handler=Handler.PLUGIN_MANAGEMENT,
        )
        for method in (
            "plugins.catalog",
            "plugins.operation",
            "plugins.packages.describe",
        )
    },
    **{
        method: MethodPolicy(
            concurrency=Concurrency.SETTINGS_APPLY,
            admission_exempt=True,
            handler=Handler.PLUGIN_MANAGEMENT,
        )
        for method in (
            "plugins.enable",
            "plugins.trust.confirm",
            "plugins.packages.preview",
            "plugins.packages.confirm",
            "plugins.packages.cancel",
            "plugins.packages.uninstall",
        )
    },
    "plugins.setEnabled": MethodPolicy(
        # 同样复用设置事务自己的串行锁：启停一律走一次完整的生成代切换
        concurrency=Concurrency.SETTINGS_APPLY,
        admission_exempt=True,
        handler=Handler.PLUGIN_MANAGEMENT,
    ),
    "channels.list": MethodPolicy(
        # Static declarations plus the published generation's channel state.
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.PLUGIN_MANAGEMENT,
    ),
    "memory.provider": MethodPolicy(
        # Who currently provides MEMORY_ENGINE; readable during a reload.
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.PLUGIN_MANAGEMENT,
    ),
    "plugins.trust": MethodPolicy(
        concurrency=Concurrency.MUTATION,
        admission_exempt=True,
        handler=Handler.PLUGIN_MANAGEMENT,
    ),
    "plugins.activation.report": MethodPolicy(
        # Failure reports wait for the kernel transition lock, then recheck
        # their activation token. Leave the global write lane and read slots
        # free so cancellation can finish work that a reload is draining.
        concurrency=Concurrency.PLUGIN_TRANSPORT,
        admission_exempt=True,
        handler=Handler.PLUGIN_MANAGEMENT,
    ),
    "desktop.presence.report": MethodPolicy(
        # A single in-memory overwrite that shares no state with the serial
        # write lane; it must not queue behind long mutations or a reload.
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.DESKTOP_PRESENCE,
    ),
    # A network probe of an unsaved draft: it must not hold the serial
    # mutation lane (or a read slot) for up to its 20s deadline.
    "models.test": MethodPolicy(
        concurrency=Concurrency.INTEGRATION,
        admission_exempt=True,
        handler=Handler.SETTINGS,
    ),
    "roles.tasks.list": MethodPolicy(
        concurrency=Concurrency.READ_ONLY,
        admission_exempt=True,
        handler=Handler.ROLE_TASKS,
    ),
    "roles.tasks.cancel": MethodPolicy(
        admission_exempt=True, handler=Handler.ROLE_TASKS
    ),
    "roles.list": MethodPolicy(
        concurrency=Concurrency.READ_ONLY, admission_exempt=True
    ),
    "roles.modelOptions": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "accounts.list": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "accounts.get": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "accounts.rules.set": MethodPolicy(),
    "accounts.delete": MethodPolicy(),
    "identities.list": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "identities.pairing.create": MethodPolicy(),
    "identities.unbind": MethodPolicy(),
    "phone.conversations.list": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.conversation.messages": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.conversation.note": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.conversation.note.save": MethodPolicy(),
    "phone.conversation.activity": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.conversation.members": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.member.profile": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.member.profile.save": MethodPolicy(),
    "phone.member.profile.delete": MethodPolicy(),
    "phone.listening.messages": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.listening.state": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.listening.set": MethodPolicy(),
    "phone.listening.cap.set": MethodPolicy(),
    "phone.listening.defaults": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "phone.listening.defaults.save": MethodPolicy(),
    "session.messagesPage": MethodPolicy(
        concurrency=Concurrency.READ_ONLY, admission_exempt=True
    ),
    "session.messagesAround": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "session.search": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "session.imageHistory": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "chat.cancel": MethodPolicy(
        admission_exempt=True,
        owner_routing=OwnerRouting.BUSY_CHAT_SESSION,
    ),
    # Context transactions own their role gate and reject concurrent work;
    # they must not queue behind the global mutation lane.
    "chat.context.status": MethodPolicy(concurrency=Concurrency.READ_ONLY),
    "chat.context.compact": MethodPolicy(concurrency=Concurrency.READ_ONLY),
}


def method_policy(method: str) -> MethodPolicy:
    """Returns the declared policy, or the conservative default for new methods."""
    if method.startswith("plugins.communication."):
        return MethodPolicy(
            concurrency=Concurrency.PLUGIN_TRANSPORT,
            admission_exempt=method.endswith((".close", ".reply", ".disconnect")),
        )
    return METHOD_POLICIES.get(method, _DEFAULT_POLICY)


def resolve_plugin_method_policy(
    method: str,
    registry_provider: "Callable[[], PluginRpcRegistry[MethodPolicy] | None]",
) -> MethodPolicy:
    """Resolves dispatcher policy for one request, consulting a plugin RPC registry.

    Shared by ``DesktopBridgeService`` (single generation) and
    ``ReloadableDesktopService`` (leases the active generation's registry)
    using the same reserved host namespaces as manifest admission and routing.

    ``registry_provider`` is only called for ``<pluginId>.<method>``: most
    requests never touch a plugin registry at all, and ``ReloadableDesktopService``
    only has one to offer once it has resolved the active generation's kernel,
    which callers should not have to do for every request regardless of method.
    """
    if plugin_method_owner(method) is not None:
        registry = registry_provider()
        if registry is not None:
            policy = registry.policy_for(method)
            if policy is not None:
                return policy
        return MethodPolicy()
    return method_policy(method)
