import type { ClientApplicationServices } from "../application/ClientApplication";
import type { SettingsController } from "../settings/settingsController";
/** Failed reads never become an empty first-run instance. */
export async function loadOnboardingData(services: ClientApplicationServices, settings: SettingsController) {
  const [snapshot, roles] = await Promise.all([settings.load(), services.sessions.refreshRoles()]);
  if (!snapshot || !roles) throw new Error("未能确认模型与角色，请重新加载。");
  return { settings: snapshot, roles };
}
