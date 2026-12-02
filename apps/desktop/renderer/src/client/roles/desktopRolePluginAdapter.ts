import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../../../../../client/src/application/ClientApplication";
import { ClientApiError } from "../../../../../client/src/api/clientApi";
import type { LocalRoleUpdateRequest } from "../../../../src/bridge/clientResources.generated";
import type { RolePluginAdapter } from "../../../../../client/src/roles/rolePluginAdapter";
import { registerResponseMedia } from "../../../../../client/src/session/protocolAdapter";
import { pluginRoleSettingsRegistry } from "../../plugins/pluginFeatureRegistry";
import { buildPluginRoleDraftUpdates, notifyPluginRoleSaved, pluginRoleSettingsDirty, readPluginRoleSettings, savePluginRoleSettings, writePluginRoleSettings } from "../../plugins/pluginRoleSettings";
import type { DesktopInvoke } from "../../shared/bridgeInvoke";
import { readClientRole } from "../readClientRole";

/** Windows extensions retain their native storage contract beside the shared host editor. */
export function createDesktopRolePluginAdapter(services: ClientApplicationServices, invoke: DesktopInvoke = request => window.miraDesktop.invoke(request)): RolePluginAdapter {
  return {
    read: role => readPluginRoleSettings(role.runtime_config, role.plugin_state),
    dirty: (draft, role) => pluginRoleSettingsDirty(draft, role.runtime_config, role.plugin_state),
    merge(current, previous, next, submitted, committedPluginId) {
      const before = readPluginRoleSettings(previous.runtime_config, previous.plugin_state);
      const hydrated = readPluginRoleSettings(next.runtime_config, next.plugin_state);
      const merged = { ...current, ...hydrated };
      for (const entry of pluginRoleSettingsRegistry.list()) {
        const id = entry.pluginId, draft = current[id];
        if (!draft || !hydrated[id]) continue;
        // Core persistence acknowledges runtime/atomic contributions only. An RPC
        // contribution is acknowledged after its own successful save, even when
        // normalization leaves the persisted snapshot equal to the old value.
        const acknowledged = submitted !== undefined && (committedPluginId !== undefined
          ? id === committedPluginId : entry.storage !== "plugin" || !entry.save);
        const expected = (acknowledged ? submitted?.[id] : before[id]) ?? {};
        const values = { ...hydrated[id] };
        for (const key of new Set([...Object.keys(draft), ...Object.keys(expected)])) {
          if (Object.hasOwn(draft, key) === Object.hasOwn(expected, key)
            && JSON.stringify(draft[key]) === JSON.stringify(expected[key])) continue;
          if (Object.hasOwn(draft, key)) values[key] = draft[key];
          else delete values[key];
        }
        merged[id] = values;
      }
      return JSON.stringify(merged) === JSON.stringify(current) ? current : merged;
    },
    async commit(update, baseline, submitted) {
      const original = baseline.runtime_config;
      const runtime = writePluginRoleSettings(structuredClone(original), submitted.pluginSettings);
      const runtime_set = Object.fromEntries(Object.entries(runtime).filter(([key, value]) =>
        !Object.hasOwn(original, key) || JSON.stringify(original[key]) !== JSON.stringify(value)));
      const runtime_unset = Object.keys(original).filter(key => !Object.hasOwn(runtime, key));
      const plugin_drafts = buildPluginRoleDraftUpdates(submitted.pluginSettings, baseline.plugin_state);
      if (!Object.keys(runtime_set).length && !runtime_unset.length && !Object.keys(plugin_drafts).length) {
        // Retrying an independent failed plugin save must not resend core fields
        // or attachments that the shared editor has already acknowledged.
        if (Object.keys(update).every(key => key === "role_id")) return baseline;
        return (await services.request("roles.update", update)).role;
      }
      const payload: LocalRoleUpdateRequest = { update, runtime_set, runtime_unset, plugin_drafts };
      const result = await invoke({ method: "roles.updateLocal", payload });
      if (result.error) throw new ClientApiError(result.error.message, result.error.code,
        result.error.details?.request_outcome === "rejected" ? "rejected" : "unknown", result.error.details);
      const role = readClientRole(result.payload.role);
      registerResponseMedia({ role }, services.resources.register);
      return role;
    },
    async afterSave({ baseline, submitted, committed, accept }) {
      let persisted = committed;
      const followupErrors: string[] = [];
      const notify = async (pluginId?: string) => {
        try { await notifyPluginRoleSaved(submitted.pluginSettings, baseline.runtime_config, baseline.plugin_state, pluginId); }
        catch (error) { followupErrors.push(errorMessage(error)); }
      };
      await notify();
      try {
        await savePluginRoleSettings(committed.id, submitted.pluginSettings, baseline.plugin_state ?? {}, async (pluginId, snapshot) => {
          persisted = { ...persisted, plugin_state: { ...persisted.plugin_state, [pluginId]: snapshot } };
          accept(persisted, pluginId);
          await notify(pluginId);
        }, error => followupErrors.push(errorMessage(error)));
      } catch (error) {
        const detail = followupErrors.length ? `；已保存设置的后续处理失败：${followupErrors.join("；")}` : "";
        throw new Error(`角色已保存，插件设置未保存：${errorMessage(error)}${detail}`, { cause: error });
      }
      if (followupErrors.length) throw new Error(`角色及插件设置已保存，后续处理失败：${followupErrors.join("；")}`);
    },
  };
}
