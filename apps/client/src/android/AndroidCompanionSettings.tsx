import React, { useCallback, useEffect, useRef, useState } from "react";
import { BatteryCharging, Bell, Heart } from "@phosphor-icons/react";
import { errorFeedbackText } from "@yinfengwindy/shiori-sdk/host-internal";
import { MobileRow, MobileSwitch } from "../mobile/MobileUI";
import { useScopedRead } from "../shared/useScopedRead";
import { useWindowActivity } from "../shared/useWindowActivity";
import { androidRequest, type AndroidCompanionStatus, type CompanionSettingsSection } from "./nativeBridge";

const statusText = {
  off: "已关闭",
  connecting: "正在连接电脑…",
  connected: "已连接到电脑",
  reconnecting: "正在重新连接电脑…",
  permission: "未获通知权限",
  unauthorized: "设备授权已失效，请重新配对",
  unavailable: "陪伴服务暂不可用",
} satisfies Record<AndroidCompanionStatus["state"], string>;

/** Probe the installed APK independently of the computer connection, even when offline. */
export function AndroidCompanionSettings() {
  const { value: info } = useScopedRead({ scope: "android", key: "info", read: () => androidRequest("info", {}) });
  return info?.capabilities?.companion === true ? <CompanionControls /> : null;
}

function CompanionControls() {
  const { visible, focused } = useWindowActivity();
  const [status, setStatus] = useState<AndroidCompanionStatus | null>(null);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ changing: boolean } | null>(null);

  const sync = useCallback(async (enabled?: boolean) => {
    // A switch action supersedes an old read. Nothing supersedes a permission prompt.
    const request = { changing: enabled !== undefined };
    if (pending.current && (!request.changing || pending.current.changing)) return;
    pending.current = request;
    if (request.changing) { setChanging(true); setError(""); }
    try {
      const next = enabled === undefined
        ? await androidRequest("companionStatus", {})
        : await androidRequest("setCompanion", { enabled });
      if (pending.current !== request) return;
      if (typeof next?.enabled !== "boolean" || !Object.hasOwn(statusText, next.state)) {
        throw new Error("无法识别陪伴状态");
      }
      setStatus(next);
      setError("");
    } catch (reason) {
      if (pending.current === request) setError(errorFeedbackText(reason));
    } finally {
      if (pending.current === request) pending.current = null;
      if (request.changing) setChanging(false);
    }
  }, []);

  useEffect(() => {
    if (!visible || !focused) return;
    const refresh = () => { void sync(); };
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    return () => {
      window.clearInterval(timer);
      // An answer from before the trip to system settings is no longer authoritative.
      if (!pending.current?.changing) pending.current = null;
    };
  }, [visible, focused, sync]);

  async function open(section: CompanionSettingsSection) {
    setError("");
    try { await androidRequest("openCompanionSettings", { section }); }
    catch (reason) { setError(errorFeedbackText(reason)); }
  }

  const detail = changing ? (status?.enabled ? "正在关闭…" : "正在开启…")
    : status ? statusText[status.state] : "正在读取状态…";
  return <div className="mobile-settings-rows">
    <div className="mobile-row">
      <span className="mobile-row-icon"><Heart weight="duotone" aria-hidden="true" /></span>
      <span className="mobile-row-text">吟风陪伴
        <small role={error ? "alert" : "status"}>{error || detail}</small>
      </span>
      <MobileSwitch label="吟风陪伴" checked={status?.enabled ?? false} disabled={!status || changing}
        onChange={enabled => { void sync(enabled); }} />
    </div>
    {status?.state === "permission" && <MobileRow icon={<Bell />} label="通知设置" detail="允许通知后，再开启陪伴"
      disabled={changing} onClick={() => { void open("notifications"); }} />}
    {status?.enabled && <MobileRow icon={<BatteryCharging />} label="后台运行与省电" detail="小米：后台省电 → 无限制"
      disabled={changing} onClick={() => { void open("battery"); }} />}
  </div>;
}
