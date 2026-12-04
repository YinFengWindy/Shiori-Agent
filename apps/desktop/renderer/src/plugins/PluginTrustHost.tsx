import { useEffect, useSyncExternalStore } from "react";
import { errorFeedback } from "@yinfengwindy/shiori-sdk/host-internal";
import { PluginTrustDialog } from "../../../../client/src/plugins/PluginTrustDialog";
import type { PluginTrustController } from "../../../../client/src/plugins/pluginTrustController";
import { usePluginTrustState } from "../../../../client/src/plugins/usePluginCatalog";
import { MascotOnStage, useMascotCameoAllowed } from "../shared/mascot/MascotOnStage";
import { confirmPersonaLines } from "../shared/mascot/mascotLines";
import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import { ConfirmDialogPersona } from "../shared/ui/ConfirmDialog";
import { refreshPluginEnabledState } from "./pluginEnabledStateStore";
import { pluginTrustQueue } from "./pluginTrustQueue";

/** Startup and manual requests share the original native queue and one common confirmation. */
export function PluginTrustHost({ ready, owner }: { ready: boolean; owner: PluginTrustController }) {
  const state = useSyncExternalStore(pluginTrustQueue.subscribe, pluginTrustQueue.getSnapshot);
  const trust = usePluginTrustState(owner);
  const line = useMascotCameoAllowed() ? confirmPersonaLines.trustPlugin : undefined;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void window.miraDesktop.applicationSessionId().then(async (session) => {
      if (cancelled) return;
      pluginTrustQueue.initialize(session, window.localStorage);
      await refreshPluginEnabledState();
    }).catch((error: unknown) => {
      if (!cancelled) mascotFeedback.error(errorFeedback(error, "插件信任检查失败").message);
    });
    return () => { cancelled = true; };
  }, [ready]);
  useEffect(() => {
    const request = state.request;
    if (!ready || !request) { owner.dismiss(); return; }
    const { candidateRef, trustRef } = request.plugin;
    if (candidateRef && trustRef) owner.open({ candidateRef, trustRef }, request.enable, request.operationId);
  }, [ready, state.request, owner]);

  const close = () => { owner.dismiss(); pluginTrustQueue.dismiss(); };
  const nativeLocation = state.request?.plugin.trustDirectory || state.request?.plugin.directory;
  return <MascotOnStage active={Boolean(line && trust.selection)}>
    <PluginTrustDialog owner={owner} busy={state.busy} confirmDisabled={state.stale} error={state.error}
      leading={<>{line ? <ConfirmDialogPersona line={line} /> : null}<div className="break-all text-body text-ink-secondary">{nativeLocation}</div></>}
      recoveryLabel={trust.operation?.result && state.error ? "刷新插件状态" : undefined}
      onClose={close} onConfirm={() => { void confirmPluginTrust(owner); }} onRecover={() => { void confirmPluginTrust(owner, true); }} />
  </MascotOnStage>;
}

/** A saved formal receipt permits native readback; another actor's grant cannot settle unknown. */
async function confirmPluginTrust(owner: PluginTrustController, recovery = false) {
  const request = recovery ? pluginTrustQueue.beginRecovery() : pluginTrustQueue.begin();
  if (!request) return;
  const selection = owner.getSnapshot().selection;
  if (!selection || selection.target.candidateRef !== request.plugin.candidateRef || selection.target.trustRef !== request.plugin.trustRef) {
    pluginTrustQueue.fail("插件内容或状态已变化，请取消后重新确认。");
    return;
  }
  const result = owner.getSnapshot().operation?.result ?? await (recovery ? owner.recover() : owner.confirm());
  if (!result?.trusted) {
    pluginTrustQueue.fail(owner.getSnapshot().error || "原信任操作结果尚未确认。");
    return;
  }
  try {
    const plugins = await refreshPluginEnabledState();
    const current = plugins.find((plugin) => plugin.candidateId === request.plugin.candidateId);
    if (!current || current.contentFingerprint !== request.plugin.trustFingerprint || !current.trusted || current.canTrust) {
      pluginTrustQueue.fail("信任已保存，插件内容或状态已变化。请刷新插件状态。");
      return;
    }
    owner.dismiss();
    pluginTrustQueue.complete();
    if (["FAILED", "RESTART_REQUIRED", "BLOCKED", "CONFLICT"].includes(current.state)) {
      mascotFeedback.error(current.error || "信任已保存，插件未能启动。请查看插件状态。");
    } else if ((request.enable || request.plugin.enabled) && current.state !== "ACTIVE") {
      mascotFeedback.error("信任已保存，插件尚未启动。请查看插件状态。");
    }
  } catch (error) {
    pluginTrustQueue.fail(errorFeedback(error, "无法确认插件当前状态，请刷新插件状态。").message);
  }
}
