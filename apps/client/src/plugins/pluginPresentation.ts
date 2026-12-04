import type { ClientPluginCatalogEntry } from "../api/responses.generated";

/** Safe grouped catalog rows preserve separate candidates sharing a plugin ID. */
export type PluginGroup = { category: string; title: string; collapsible: boolean; plugins: ClientPluginCatalogEntry[] };

/** Word-case a manifest's fallback ID for existing account and plugin labels. */
export function prettifyPluginId(id: string) {
  return id.split(/[_-]+/).filter(Boolean).map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}

/** Prefer the actual declared display name over a prettified ID. */
export function pluginDisplayName(plugin: Pick<ClientPluginCatalogEntry, "plugin_id" | "name">) {
  const name = plugin.name.trim();
  return name && name !== plugin.plugin_id ? name : prettifyPluginId(plugin.plugin_id);
}

/** Preserve manifest grouping and the initially collapsed system group. */
export function groupPlugins(plugins: readonly ClientPluginCatalogEntry[]): PluginGroup[] {
  return [
    { category: "feature", title: "功能", collapsible: false },
    { category: "channel", title: "渠道", collapsible: false },
    { category: "system", title: "系统组件", collapsible: true },
  ].map(group => ({ ...group, plugins: plugins.filter(plugin =>
    (plugin.category === "channel" || plugin.category === "system" ? plugin.category : "feature") === group.category) }))
    .filter(group => group.plugins.length);
}

/** Only actual queued, trust or activation facts produce transitional labels. */
export function pluginStateLabel(plugin: ClientPluginCatalogEntry) {
  if (plugin.pending?.status === "pending") return `待重启 · ${{ install: "安装", update: "更新", uninstall: "卸载" }[plugin.pending.action]}`;
  if (plugin.trust_pending_restart) return "待重启";
  if (plugin.state === "UNTRUSTED") return "未信任";
  if (plugin.state === "RESTART_REQUIRED") return "需要重启";
  if (plugin.activation_pending) return "激活中…";
  return null;
}

/** User-facing problems depend only on the formal safe catalog projection. */
export function pluginProblem(plugin: ClientPluginCatalogEntry) {
  if (plugin.pending?.status === "failed") return "安装或更新没有完成，已保留原来的版本";
  if (plugin.renderer_failed) return "界面加载失败";
  if (plugin.account_error_count) return "有账号未能加载";
  if (plugin.state === "CONFLICT") return "与另一个同 ID 的插件冲突，两者都已停用";
  if (plugin.state === "FAILED") return "启动失败";
  if (plugin.state !== "BLOCKED" || plugin.diagnostic?.code === "not_started") return null;
  const code = plugin.diagnostic?.code;
  const reason = code === "missing_dependency" ? "缺少它依赖的插件" : code === "duplicate_channel" ? "渠道名与其他插件重复"
    : code === "invalid_manifest" || code === "outside_root" ? "插件包无效" : code === "unsupported_api" ? "旧版插件，请向作者获取新版本"
      : code === "external_not_installed" ? "外部插件，需打包为 ZIP 安装" : "插件包没有通过检查";
  return `无法加载：${reason}`;
}

/** A failed package has not become pending merely because it has a journal record. */
export function pluginsAwaitingRestart(plugins: readonly ClientPluginCatalogEntry[]) {
  return plugins.filter(plugin => plugin.pending?.status === "pending" || plugin.trust_pending_restart || plugin.state === "RESTART_REQUIRED");
}
