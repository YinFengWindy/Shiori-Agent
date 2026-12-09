import assert from 'node:assert/strict';
import {test} from 'node:test';
import {androidRequest,cancelAndroidFileOperations,saveAndroidFile} from './nativeBridge';

test('system save cancellation is preserved and rejected native operations reject the caller',async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'window');
 const sent:Array<{id:string;method:string;payload:Record<string,string>}>=[];
 const port:{onmessage:((event:{data:string})=>void)|null;postMessage:(text:string)=>void}={onmessage:null,postMessage:text=>{sent.push(JSON.parse(text));}};
 Object.defineProperty(globalThis,'window',{configurable:true,value:{ShioriAndroid:port}});
 try{
  const saving=saveAndroidFile(new Blob(['actual file bytes'],{type:'text/plain;charset=utf-8'}),'note.txt');
  while(!sent.length)await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(sent[0].method,'saveFile');assert.equal(atob(sent[0].payload.base64),'actual file bytes');
  assert.equal(sent[0].payload.mime,'text/plain');
  port.onmessage?.({data:JSON.stringify({id:sent[0].id,result:{status:'cancelled'}})});
  assert.deepEqual(await saving,{status:'cancelled'});
  const request=androidRequest('openExternal',{url:'https://example.com'});
  const failure=assert.rejects(request,/origin changed/);
  port.onmessage?.({data:JSON.stringify({id:sent[1].id,error:{message:'origin changed'}})});
  await failure;
 }finally{if(old)Object.defineProperty(globalThis,'window',old);else Reflect.deleteProperty(globalThis,'window');}
});

test('revoked authorization during byte preparation never reaches the picker and pending saves are cancelled',async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'window');const sent:Array<{id:string;method:string}>=[];
 const port:{onmessage:((event:{data:string})=>void)|null;postMessage:(text:string)=>void}={onmessage:null,postMessage:text=>sent.push(JSON.parse(text))};
 Object.defineProperty(globalThis,'window',{configurable:true,value:{ShioriAndroid:port}});
 try{
  let authorized=true,release:(value:ArrayBuffer)=>void=()=>undefined;
  const delayed=new Blob(['secret']);delayed.arrayBuffer=()=>new Promise(resolve=>{release=resolve;});
  const before=saveAndroidFile(delayed,'private.txt',()=>authorized);const rejected=assert.rejects(before,/授权已改变/);authorized=false;release(new ArrayBuffer(0));await rejected;assert.equal(sent.length,0);
  const accepted=saveAndroidFile(new Blob(['bytes']),'next.txt');const cancelled=assert.rejects(accepted,/文件操作已取消/);
  while(!sent.length)await new Promise(resolve=>setTimeout(resolve,0));
  cancelAndroidFileOperations();await cancelled;assert.equal(sent[1].method,'cancelFileOperations');
  port.onmessage?.({data:JSON.stringify({id:sent[1].id,result:{}})});
 }finally{if(old)Object.defineProperty(globalThis,'window',old);else Reflect.deleteProperty(globalThis,'window');}
});

test('oversized resources never cross the native message boundary',async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'window');let posts=0;
 Object.defineProperty(globalThis,'window',{configurable:true,value:{ShioriAndroid:{postMessage:()=>posts++}}});
 try{await assert.rejects(saveAndroidFile(new Blob([new Uint8Array(64*1024*1024+1)]),'large.bin'),/64 MiB/);assert.equal(posts,0);}
 finally{if(old)Object.defineProperty(globalThis,'window',old);else Reflect.deleteProperty(globalThis,'window');}
});
