import React, { createContext, useContext, type ReactNode } from "react";
import type { SettingsPageController } from "./useSettingsPageController";
const SettingsContext = createContext<SettingsPageController | null>(null);
/** Inject the root controller; pages never create another settings queue. */
export function SettingsControllerProvider({ controller, children }: { controller: SettingsPageController; children: ReactNode }) {
  return <SettingsContext.Provider value={controller}>{children}</SettingsContext.Provider>;
}
/** Read the same safe settings state used by the active editor and first-run flow. */
export function useSettingsController() {
  const controller = useContext(SettingsContext);
  if (!controller) throw new Error("SettingsControllerProvider is required");
  return controller;
}
