import React, { type ReactNode } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientNavigationProvider, useClientNavigation } from "../../../../../client/src/navigation/ClientNavigation";

/** Real shell interaction owner for isolated desktop component tests. */
export function TestClientNavigation({ children }: { children: ReactNode }) {
  const navigation = useClientNavigation({ lifetime: "desktop-test", editorSources: [] });
  return <ClientNavigationProvider navigation={navigation}>{children}</ClientNavigationProvider>;
}

/** Preserve the provider across child rerenders and route unmounts. */
export async function mountWithClientNavigation(element: ReactNode, options?: Parameters<typeof mountTestComponent>[1]) {
  const view = await mountTestComponent(<TestClientNavigation>{element}</TestClientNavigation>, options);
  return { ...view, render: (next: ReactNode) => view.render(<TestClientNavigation>{next}</TestClientNavigation>) };
}
