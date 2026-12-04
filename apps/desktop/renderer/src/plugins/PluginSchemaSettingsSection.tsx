import { PluginSchemaSettingsSection as SharedPluginSchemaSettingsSection } from "../../../../client/src/plugins/PluginSchemaSettingsSection";
import { usePluginConfigState } from "../../../../client/src/plugins/usePluginConfig";
import { ClientNotice } from "../../../../client/src/feedback/ClientNotice";
import { useDesktopPluginOwners } from "./DesktopPluginManagementContext";

/** Native lazy registry adapter consumes only the target approved by root navigation. */
export function PluginSchemaSettingsSection({ pluginId }: { pluginId: string }) {
  const { config, configTarget } = useDesktopPluginOwners();
  usePluginConfigState(config);
  if (!configTarget) return <ClientNotice tone="warning" message="原插件配置目标不可用，请从插件列表重新打开" />;
  const editor = config.editorFor(configTarget);
  if (editor?.snapshot && editor.snapshot.plugin_id !== pluginId) return <ClientNotice tone="warning" message="插件配置目标已变化，请从插件列表重新打开" />;
  return <SharedPluginSchemaSettingsSection owner={config} target={configTarget} />;
}
