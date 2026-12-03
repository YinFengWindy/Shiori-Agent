/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import { createClientApi } from "../api/clientApi";
import { createClientResources } from "../resources/clientResources";
import { createClientSessionStore } from "../session/clientSessionStore";
import { createChatContextOwner } from "../chat/chatContextOwner";
import { ClientApplicationProvider, type ClientApplicationServices } from "./ClientApplication";
import { useClientConversation, type ClientConversation } from "./useClientConversation";

function storage(): Storage {
  const data = new Map<string, string>();
  return { get length() { return data.size; }, clear: () => data.clear(), getItem: key => data.get(key) ?? null, key: index => [...data.keys()][index] ?? null, removeItem: key => { data.delete(key); }, setItem: (key, value) => { data.set(key, value); } };
}
function session(roleId: string): SessionPayload {
  return { key: `role:${roleId}`, created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: roleId }, messages: [{ id: "old", role: "assistant", content: "已有记录" }] };
}
async function owners() {
  const local = storage(), unexpectedRequests: string[] = [];
  const api = createClientApi(async method => { unexpectedRequests.push(method); throw new Error("unexpected transport request"); });
  const sessions = createClientSessionStore({ request: api.request, storage: local, scope: () => "instance:device" });
  await sessions.identify();
  sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  sessions.updateSession("joye", () => session("joye"));
  sessions.updateSession("other", () => session("other"));
  const services: ClientApplicationServices = { context: createChatContextOwner({request: api.request, sessions}), request: api.request, sessions, subscribeEvents: sessions.subscribeEvents, resources: createClientResources() };
  return { services, local, unexpectedRequests };
}

test("disconnected, empty-role and obsolete callbacks cannot submit or alter the operation journal", async () => {
  const { services, local, unexpectedRequests } = await owners();
  let conversation!: ClientConversation;
  function Conversation({ roleId, ready }: { roleId: string; ready: boolean }) {
    conversation = useClientConversation({ roleId, ready, visible: true });
    return <p>{conversation.session?.messages[0]?.content}</p>;
  }
  const screen = (roleId: string, ready: boolean) => <ClientApplicationProvider services={services}><Conversation roleId={roleId} ready={ready} /></ClientApplicationProvider>;
  const view = await mountTestComponent(screen("joye", true));
  try {
    const original = conversation;
    await view.render(screen("joye", false));
    const request = { content: "must not send", attachments: [], replyTarget: null };
    assert.equal(await original.send(request), false);
    assert.equal(await original.cancel(), false);
    assert.equal(await original.retry("old"), false);
    assert.equal(await original.loadOlder("role:joye"), false);
    assert.equal(await original.refresh(), null);
    await view.render(screen("other", true));
    assert.equal(await original.send(request), false);
    assert.equal(await original.loadOlder("role:joye"), false);
    await view.render(screen("", true));
    assert.equal(await conversation.send(request), false);
    assert.equal(await conversation.refresh(), null);
    await view.render(screen("joye", true));
    assert.equal(await conversation.loadOlder("obsolete-key"), false);
    assert.equal(view.container.textContent, "已有记录");
    assert.equal(local.length, 0);
    assert.deepEqual(services.sessions.getSnapshot().turns, {});
    assert.deepEqual(unexpectedRequests, []);
  } finally { await view.cleanup(); services.sessions.disconnect(); }
});

test("unmounting the old conversation cannot steal a newer observation, while hidden or unloaded views retain unread messages", async () => {
  const { services } = await owners();
  function Conversation({ roleId, visible }: { roleId: string; visible: boolean }) {
    const conversation = useClientConversation({ roleId, ready: true, visible });
    return <p>{roleId}: {conversation.session?.messages.length ?? "loading"}</p>;
  }
  const screen = (old: boolean, visible: boolean, roleId = "joye") => <ClientApplicationProvider services={services}>
    {old ? <Conversation key="old" roleId="other" visible /> : null}
    <Conversation key="new" roleId={roleId} visible={visible} />
  </ClientApplicationProvider>;
  const view = await mountTestComponent(screen(true, true));
  let watermark = 0;
  async function message(roleId: string) {
    const id = ++watermark;
    const summary = { key: `role:${roleId}`, created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: roleId }, revision: 1 };
    const appended = { id: `proactive-${id}`, role: "assistant", content: "新消息", metadata: { proactive: true } };
    await act(async () => {
      assert.equal(services.sessions.receive({ method: "session.updated", connection_id: "connection", epoch: "epoch", watermark: id, payload: {
        session: summary, session_key: summary.key, role_id: roleId, message: appended, messages: [appended], change: "message_appended",
      } }), true);
    });
  }
  try {
    await view.render(screen(false, true));
    await message("joye");
    assert.equal(services.sessions.getSnapshot().unreadCounts.joye ?? 0, 0);
    await view.render(screen(false, false));
    await message("joye");
    assert.equal(services.sessions.getSnapshot().unreadCounts.joye, 1);
    await view.render(screen(false, true));
    assert.equal(services.sessions.getSnapshot().unreadCounts.joye, 0);
    await view.render(screen(false, true, "unloaded"));
    await message("unloaded");
    assert.equal(services.sessions.getSnapshot().unreadCounts.unloaded, 1);
  } finally { await view.cleanup(); services.sessions.disconnect(); }
});
