import { settingsDraft } from "../../../../client/src/settings/settingsDraft";
import { testSettings } from "../../../../client/src/settings/settingsTestHarness";
/** Full editable fixture derived from the generated safe snapshot. */
export function createSettingsDraft() { return settingsDraft(testSettings()); }
