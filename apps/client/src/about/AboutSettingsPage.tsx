import React, { type ReactNode } from "react";
import { AboutContacts } from "./AboutContacts";

/** Both clients place their available updates above the shared contacts. */
export function AboutSettingsPage({ children }: { children: ReactNode }) {
  return <div className="grid gap-7" data-testid="about-settings">
    {children}
    <AboutContacts />
  </div>;
}
