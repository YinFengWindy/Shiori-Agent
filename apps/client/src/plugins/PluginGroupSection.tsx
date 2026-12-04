import React, { useId, useState, type ReactNode } from "react";
import { cardClass, cx } from "@yinfengwindy/shiori-sdk";
import { SettingsDisclosure, SettingsDisclosureToggle } from "../settings/SettingsDisclosure";
import type { PluginGroup } from "./pluginPresentation";

/** A folded system group still reports actual failures in its header. */
export function PluginGroupSection({ group, problemCount, children }: { group: PluginGroup; problemCount: number; children: ReactNode }) {
  const [open, setOpen] = useState(!group.collapsible), id = useId();
  const count = <span className="text-caption tabular-nums text-ink-muted">{group.plugins.length}</span>;
  const problems = problemCount ? <span className="text-caption text-danger-text">{problemCount} 项异常</span> : null;
  const body = <div className={cx(cardClass, "grid px-4 sm:px-5")}>{children}</div>;
  return <section className="grid gap-2.5" aria-label={group.title} data-plugin-group={group.category}>
    {group.collapsible ? <>
      <SettingsDisclosureToggle open={open} controls={id} onToggle={() => setOpen(current => !current)}>{group.title}{count}{problems}</SettingsDisclosureToggle>
      <SettingsDisclosure open={open} id={id}>{body}</SettingsDisclosure>
    </> : <><div className="flex items-center gap-2 px-1"><h3 className="m-0 text-body-sm font-semibold text-ink-secondary">{group.title}</h3>{count}{problems}</div>{body}</>}
  </section>;
}
