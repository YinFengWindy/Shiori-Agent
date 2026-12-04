import assert from "node:assert/strict";
import test from "node:test";
import { bridgeRequestTimeoutMs, bridgeTimeoutPolicy } from "./bridgeTimeoutPolicy.js";

test("bridge timeout policy keeps command classes explicit", () => {
  assert.equal(bridgeRequestTimeoutMs("health"), bridgeTimeoutPolicy.health);
  assert.equal(bridgeRequestTimeoutMs("runtime.apply"), null);
  assert.equal(bridgeRequestTimeoutMs("settings.apply"), null);
  assert.equal(bridgeRequestTimeoutMs("accounts.delete", 30_000), null);
  assert.equal(bridgeRequestTimeoutMs("roles.delete", 30_000), null);
  assert.equal(bridgeRequestTimeoutMs("accounts.list"), bridgeTimeoutPolicy.defaultRequest);
  assert.equal(bridgeRequestTimeoutMs("plugin.config.set"), null);
  assert.equal(bridgeRequestTimeoutMs("plugin.config.patchLocal"), null);
  assert.equal(bridgeRequestTimeoutMs("plugin.config.patch", 1), null);
  assert.equal(bridgeRequestTimeoutMs("plugins.trust.confirm"), null);
  assert.equal(bridgeRequestTimeoutMs("plugins.packages.uninstall"), null);
  assert.equal(bridgeRequestTimeoutMs("plugins.trust"), null);
  assert.equal(bridgeRequestTimeoutMs("chat.context.compact"), null);
  assert.equal(bridgeRequestTimeoutMs("plugins.communication.services.call"), null);
  assert.equal(bridgeRequestTimeoutMs("plugins.communication.services.call", 20_000), null);
  assert.equal(bridgeRequestTimeoutMs("plugins.communication.services.list", 20_000), 20_000);
  assert.equal(bridgeTimeoutPolicy.startup, 60_000);
  assert.equal(bridgeRequestTimeoutMs("roles.list"), bridgeTimeoutPolicy.defaultRequest);
  assert.equal(bridgeRequestTimeoutMs("sample.slow", 300_000), 300_000);
  assert.equal(bridgeRequestTimeoutMs("sample.slow"), bridgeTimeoutPolicy.defaultRequest);
  assert.throws(() => bridgeRequestTimeoutMs("sample.slow", -1));
  assert.equal(bridgeRequestTimeoutMs("runtime.apply", 1), null);
});
