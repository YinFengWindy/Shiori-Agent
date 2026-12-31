import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientLocalResource } from "../bridge/clientResources.generated.js";
import type { ToastContent } from "./groups.js";
import { windowsNotificationIdentity } from "./windowsIdentity.js";
import { windowsToasts } from "./windowsNative.js";

const identity = windowsNotificationIdentity({
  packaged: true, appPath: "C:\\App", userDataPath: "C:\\Profile", executablePath: "C:\\App\\Shiori.exe", iconPath: "C:\\App\\icon.png",
});
const group = { instanceId: "local", roleId: "朋友" };
const content: ToastContent = {
  title: "朋友", body: "$(something) </text><actions/>", token: "ab".repeat(16), quiet: false,
  avatar: { id: "opaque", version: "3", kind: "image", mime_type: "image/png", availability: "available",
    name: "avatar.png", size_bytes: 100, source_id: null, url: "https://untrusted.example/secret" },
};
const local: ClientLocalResource = {
  path: "C:\\avatars\\a.png", canonical_path: "C:\\avatars\\a.png", mime_type: "image/png", name: "a.png", size_bytes: 100,
  version: "3", device: "1", inode: "2", read_limit_bytes: 1024,
};

test("native keys replace only the matching role and remain removable by a fresh process", async () => {
  const history = new Map<string, string>();
  const start = () => windowsToasts(identity, async () => local, async task => {
    const key = [task.appId, task.group, task.tag].join(":");
    if (task.operation === "remove") history.delete(key);
    if (task.operation === "contains") return history.has(key);
    if (task.xml) history.set(key, task.xml);
    return true;
  });
  await start().show(group, content, () => true);
  await start().show(group, { ...content, quiet: true, token: "cd".repeat(16) }, () => true);
  assert.equal(history.size, 1);
  const xml = [...history.values()][0]!;
  assert.match(xml, /<audio silent="true"/);
  assert.match(xml, /avatars\/a.png/);
  assert.doesNotMatch(xml, /<actions|untrusted|secret/);
  await start().show({ ...group, roleId: "another" }, content, () => true);
  await start().show({ ...group, instanceId: "remote" }, content, () => true);
  assert.equal(history.size, 3);
  await start().remove(group);
  assert.equal(await start().contains(group), false);
  assert.equal(history.size, 2);
});

test("stale or network avatars fall back to app artwork and a late resolve cannot submit after a read", async () => {
  const xml: string[] = [];
  let current = true;
  const host = windowsToasts(identity, async ref => {
    if (ref === "missing") throw new Error("gone");
    if (ref === "slow") current = false;
    return { ...local, canonical_path: "\\\\remote\\share\\avatar.png" };
  }, async task => { xml.push(task.xml!); return true; });
  for (const id of ["network", "missing", "slow"]) {
    await host.show(group, { ...content, avatar: { ...content.avatar!, id } }, () => current);
  }
  assert.equal(xml.length, 2);
  for (const body of xml) {
    assert.match(body, /icon.png/);
    assert.doesNotMatch(body, /remote|untrusted/);
  }
});
