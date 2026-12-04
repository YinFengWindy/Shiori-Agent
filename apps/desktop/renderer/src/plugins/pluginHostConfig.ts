import type { PluginConfigValues, PluginHostConfig } from "@yinfengwindy/shiori-sdk";
import { createPluginBridgeClient, type PluginBridgeClient } from "./pluginBridgeClient";
import { pluginConfigChanges, type PluginConfigChanges } from "./pluginConfigChanges";

/**
 * `host.config` bound to one plugin (#505): reads and saves only that
 * plugin's `[plugins.<id>]` table through private get / atomic patch, and
 * publishes each full stored result to the existing private subscribers.
 */
export function createPluginHostConfig(
  pluginId: string,
  client: Pick<PluginBridgeClient, "getConfig" | "patchConfig"> = createPluginBridgeClient(),
  changes: PluginConfigChanges = pluginConfigChanges,
): PluginHostConfig {
  let previous: Promise<PluginConfigValues | undefined> = Promise.resolve(undefined);
  const service: PluginHostConfig = {
    async get() {
      return (await client.getConfig(pluginId)).values;
    },
    save(patch) {
      // Preserve per-service ordering; the backend's existing settings lock
      // owns the merge across every other SDK instance and client.
      const saved = previous.then(async () => {
        const result = await client.patchConfig(pluginId, patch, { operationId: crypto.randomUUID() });
        changes.publish(pluginId, result.values, service);
        return result.values;
      });
      // The caller gets the failure through `saved`; the queue only waits for it.
      previous = saved.catch(() => undefined);
      return saved;
    },
    subscribe(listener) {
      return changes.subscribe(pluginId, (values) => listener(values));
    },
  };
  return service;
}
