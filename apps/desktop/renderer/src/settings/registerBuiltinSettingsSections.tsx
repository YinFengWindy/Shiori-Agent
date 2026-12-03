import { IdentitySettingsSection } from "../identities/IdentitySettingsSection";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";
import { PluginManagementSection } from "../plugins/PluginManagementSection";
import { AboutSettingsPage } from "./AboutSettingsPage";
import { AdvancedSettingsSection } from "../../../../client/src/settings/AdvancedSettingsSection";
import { AppearanceSettingsSection } from "../../../../client/src/settings/AppearanceSettingsSection";
import { ModelsSettingsSection } from "../../../../client/src/settings/ModelsSettingsSection";
import { MobileAccessSettingsSection } from "./MobileAccessSettingsSection";

/** Wraps the standalone About page so it fits the registry's uniform component shape. */
function AboutSection() {
  return <AboutSettingsPage />;
}

let registered = false;

/**
 * Registers the built-in settings domains as ordinary registry
 * entries instead of a hand-written switch. This both dynamizes the
 * settings page (a plugin's own settings.section slots into the same list)
 * and gives the slot mechanism a real, always-present consumer. Idempotent
 * so importing it more than once (tests, hot module edge cases) is safe.
 */
export function registerBuiltinSettingsSections(): void {
  if (registered) return;
  registered = true;

  pluginUiRegistry.registerSettingsSection({
    kind: "editor", slot: "settings.section", id: "models", label: "模型",
    subsections: [{ id: "catalog", label: "模型注册" }],
    Component: ModelsSettingsSection,
  }, "builtin");

  pluginUiRegistry.registerSettingsSection({
    kind: "editor", slot: "settings.section", id: "appearance", label: "外观",
    subsections: [{ id: "display", label: "显示" }],
    Component: AppearanceSettingsSection,
  }, "builtin");

  pluginUiRegistry.registerSettingsSection({
    kind: "editor", slot: "settings.section", id: "advanced", label: "高级",
    subsections: [{ id: "general", label: "基础" }],
    Component: AdvancedSettingsSection,
  }, "builtin");

  pluginUiRegistry.registerSettingsSection({
    kind: "standalone", slot: "settings.section", id: "mobile-access", label: "手机连接",
    subsections: [{ id: "connection", label: "连接与设备" }],
    Component: MobileAccessSettingsSection,
  }, "builtin");

  pluginUiRegistry.registerSettingsSection({
    kind: "standalone", slot: "settings.section", id: "identities", label: "我的身份",
    subsections: [{ id: "bound", label: "已绑定" }],
    Component: IdentitySettingsSection,
  }, "builtin");

  pluginUiRegistry.registerSettingsSection({
    kind: "standalone", slot: "settings.section", id: "plugins", label: "插件",
    subsections: [{ id: "list", label: "已安装" }],
    Component: PluginManagementSection,
  }, "builtin");

  pluginUiRegistry.registerSettingsSection({
    kind: "standalone", slot: "settings.section", id: "about", label: "关于",
    subsections: [{ id: "updates", label: "应用更新" }],
    Component: AboutSection,
  }, "builtin");
}
