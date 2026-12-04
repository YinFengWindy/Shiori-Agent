/** Time limits shared by the Electron bridge command boundary. */
export const bridgeTimeoutPolicy = Object.freeze({
  health: 5_000,
  startup: 60_000,
  defaultRequest: 30_000,
  gracefulStop: 5_000,
  forcedStop: 2_000,
});

/** Returns a deadline, or null for a transaction that must await its committed outcome. */
export function bridgeRequestTimeoutMs(method: string, requestedTimeoutMs?: number): number | null {
  // Providers own public service deadlines and actual work completion. Context
  // disposal or bridge exit still ends the caller's wait through lifecycle cleanup.
  // Settings transactions report their committed outcome, never a guess: a
  // plugin config save waits for the settings lock, that plugin's in-flight
  // calls (bounded by the backend's drain timeout), its setup or restore, or a
  // full generation swap, none of which has a fixed bound.
  // Account cleanup may wait on a plugin's disconnect and purge. Role deletion
  // awaits the same cleanup before deleting the role and its session.
  if (method === "accounts.delete" || method === "roles.delete") return null;
  if (method === "plugin.config.patchLocal" || method === "plugin.config.patch" || method === "plugins.enable" || method === "plugins.trust.confirm" || method === "plugins.packages.uninstall" || method === "plugins.packages.confirm") return null;
  if (method === "plugins.packages.preview" || method === "plugins.packages.cancel" || method === "remote.configure" || method === "remote.devices.revoke" || method === "diagnostics.export"
    || method === "instance.host.update.check" || method === "instance.host.update.install" || method === "instance.host.backend.restart" || method === "instance.host.application.relaunch") return null;
  if (method === "settings.apply" || method === "runtime.apply" || method === "plugin.config.set" || method === "plugins.trust" || method === "chat.context.compact" || method === "plugins.communication.services.call") return null;
  if (requestedTimeoutMs !== undefined) {
    if (!Number.isInteger(requestedTimeoutMs) || requestedTimeoutMs <= 0 || requestedTimeoutMs > 2_147_483_647) {
      throw new Error("请求超时必须是有效的正整数毫秒数");
    }
    return requestedTimeoutMs;
  }
  if (method === "health") return bridgeTimeoutPolicy.health;
  return bridgeTimeoutPolicy.defaultRequest;
}
