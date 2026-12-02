import type { ComponentProps } from "react";
import { RoleAssetsPage } from "../../../../../client/src/roles/RoleAssetsPage";
import { useRoleAssetsPanels } from "../../plugins/useRoleAssetsPanels";

/** Preserve native plugin asset panels without installing them in the Web client. */
export function DesktopRoleAssetsPage({ onPluginRoleDataChanged, ...props }: ComponentProps<typeof RoleAssetsPage> & { onPluginRoleDataChanged(): void }) {
  const panels = useRoleAssetsPanels();
  return <RoleAssetsPage {...props} extensionPanels={panels.map(panel => <panel.Component
    key={`${panel.id}:${props.activeRole?.id ?? ""}`} roleId={props.activeRole?.id ?? ""}
    disabled={!props.bridgeReady || props.savingSelection} onRoleDataChanged={onPluginRoleDataChanged} />)} />;
}
