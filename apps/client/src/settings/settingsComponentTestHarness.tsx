import React, { type ReactNode, useSyncExternalStore } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { ClientHostProvider, type ClientHost } from "../platform/ClientHost";
import { ClientNavigationProvider, useClientNavigation } from "../navigation/ClientNavigation";
import { testHost } from "../roles/roleTestHarness";
import { SettingsControllerProvider } from "./SettingsContext";
import { settingsHarness, testSettings } from "./settingsTestHarness";
import type { SettingsSnapshot } from "./settingsPageTypes";

/** Actual providers and one settings owner retained through component rerenders. */
export async function mountSettingsComponent(element: ReactNode, options?: Parameters<typeof mountTestComponent>[1],
  snapshot: SettingsSnapshot = testSettings(), host: ClientHost = testHost()) {
  const harness = await settingsHarness(snapshot);
  const unsubscribeEvents = harness.controller.subscribeEvents();
  function Providers({ children }: { children: ReactNode }) {
    const state = useSyncExternalStore(harness.controller.subscribe, harness.controller.getSnapshot);
    const controller = { ...state, ...harness.controller, owner: harness.controller, dirty: harness.controller.dirty(), loadDetail: "", statusDetail: "" };
    const navigation = useClientNavigation({ lifetime: "settings-test", editorSources: [] });
    return <ClientApplicationProvider services={harness.services}><ClientHostProvider host={host}>
      <SettingsControllerProvider controller={controller}><ClientNavigationProvider navigation={navigation}>{children}</ClientNavigationProvider></SettingsControllerProvider>
    </ClientHostProvider></ClientApplicationProvider>;
  }
  const view = await mountTestComponent(<Providers>{element}</Providers>, options);
  return { ...view, ...harness,
    render: (next: ReactNode) => view.render(<Providers>{next}</Providers>),
    async cleanup() { unsubscribeEvents(); await view.cleanup(); harness.controller.revoke(); },
  };
}
