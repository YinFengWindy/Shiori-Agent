import { errorFeedback } from "@yinfengwindy/shiori-sdk/host-internal";
import type { ClientPluginCatalogEntry } from "../../../../client/src/api/responses.generated";
import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import { getPluginRosterSnapshot, refreshPluginEnabledState } from "./pluginEnabledStateStore";
import { pluginTrustQueue } from "./pluginTrustQueue";

/** Join a manual public candidate to its same-record native prompt, never by plugin ID. */
export async function requestPluginTrust(entry: ClientPluginCatalogEntry, enable = false): Promise<void> {
  try {
    if (!entry.candidate_ref || !entry.trust_ref) throw new Error("插件内容或状态已变化，请刷新后重新选择");
    const matches = (plugin: NonNullable<ReturnType<typeof getPluginRosterSnapshot>>[number]) =>
      plugin.candidateRef === entry.candidate_ref && plugin.trustRef === entry.trust_ref && plugin.canTrust;
    const candidate = getPluginRosterSnapshot()?.find(matches) ?? (await refreshPluginEnabledState()).find(matches);
    if (!candidate) throw new Error("插件内容或状态已变化，请刷新后重新选择");
    pluginTrustQueue.request(candidate, enable);
  } catch (error) { mascotFeedback.error(errorFeedback(error, "插件信任检查失败").message); }
}
