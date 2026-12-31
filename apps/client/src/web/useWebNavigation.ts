import { useEffect, useRef } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientNavigation } from "../navigation/ClientNavigation";
import type { ClientEditorIdentity } from "../navigation/clientLeaveGuard";
import type { AccountTarget } from "../accounts/accountsController";
import type { RoleDetailTabId } from "../roles/RoleDetailTabs";
import { createWebHistory, type WebViewState } from "./webHistory";

/** Bind browser events to the shell's history transaction, without owning a second route. */
export function useWebNavigation(options: {
  lifetime: string;
  view: WebViewState;
  navigation: ClientNavigation;
  retainedEditors(view: WebViewState): readonly ClientEditorIdentity[];
  commit(view: WebViewState): void;
  report(error: unknown): void;
  /** Includes hidden root-owned children and existing settings changes. */
  hasUnsavedChanges?: boolean;
}) {
  const latest = useLatestRef(options);
  const owner = useRef<ReturnType<typeof createWebHistory> | null>(null);
  useEffect(() => {
    const controller = createWebHistory({
      lifetime: options.lifetime, isCurrent: () => latest.current.lifetime === options.lifetime, history: window.history, url: () => location.href,
      navigation: () => latest.current.navigation, view: () => latest.current.view,
      retainedEditors: view => latest.current.retainedEditors(view),
      commit: view => latest.current.commit(view), report: error => latest.current.report(error),
    });
    owner.current = controller;
    const pop = (event: PopStateEvent) => controller.pop(event.state);
    window.addEventListener("popstate", pop);
    return () => { window.removeEventListener("popstate", pop); controller.dispose(); if (owner.current === controller) owner.current = null; };
  }, [options.lifetime, options.navigation.overlays, latest]);
  useEffect(() => {
    if (!options.hasUnsavedChanges) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [options.hasUnsavedChanges]);
  const openView: ReturnType<typeof createWebHistory>["openView"] = async (...args) => {
    try { return await owner.current?.openView(...args) ?? false; }
    catch (error) { latest.current.report(error); return false; }
  };
  return {
    openView,
    openPluginEntry: (entryRef: string) => owner.current?.openPluginEntry(entryRef),
    closePluginEntry: () => owner.current?.closePluginEntry(),
    openAccount: (target: AccountTarget) => owner.current?.openAccount(target),
    closeAccount: () => owner.current?.closeAccount(),
    setRoleTab: (tab: RoleDetailTabId) => owner.current?.setRoleTab(tab),
    openRole: (id: string, isCurrent?: () => boolean, onCancelLeave?: () => void) =>
      openView({ kind: "chat", roleId: id, imageKey: "", draftId: "" }, isCurrent, onCancelLeave),
    backToRoles: () => owner.current?.backToRoles(),
    openTool: (tool: WebViewState["tool"]) => owner.current?.openTool(tool),
    closeTool: () => owner.current?.closeTool(),
    openImage: (key: string) => owner.current?.openImage(key),
    closeImage: () => owner.current?.closeImage(),
    goBack: () => owner.current?.goBack(),
    requestRetained: (commit: () => void) => latest.current.navigation.request({ retainedEditors: latest.current.retainedEditors(latest.current.view), commit }),
  };
}
