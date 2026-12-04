import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { ClientNavigationProvider, useClientNavigation } from "../navigation/ClientNavigation";
import { useChatContext } from "./useChatContext";
import { ChatContextRing } from "./ChatContextRing";
import assert from "node:assert/strict";
import { test } from "node:test";
import { roleHarness } from "../roles/roleTestHarness";
import type { ClientContextState } from "../api/responses.generated";
import { mergeContextStatus } from "./chatContextState";

const status: ClientContextState = { session_key: "role:joye", context_key: "user", model: "model", model_identity: "model:1",
  tokens: 100, source: "actual", model_context_window: 1000, input_limit_tokens: 900,
  can_compact: true, busy: false, reason: "", result: null };

test("context reads survive ready-before-identify and mask overlapping model saves until both owners finish", async () => {
  const h = roleHarness(), owner = h.services.context, cache = owner.cache;
  owner.start();
  h.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const release = owner.activate("joye", "role:joye");
  const old = await h.next("chat.context.status");
  await h.services.sessions.identify();
  const current = await h.next("chat.context.status");
  old.ok({ ...status, tokens: 999 });
  current.ok(status);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(cache.get("joye", "role:joye").status?.tokens, 100);
  const first = owner.beginModelUpdate("joye"), second = owner.beginModelUpdate("joye");
  assert.equal(cache.get("joye", "role:joye").status, null);
  first();
  assert.equal(cache.get("joye", "role:joye").status, null);
  assert.equal(h.pending.filter(item=>item.method === "chat.context.status").length, 0);
  second();
  const next = await h.next("chat.context.status"); next.ok({ ...status, model_identity: "model:2", tokens: 200 });
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(cache.get("joye", "role:joye").status?.tokens, 200);
  release(); owner.dispose(); h.services.sessions.disconnect();
});

test("busy context retains measured numbers only for the same actual model and context", () => {
  const busy = { ...status, tokens: null, source: null, model_context_window: null, input_limit_tokens: null, busy: true };
  assert.equal(mergeContextStatus(status, busy).tokens, 100);
  assert.equal(mergeContextStatus(status, { ...busy, model_identity: "new" }).tokens, null);
  assert.equal(mergeContextStatus(status, { ...busy, context_key: "other" }).tokens, null);
});

test("accepted compaction disconnect is unknown; reconnect reads state and never replays the mutation", async () => {
  const h = roleHarness(), owner = h.services.context;
  owner.start(); await h.services.sessions.identify();
  owner.activate("joye", "role:joye");
  (await h.next("chat.context.status")).ok(status);
  await new Promise<void>(resolve=>setImmediate(resolve));
  const work = owner.compact("joye", "role:joye"), compact = await h.next("chat.context.compact");
  h.services.sessions.disconnect();
  assert.equal(owner.cache.get("joye", "role:joye").action, "unknown");
  compact.reject(new Error("disconnected")); await work;
  h.services.sessions.resetConnection({connectionId:"new",epoch:"new"});
  assert.equal(owner.cache.get("joye", "role:joye").action, "unknown");
  (await h.next("chat.context.status")).ok(status);
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(owner.cache.get("joye", "role:joye").action, "unknown");
  assert.match(owner.cache.get("joye", "role:joye").notice, /暂无可关联/);
  assert.equal(h.pending.some(item=>item.method === "chat.context.compact"), false);
  owner.dispose(); h.services.sessions.disconnect();
});

function compaction(patch: Partial<NonNullable<ClientContextState["result"]>>): NonNullable<ClientContextState["result"]> {
 return { committed:false,phase:"",can_compact:true,memory_required:true,memory_committed:false,failure_stage:"",error:"",reason:"manual",configured_retained_turns:2,retained_turns:2,retained_start:0,snapshot_stop:1,before_tokens:100,after_tokens:null,before_source:"local",after_source:null,budget:null,window_version:0,memory_version:0,memory_cursor:0,model:"model",attempts:1,compaction_count:0,retained_reduction_reason:"",memory_start:0,memory_stop:1,memory_status:"",window_start:0,published_version:0,relationship_version:0,degraded:false,degradation_attempts:0,removed_categories:[],tools_disabled:false,failure_kind:"",final_budget:null,generation:1,...patch };
}


test("unknown compaction shows observed staged failure through the real hook and ring without claiming a receipt or ongoing work",async()=>{
 const h=roleHarness(),owner=h.services.context;owner.start();await h.services.sessions.identify();
 function Harness(){const context=useChatContext("joye","role:joye",true,false);const navigation=useClientNavigation({lifetime:"ui",editorSources:[]});return React.createElement(ClientNavigationProvider,{navigation,children:React.createElement(ChatContextRing,{status:context.status,busy:context.busy,notice:context.notice,unavailable:context.unavailable,onCompact:context.compact})});}
 const view=await mountTestComponent(React.createElement(ClientApplicationProvider,{services:h.services,children:React.createElement(Harness)}));
 try{
  const initial=await h.next("chat.context.status");await act(async()=>{initial.ok(status);await new Promise<void>(r=>setImmediate(r));});
  await act(async()=>view.container.querySelector("button")!.click());const compact=await h.next("chat.context.compact");
  await act(async()=>{h.services.sessions.disconnect();compact.reject(new Error("disconnected"));await new Promise<void>(r=>setImmediate(r));h.services.sessions.resetConnection({connectionId:"new",epoch:"new"});});
  const recovered=await h.next("chat.context.status");
  await act(async()=>{recovered.ok({...status,result:null,last_compaction:compaction({phase:"failed",memory_committed:true,committed:false,failure_stage:"summary",memory_version:2,window_version:1})});await new Promise<void>(r=>setImmediate(r));});
  const button=view.container.querySelector("button")!;
  assert.equal(button.getAttribute("aria-busy"),"false");assert.equal(button.getAttribute("aria-disabled"),"true");
  assert.match(button.getAttribute("aria-label")!,/最近观测.*记忆已整理、上下文压缩未完成.*无法确认是否属于本次请求/);
  await act(async()=>button.focus());assert.match(document.querySelector('[role="tooltip"]')?.textContent??"",/记忆已整理、上下文压缩未完成/);
  assert.match(view.container.querySelector('[role="status"]')?.textContent??"",/本次压缩结果仍未确认/);
  await act(async()=>button.click());assert.equal(h.pending.some(p=>p.method==="chat.context.compact"),false);
  let reading:Promise<void>;await act(async()=>{owner.cache.invalidate({roleId:"joye"});reading=owner.cache.read("joye","role:joye");});const latest=await h.next("chat.context.status");
  await act(async()=>{latest.ok({...status,last_compaction:compaction({committed:true,memory_committed:true,window_version:99})});await reading!;});
  assert.equal(owner.cache.get("joye","role:joye").action,"unknown","an unrelated later success is not this request's receipt");
 }finally{await view.cleanup();owner.dispose();h.services.sessions.disconnect();}
});
