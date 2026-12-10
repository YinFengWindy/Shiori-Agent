import React, { Component, useEffect, useState, type ReactNode } from "react";
import { runtime, storageEpoch } from "../../../android/ota.json";
import { CLIENT_API_VERSION } from "../api/requests.generated";
import { androidRequest, hasAndroidHost } from "./nativeBridge";

/** A committed local shell can be healthy while its computer backend is offline. */
function CommittedBoot({ children }: { children: ReactNode }) {
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    if (!hasAndroidHost()) return;
    let active = true;
    let firstFrame = 0;
    let secondFrame = 0;
    const fail = (reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason : new Error("界面启动确认失败"));
    };
    void androidRequest("info", {}).then(info => {
      const update = info.ota;
      if (!active || !update?.bootToken) return;
      if (update.runtime !== runtime || update.clientApi !== CLIENT_API_VERSION || update.storageEpoch !== storageEpoch) {
        throw new Error("当前安装包不支持这版界面，请更新 Android 安装包");
      }
      const bootToken = update.bootToken;
      // The parent effect runs only after the actual child tree commits. Two frames
      // keep script evaluation and createRoot() from being mistaken for a usable UI.
      firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          if (!active) return;
          void androidRequest("bundleReady", { bootToken, runtime, clientApi: CLIENT_API_VERSION, storageEpoch, drawsBehindBars: true })
            .then(result => { if (!result.accepted) throw new Error("界面启动确认已失效，请重新打开应用"); })
            .catch(fail);
        });
      });
    }).catch(fail);
    return () => {
      active = false;
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, []);
  if (error) throw error;
  return <>{children}</>;
}

/** Report only root-render failures; ordinary API, network and permission errors stay with their owners. */
export class AndroidBootBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() {
    if (!hasAndroidHost()) return;
    void androidRequest("info", {}).then(info => {
      if (info.ota?.bootToken) return androidRequest("bundleFailed", { bootToken: info.ota.bootToken });
    }).catch(() => { /* Native boot timeout also recovers when the failed document cannot report. */ });
  }
  render() {
    if (this.state.failed) return <div role="alert" className="mobile-boot-error">
      <h1>界面启动失败</h1><p>请关闭并重新打开 Shiori，恢复可用版本。</p>
    </div>;
    return <CommittedBoot>{this.props.children}</CommittedBoot>;
  }
}
