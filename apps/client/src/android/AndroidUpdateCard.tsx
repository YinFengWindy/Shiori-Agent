import React, { useEffect, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";
import { AboutAppIcon } from "../about/AboutAppIcon";
import { MobileButton } from "../mobile/MobileUI";
import { androidRequest } from "./nativeBridge";
import type { AndroidUpdateSnapshot } from "./otaTypes";

/** Check and stage an Android UI update without reloading the user's open work. */
export function AndroidUpdateCard() {
  const [snapshot, setSnapshot] = useState<AndroidUpdateSnapshot | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const info = await androidRequest("info", {});
        if (!active) return;
        if (info.protocol !== 1 || info.platform !== "android") throw new Error("无法识别 Android 客户端版本");
        setVersion(info.version);
        setSnapshot(info.ota ?? null);
        setError("");
        if (info.ota?.phase === "checking" || info.ota?.phase === "downloading") timer = setTimeout(() => { void read(); }, 2000);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "无法读取更新状态");
      } finally { if (active) setLoading(false); }
    };
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const progress = checking ? "正在检查与下载…"
    : error ? ""
    : snapshot?.phase === "checking" ? "正在检查更新…"
    : snapshot?.phase === "downloading" ? "正在下载更新…" : "";
  const failure = progress ? "" : error || snapshot?.error || (snapshot?.phase === "error" ? "界面更新失败，请重试。" : "");
  const status = progress || (snapshot?.staged ? "更新已下载，下次启动时使用"
    : snapshot?.phase === "rolled-back" ? "已恢复可用版本"
    : !loading && !snapshot?.enabled && !error ? "当前安装包未启用界面更新"
    : checked && !failure ? "检查完成" : "");

  async function checkUpdate() {
    setChecking(true);
    setChecked(false);
    setError("");
    try {
      setSnapshot(await androidRequest("otaCheck", {}));
      setChecked(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "检查更新失败，请重试。");
    } finally {
      setChecking(false);
    }
  }

  return <section className="mobile-update-card" aria-label="Android 客户端">
    <AboutAppIcon size={80} />
    <strong className="mobile-update-version">{version ? `Shiori v${version}` : "Shiori"}</strong>
    <MobileButton variant="paper" loading={Boolean(progress)} disabled={loading || !snapshot?.enabled}
      icon={<ArrowClockwise size={16} aria-hidden="true" />} onClick={() => { void checkUpdate(); }}>
      检查界面更新
    </MobileButton>
    <p className="mobile-update-feedback" role="status">{status}</p>
    {failure && <p className="mobile-update-feedback text-danger-text" role="alert">{failure}</p>}
  </section>;
}
