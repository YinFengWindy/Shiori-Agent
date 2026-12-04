import React from "react";
import assert from "node:assert/strict";
import { it } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { createMemoryTestApi, type MemoryTestResponder } from "./memoryTestApi";
import { MemoryItemDetail } from "./MemoryItemDetail";

const windowGlobals = { miraDesktop: { onEvent: () => () => {} } };

async function renderDetail(respond: MemoryTestResponder) {
  const { request, calls } = createMemoryTestApi(respond);
  const view = await mountTestComponent(<MemoryItemDetail context={{ request, roleId: "mira", refreshKey: 0, providerRevision: "activation", lifetime: 1 }} itemId="m1" />, { windowGlobals });
  return { view, calls, text: view.container.textContent ?? "" };
}

it("shows the full summary and labelled fields of a ready item", async () => {
  const { view, calls, text } = await renderDetail(() => ({ provider_revision: "activation", role_id: "mira", status: "ready", item: { id: "m1", summary: "", status: "active", source_ref: "role:mira:1" } }));
  try {
    assert.deepEqual(calls.map((call) => call.params), [{ provider_revision: "activation", role_id: "mira", item_id: "m1" }]);
    assert.match(text, /无摘要/);
    assert.match(text, /状态有效/);
    assert.match(text, /来源role:mira:1/);
  } finally {
    await view.cleanup();
  }
});

it("tells a missing item apart from a disabled engine and a failed read", async () => {
  for (const [respond, expected, unexpected] of [
    [() => ({ provider_revision: "activation", role_id: "mira", status: "ready", item: null }), /记忆已不存在/, /已停用/],
    [() => ({ provider_revision: "activation", role_id: "mira", status: "disabled", item: null }), /语义记忆已停用/, /不存在/],
    [() => { throw new Error("engine offline"); }, /读取失败/, /已停用|不存在/],
  ] satisfies Array<[MemoryTestResponder, RegExp, RegExp]>) {
    const { view, text } = await renderDetail(respond);
    try {
      assert.match(text, expected);
      assert.doesNotMatch(text, unexpected);
    } finally {
      await view.cleanup();
    }
  }
});
