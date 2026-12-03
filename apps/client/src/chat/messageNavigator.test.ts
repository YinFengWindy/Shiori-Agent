import React, { act, useCallback, useRef, useSyncExternalStore } from "react";
import { useChatMessageVirtualization } from "./useChatMessageVirtualization";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { deferred, roleHarness } from "../roles/roleTestHarness";
import { createMessageNavigator } from "./messageNavigator";

test("the whole guard precedes reads and display changes; latest intent owns virtual mount and settlement", async () => {
  const h=roleHarness(); await h.services.sessions.identify();
  for (const id of ["first","second"]) h.services.sessions.updateSession(id,()=>({key:`role:${id}`,messages:[{id:"message",seq:1,role:"user",content:id}],metadata:{},created_at:"",updated_at:"",last_consolidated:0}));
  const approvals = new Map<string,ReturnType<typeof deferred<boolean>>>();
  let route = "initial";
  const navigator = createMessageNavigator({sessions:h.services.sessions,async navigate(roleId,current){
    const answer=deferred<boolean>(); approvals.set(roleId,answer);
    if (!await answer.promise || !current()) return false;
    route=roleId; navigator.observeRole(roleId); return true;
  }});
  const first=navigator.locate({roleId:"first",messageId:"message"});
  navigator.reconcile();
  assert.equal(navigator.getSnapshot().pendingMessageKey,""); assert.equal(h.pending.length,0);
  const second=navigator.locate({roleId:"second",messageId:"message"});
  approvals.get("second")!.resolve(true); assert.equal(await second,true);
  approvals.get("first")!.resolve(true); assert.equal(await first,false); assert.equal(route,"second");
  const view=await mountTestComponent(null), target=document.createElement("div");
  let scrolled=0, settled: (()=>void)|undefined;
  navigator.mounted("first","message",target,()=>{scrolled++;});
  navigator.mounted("second","message",target,(_,done)=>{scrolled++;settled=done;});
  assert.equal(scrolled,1); settled?.(); assert.equal(navigator.getSnapshot().pendingMessageKey,"");
  const cancelled=navigator.locate({roleId:"first",messageId:"message"}); approvals.get("first")!.resolve(false);
  assert.equal(await cancelled,false); assert.equal(navigator.getSnapshot().highlightedMessageKey,"");
  settled?.(); assert.equal(navigator.getSnapshot().roleId,"");
  navigator.cancel(); await view.cleanup(); h.services.sessions.disconnect();
});

test("local synthetic keys never become backend message IDs and a departed route cancels the intent", async () => {
  const h=roleHarness(); await h.services.sessions.identify();
  h.services.sessions.updateSession("joye",()=>({key:"role:joye",messages:[{role:"assistant",content:"local"}],metadata:{},created_at:"",updated_at:"",last_consolidated:0}));
  const navigator=createMessageNavigator({sessions:h.services.sessions,navigate:async()=>true});
  assert.equal(await navigator.locate({roleId:"joye",messageKey:"assistant-0"}),true);
  assert.equal(await navigator.locate({roleId:"joye",messageKey:"assistant-99"}),false);
  assert.equal(h.pending.length,0);
  navigator.observeRole("other"); assert.equal(navigator.getSnapshot().roleId,"");
  navigator.cancel(); h.services.sessions.disconnect();
});


test("a historical target outside the viewport mounts through the real virtualizer before the navigation scroller runs", async()=>{
 const h=roleHarness(); await h.services.sessions.identify();
 const messages=Array.from({length:601},(_,seq)=>({id:"row-"+seq,seq,role:"assistant",content:"reply"}));
 h.services.sessions.updateSession("joye",()=>({key:"role:joye",messages,metadata:{},created_at:"",updated_at:"",last_consolidated:0}));
 const navigator=createMessageNavigator({sessions:h.services.sessions,navigate:async()=>true});
 let mounted:HTMLElement|undefined;
 function Harness(){
  const snapshot=useSyncExternalStore(navigator.subscribe,navigator.getSnapshot,navigator.getSnapshot);
  const container=useRef<HTMLDivElement>(null), scrolling=useRef(false);
  const onMounted = useCallback((key:string,element:HTMLElement)=>navigator.mounted("joye",key,element,(target,done)=>{mounted=target;done();}),[]);
  const attach=useCallback((element:HTMLDivElement|null)=>{ container.current=element; if(element){Object.defineProperty(element,"clientHeight",{value:600});element.scrollTop=30000;} },[]);
  const virtual=useChatMessageVirtualization({sessionKey:"role:joye",messages,messageStartIndex:0,highlightedMessageKey:snapshot.highlightedMessageKey,conversationListRef:container,isAutoScrollingRef:scrolling,
   onMessageNavigationTargetMounted:onMounted});
  return React.createElement("div",{ref:attach},...virtual.virtualMessageWindow.ranges.flatMap(range=>range.messages.map((message,index)=>React.createElement("article",{key:message.id,"data-key":message.id,ref:(element:HTMLElement|null)=>virtual.observeMessageElement(message,range.startIndex+index,element)},message.content))));
 }
 const view=await mountTestComponent(React.createElement(Harness),{windowGlobals:{ResizeObserver: class {observe(){} unobserve(){} disconnect(){}}}});
 try {
  assert.equal(view.container.querySelector('[data-key="row-0"]'),null);
  await act(async()=>{assert.equal(await navigator.locate({roleId:"joye",messageId:"row-0"}),true);});
  assert.equal(mounted,view.container.querySelector('[data-key="row-0"]'));
  assert.ok(mounted?.isConnected); assert.equal(navigator.getSnapshot().pendingMessageKey,"");
 } finally {await act(async()=>navigator.cancel());await view.cleanup();h.services.sessions.disconnect();}
});
