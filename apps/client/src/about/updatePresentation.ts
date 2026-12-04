import type { ClientHostUpdateSnapshot } from "../api/responses.generated";

const statusLabels = {
  unsupported: "此 Windows 版本不支持自动更新", idle: "尚未检查更新", checking: "正在检查更新…",
  current: "已是最新版本", unavailable: "暂无可用更新", downloading: "正在下载更新…",
  downloaded: "更新已就绪", installing: "正在重启安装…", error: "更新失败",
};
const errorLabels = { update_check_failed: "更新检查失败", update_download_failed: "更新下载失败", update_install_failed: "更新安装失败" };

/** Preserve each actual updater phase and its matching explicit recovery action. */
export function updatePresentation(state: ClientHostUpdateSnapshot | null) {
  const install = state?.phase === "downloaded" || state?.phase === "error" && state.error_phase === "installing";
  const actionLabel = install ? state?.phase === "error" ? "重试安装" : "重启并安装"
    : state?.phase === "error" && state.error_phase === "downloading" ? "重新下载"
      : state?.phase === "error" ? "重新检查" : "检查更新";
  return { install, actionLabel,
    busy: !state || ["unsupported", "checking", "downloading", "installing"].includes(state.phase),
    status: state ? state.error_code ? errorLabels[state.error_code] : statusLabels[state.phase] : "Windows 更新状态不可用",
  };
}
