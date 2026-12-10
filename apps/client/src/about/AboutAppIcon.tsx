import React from "react";

const appIconUrl = new URL("../../../../assets/shiori-app-icon.png", import.meta.url).href;

/** Shared launcher artwork for the mobile and Windows About pages. */
export function AboutAppIcon({ size }: { size: number }) {
  return <img src={appIconUrl} alt="" width={size} height={size} className="shrink-0 object-contain" />;
}
