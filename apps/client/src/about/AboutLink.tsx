import React, { type ReactNode } from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { useClientHost } from "../platform/ClientHost";

/** Open ordinary About links on the current device, with its actual error feedback. */
export function AboutLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const host = useClientHost();
  return <a href={href} className={className} onClick={event => {
    event.preventDefault();
    void host.openExternal(href).catch(error => host.reportError(errorMessage(error)));
  }}>{children}</a>;
}
