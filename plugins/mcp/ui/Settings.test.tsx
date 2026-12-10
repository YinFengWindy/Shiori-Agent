import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { changeInputValue, createFakeHostServices, createFakePluginClient, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { McpSettings } from "./Settings";
import type { McpEditorCredentials, McpServer, McpSnapshot } from "./types";

test("switching editors drops a late private read and saves only the displayed server's credentials", async () => {
  function server(id: string): McpServer {
    return { id, label: id, revision: 2, enabled: false,
      transport: { kind: "streamable_http", auth: "bearer" }, command_configured: false, env_names: [], url_configured: true,
      bearer_configured: true, header_names: ["X-Key"], oauth: null, selection: { mode: "all", names: [] },
      status: "disabled", error: null, tools: [], operation: null };
  }
  const snapshot: McpSnapshot = { instance_id: "instance", servers: [server("A"), server("B")], error: null, loading: false };
  const reads: string[] = [];
  let finishA: ((value: McpEditorCredentials) => void) | undefined;
  const saves: Array<Record<string, unknown>> = [];
  const client = createFakePluginClient({ events: { on: async () => () => {} }, call: async <T,>(method: string, payload?: Record<string, unknown>) => {
    if (method === "servers.list") return snapshot as T;
    if (method === "servers.edit") {
      reads.push(String(payload?.server_id));
      if (payload?.server_id === "A") return await new Promise<McpEditorCredentials>(resolve => { finishA = resolve; }) as T;
      return { bearer: "stored-B", headers: { "X-Key": "${HEADER}" } } as T;
    }
    assert.equal(method, "servers.save"); saves.push(payload!);
    return snapshot as T;
  } });
  const { host } = createFakeHostServices();
  const view = await mountTestComponent(<McpSettings client={client} host={host} subsectionId="mcp" onSelectSubsection={() => {}} />);
  const click = async (label: string) => {
    const button = Array.from(view.container.querySelectorAll("button")).find(item => item.textContent === label);
    assert.ok(button); await act(async () => button.click());
  };
  try {
    assert.deepEqual(reads, []);
    await click("编辑 A");
    await click("编辑 B");
    await act(async () => finishA?.({ bearer: "private-A" }));
    const bearer = view.container.querySelector<HTMLInputElement>('input[aria-label="Bearer token"]')!;
    assert.equal(bearer.type, "password"); assert.equal(bearer.value, "stored-B");
    const headers = view.container.querySelector<HTMLInputElement>('input[aria-label="请求头 JSON"]')!;
    assert.deepEqual(JSON.parse(headers.value), { "X-Key": "${HEADER}" });
    await changeInputValue(headers, "");
    await changeInputValue(bearer, "updated-B");
    await click("保存");
    assert.deepEqual(reads, ["A", "B"]);
    assert.equal(saves.length, 1);
    assert.equal(saves[0].server_id, "B"); assert.equal(saves[0].expected_revision, 2);
    assert.deepEqual(saves[0].credentials, { bearer: { op: "replace", value: "updated-B" }, headers: { op: "replace", value: {} }, url: { op: "keep" }, oauth: { op: "delete" } });
    assert.equal(view.container.querySelector('input[aria-label="Bearer token"]'), null);
  } finally { await view.cleanup(); }
});
