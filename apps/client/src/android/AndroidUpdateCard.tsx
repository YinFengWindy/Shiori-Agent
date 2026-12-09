import React, { useEffect, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";
import { SettingsGroup } from "@yinfengwindy/shiori-sdk";
import { ClientNotice } from "../feedback/ClientNotice";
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
  const busy = checking || snapshot?.phase === "checking" || snapshot?.phase === "downloading";
  const status = loading ? "正在读取版本…"
    : error && !snapshot ? "无法读取界面更新状态"
    : !snapshot?.enabled ? "当前安装包未启用界面更新"
    : snapshot.staged ? "更新已下载，下次启动时使用"
    : snapshot.phase === "checking" ? "正在检查更新…"
    : snapshot.phase === "downloading" ? "正在下载更新…"
    : snapshot.phase === "rolled-back" ? "已恢复可用版本"
    : snapshot.phase === "error" ? "界面更新失败"
    : "当前界面已就绪";
  return <SettingsGroup title="Android 客户端"><div className="mobile-update-card">
    <strong>Shiori {version ? `v${version}` : ""}</strong>
    {snapshot ? <div className="mobile-update-version">
      <span>{snapshot.current.embedded ? "内置界面" : "当前界面"} · {snapshot.current.sourceRevision.slice(0, 8)}</span>
      <small>{snapshot.channel === "preview" ? "预览渠道" : "稳定渠道"}</small>
    </div> : null}
    {snapshot?.staged ? <div className="mobile-update-version"><span>下次启动 · {snapshot.staged.sourceRevision.slice(0, 8)}</span></div> : null}
    <p role="status">{status}</p>
    <ClientNotice tone="error" message={error || snapshot?.error || ""} />
    <MobileButton variant="paper" disabled={loading || !snapshot?.enabled || Boolean(busy)} onClick={() => {
      setChecking(true); setError("");
      void androidRequest("otaCheck", {}).then(setSnapshot)
        .catch(reason => setError(reason instanceof Error ? reason.message : "检查更新失败"))
        .finally(() => setChecking(false));
    }}><ArrowClockwise size={16} />{busy ? "正在检查与下载…" : "检查界面更新"}</MobileButton>
  </div></SettingsGroup>;
}
