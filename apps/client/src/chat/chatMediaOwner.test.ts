import assert from "node:assert/strict";
import { test } from "node:test";
import { roleHarness, testResource, testRole } from "../roles/roleTestHarness";
import { createChatMediaOwner } from "./chatMediaOwner";
import type { ClientImageHistoryResult } from "../api/responses.generated";
import { ClientApiError } from "../api/clientApi";
const tick = () => new Promise<void>(resolve=>setImmediate(resolve));
function index(role = "joye", ids = ["one", "missing"]): ClientImageHistoryResult {
  return { role_id:role,session_key:`role:${role}`,epoch:"epoch",revision:1,
    media_items:ids.map((id,i)=>({message_id:id,seq:i+1,timestamp:"",media_items:[{...testResource(id),index:i+2,...(id==="missing"?{availability:"missing" as const,url:null}:{})}]})) };
}
test("complete media authority preserves missing original slots, replaces deletions and isolates late role responses", async () => {
  const h = roleHarness(); await h.services.sessions.identify();
  const owner = createChatMediaOwner(h.services,{saveResource:async()=>({status:"cancelled"})}); owner.start(); owner.activate("joye");
  (await h.next("session.imageHistory")).ok(index()); await tick();
  assert.deepEqual(owner.getSnapshot().entries.map(entry=>entry.historyKey),["one:2","missing:3"]);
  assert.equal(h.services.resources.get("missing")?.availability,"missing");
  owner.refresh(); const old = await h.next("session.imageHistory");
  owner.activate("other"); const other = await h.next("session.imageHistory");
  old.ok(index("joye",["stale"])); other.ok(index("other",["fresh"])); await tick();
  assert.deepEqual(owner.getSnapshot().entries.map(entry=>entry.messageId),["fresh"]);
  owner.refresh(); (await h.next("session.imageHistory")).ok(index("other",[])); await tick();
  assert.deepEqual(owner.getSnapshot().entries,[]); assert.equal(owner.getSnapshot().selectedKey,"");
  owner.dispose(); h.services.sessions.disconnect();
});
test("image save reports the device outcome and post-add refresh failure does not claim persistence failed", async () => {
  const h = roleHarness(); await h.services.sessions.identify(); h.services.sessions.setRoles([testRole()]);
  const owner = createChatMediaOwner(h.services,{saveResource:async()=>({status:"download-requested"})}); owner.activate("joye");
  (await h.next("session.imageHistory")).ok(index("joye",["image"])); await tick();
  await owner.save(); assert.equal(owner.getSnapshot().action,"download-requested");
  const adding=owner.add(), request=await h.next("roles.assets.add");
  assert.deepEqual(request.payload,{role_id:"joye",source:{kind:"message_image",resource_id:"image"}});
  request.ok({role:testRole()}); (await h.next("roles.list")).reject(new Error("refresh unavailable")); await adding;
  assert.equal(owner.getSnapshot().action,"refresh-failed"); assert.match(owner.getSnapshot().notice,/已加入素材库/);
  owner.dispose(); h.services.sessions.disconnect();
});
test("uncertain asset copy is not automatically resent or repeated by the same action", async () => {
  const h=roleHarness(); await h.services.sessions.identify();
  const owner=createChatMediaOwner(h.services,{saveResource:async()=>({status:"saved"})}); owner.activate("joye");
  (await h.next("session.imageHistory")).ok(index("joye",["image"])); await tick();
  const work=owner.add(); (await h.next("roles.assets.add")).reject(new ClientApiError("disconnected","disconnected","unknown")); await work;
  assert.equal(owner.getSnapshot().action,"unknown"); await owner.add();
  assert.equal(h.pending.length,0);
  owner.dispose(); h.services.sessions.disconnect();
});


test("pending image copy survives role reentry and disconnected ready-false activation without becoming resendable", async()=>{
 const h=roleHarness(); await h.services.sessions.identify();
 const owner=createChatMediaOwner(h.services,{saveResource:async()=>({status:"saved"})}); owner.start(); owner.activate("joye");
 (await h.next("session.imageHistory")).ok(index("joye",["image"])); await tick();
 const work=owner.add(), copy=await h.next("roles.assets.add");
 owner.activate("other"); (await h.next("session.imageHistory")).ok(index("other",[])); await tick();
 owner.activate("joye"); (await h.next("session.imageHistory")).ok(index("joye",["image"])); await tick();
 assert.equal(owner.getSnapshot().action,"saving"); await owner.add(); assert.equal(h.pending.length,0);
 h.services.sessions.disconnect(); owner.activate("");
 copy.reject(new ClientApiError("disconnected","disconnected","unknown")); await work;
 owner.activate("joye"); (await h.next("session.imageHistory")).ok(index("joye",["image"])); await tick();
 assert.equal(owner.getSnapshot().action,"unknown"); await owner.add(); assert.equal(h.pending.length,0);
 owner.dispose(); h.services.sessions.disconnect();
});


test("durable session revision refreshes the complete index while streamed tokens do not", async()=>{
 const h=roleHarness(); await h.services.sessions.identify(); h.services.sessions.resetConnection({connectionId:"connection",epoch:"epoch"});
 const syncResult=(revision:number)=>({session:{key:"role:joye",created_at:"",updated_at:"",last_consolidated:0,metadata:{role_id:"joye"},revision},page:{messages:[],limit:50,has_more:false,oldest_seq:null,newest_seq:null,session_oldest_seq:null,session_newest_seq:null,total_count:0,before_seq:null,next_before_seq:null,revision},revision,epoch:"epoch",active_turn:{turn_id:"live",status:"running"},connection_id:"connection",watermark:0,observed_watermark:0});
 const opening=h.services.sessions.sync("joye");(await h.next("session.sync")).ok(syncResult(1));await opening;
 const owner=createChatMediaOwner(h.services,{saveResource:async()=>({status:"saved"})});owner.start();owner.activate("joye");
 (await h.next("session.imageHistory")).ok(index("joye",["old"]));await tick();
 h.services.sessions.receive({method:"chat.delta",connection_id:"connection",epoch:"epoch",watermark:1,payload:{session_key:"role:joye",turn_id:"live",content_delta:"token",thinking_delta:""}});await tick();assert.equal(h.pending.length,0);
 const refreshing=h.services.sessions.sync("joye");(await h.next("session.sync")).ok({...syncResult(2),watermark:1,observed_watermark:1});await refreshing;
 (await h.next("session.imageHistory")).ok({...index("joye",["old","new"]),revision:2});await tick();
 assert.equal(owner.getSnapshot().latestKey,"new:3");assert.equal(owner.getSnapshot().selectedKey,"new:3");
 owner.dispose();h.services.sessions.disconnect();
});
