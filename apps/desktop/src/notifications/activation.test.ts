import assert from "node:assert/strict";
import { test } from "node:test";
import { NotificationActivation, notificationActivationUrl } from "./activation.js";

const protocol = "shiori-notification";
const token = "ef".repeat(16);
const url = notificationActivationUrl(protocol, token);
const destination = { instanceId: "host", generation: "g1", roleId: "吟风", sessionKey: "role:吟风", messageId: "msg" };

test("cold and second launches require a local token lookup before revealing or replacing a chat", () => {
  let revealed = 0;
  const activation = new NotificationActivation(protocol, () => { revealed += 1; });
  assert.equal(activation.handleArguments(["D:\\Shiori\\Shiori.exe", url]), true);
  assert.equal(activation.navigation.getPending(), null);
  activation.bind(value => { if (value === token) activation.openChat(destination); });
  assert.equal(revealed, 0);
  activation.markReady();
  assert.equal(revealed, 1);
  const first = activation.navigation.getPending()!;
  assert.deepEqual(first, { ...destination, id: 1 });
  activation.handleArguments([notificationActivationUrl(protocol, "0".repeat(32))]);
  assert.equal(activation.navigation.getPending(), first);
  activation.handleArguments(["--original-process-start-time=1", url]);
  activation.navigation.acknowledge(first.id);
  assert.equal(activation.navigation.getPending()?.messageId, "msg");
  assert.equal(revealed, 2);
});

test("legacy role URIs, injected parameters and foreign protocols never reach token resolution", () => {
  const activation = new NotificationActivation(protocol, () => assert.fail("must not activate"));
  activation.bind(() => assert.fail("must not resolve"));
  activation.markReady();
  for (const value of [
    "shiori-notification://notification/chat?roleId=mira", notificationActivationUrl(protocol, "mira"),
    notificationActivationUrl(`${protocol}-dev-abc`, token), url + "&roleId=mira", url + "#extra",
    url.replace("//", "//user@"), url.replace("/chat", "/other/../chat"), url + "\n", "--inspect=9229",
  ]) assert.equal(activation.handleArguments([value]), false, value);
  assert.equal(activation.navigation.getPending(), null);
});

test("failed window opens do not consume the validated target", () => {
  let attempts = 0;
  const activation = new NotificationActivation(protocol, () => {
    if (++attempts === 1) throw new Error("window unavailable");
  });
  activation.requestWindow();
  activation.openChat(destination);
  assert.equal(attempts, 0);
  assert.throws(() => activation.markReady(), /window unavailable/);
  activation.markReady();
  assert.equal(attempts, 2);
  assert.equal(activation.navigation.getPending()?.roleId, destination.roleId);
});
