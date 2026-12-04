import { IdentityPage } from "../../../../client/src/identities/IdentityPage";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";

/** Existing identities keep their labels even while their plugin is disabled. */
export function IdentitySettingsSection() {
  return <IdentityPage channels={pluginUiRegistry.listAccountDetails(() => true)} />;
}
