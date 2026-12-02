import { useCallback, useEffect } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../../../../client/src/application/ClientApplication";
import type { RoleEditorController } from "../../../../client/src/roles/useRoleEditor";
import { pluginRoleSettingsRegistry } from "../plugins/pluginFeatureRegistry";
import { usePluginEnabledState } from "../plugins/usePluginEnabledState";

/** Plugin lifecycle refreshes the sole role store; the shared editor merges its dirty fields. */
export function useRolePluginRefresh({ editor, services, reportError }: {
  editor: RoleEditorController; services: ClientApplicationServices; reportError(message: string): void;
}) {
  const latest = useLatestRef({ editor, services, reportError });
  const enabled = usePluginEnabledState();
  const lifecycleKey = pluginRoleSettingsRegistry.list().filter(entry => entry.storage === "plugin")
    .map(entry => `${entry.pluginId}:${enabled(entry.pluginId)}`).join("|");
  const refresh = useCallback(() => refreshRolePlugins(latest), [latest]);
  useEffect(() => { void refresh(); }, [editor.roleId, lifecycleKey, refresh]);
  return refresh;
}

async function refreshRolePlugins(latest: { current: {
  editor: RoleEditorController; services: ClientApplicationServices; reportError(message: string): void;
} }) {
  if (!latest.current.editor.roleId) return;
  try { await latest.current.services.sessions.refreshRoles(); }
  catch (error) { latest.current.reportError(errorMessage(error, { includeDetail: true })); }
}
