import {isRecord} from '../shared/isRecord';
import type { NotificationLocation } from "../chat/locateNotification";
import type { ConversationView } from "../chat/useConversationVisibility";
import type {AndroidUpdateSnapshot} from './otaTypes';

type NativeReply = {data:string};
type NativePort = {postMessage(message:string):void;onmessage:((event:NativeReply)=>void)|null};
declare global {interface Window {ShioriAndroid?:NativePort;}}
/** The service preference and its live connection state are separate native facts. */
export type AndroidCompanionStatus = {
  enabled: boolean;
  state: 'off' | 'connecting' | 'connected' | 'reconnecting' | 'permission' | 'unauthorized' | 'unavailable';
};
/** System destinations exposed by the companion settings rows. */
export type CompanionSettingsSection = 'notifications' | 'battery';
type NativeMethods={
 info:{input:Record<string,never>;output:{version:string;platform:'android';protocol:1;capabilities?:{connectionReady?:boolean;companion?:boolean;notifications?:boolean};ota?:AndroidUpdateSnapshot}};
 connectionReady:{input:Record<string,never>|{instanceId:string;deviceId:string};output:{accepted:boolean}};
 notificationView:{input:ConversationView|Record<string,never>;output:Record<string,never>};
 pendingNotification:{input:Record<string,never>;output:{target:(NotificationLocation & {id:string;deviceId:string}) | null}};
 acknowledgeNotification:{input:{id:string};output:Record<string,never>};
 companionStatus:{input:Record<string,never>;output:AndroidCompanionStatus};
 setCompanion:{input:{enabled:boolean};output:AndroidCompanionStatus};
 openCompanionSettings:{input:{section:CompanionSettingsSection};output:Record<string,never>};
 otaCheck:{input:Record<string,never>;output:AndroidUpdateSnapshot};
 bundleReady:{input:{bootToken:string;runtime:number;clientApi:number;storageEpoch:number;drawsBehindBars?:boolean};output:{accepted:boolean}};
 bundleFailed:{input:{bootToken:string};output:{accepted:boolean}};
 saveFile:{input:{name:string;mime:string;base64:string};output:{status:'saved'|'cancelled'}};
 shareFile:{input:{name:string;mime:string;base64:string};output:{status:'shared'|'cancelled'}};
 copyText:{input:{text:string};output:unknown};
 openExternal:{input:{url:string};output:unknown};
 openConnection:{input:Record<string,never>;output:unknown};
 cancelFileOperations:{input:Record<string,never>;output:unknown};
};
let port:NativePort|undefined;
const pending=new Map<string,{method:keyof NativeMethods;resolve:(value:unknown)=>void;reject:(error:Error)=>void}>();
/** The native side additionally validates exact origin, main frame and the bundled entry path. */
export function hasAndroidHost():boolean {return typeof window!=='undefined'&&Boolean(window.ShioriAndroid);}
/** A fixed allowlist of device operations; no arbitrary native evaluation or filesystem paths. */
export async function androidRequest<K extends keyof NativeMethods>(method:K,payload:NativeMethods[K]['input']):Promise<NativeMethods[K]['output']>{
 const next=window.ShioriAndroid;if(!next)throw new Error('Android 原生接口不可用');
 if(port!==next){port=next;next.onmessage=event=>{let message:unknown;try{message=JSON.parse(event.data);}catch{return;}if(!isRecord(message)||typeof message.id!=='string')return;const request=pending.get(message.id);if(!request)return;pending.delete(message.id);if(isRecord(message.error))request.reject(new Error(typeof message.error.message==='string'?message.error.message:'设备操作失败'));else request.resolve(message.result);};}
 const id=crypto.randomUUID();
 // System pickers and the notification permission prompt can stay open indefinitely.
 // Wait for the native result or page teardown rather than timing out a user decision.
 return new Promise((resolve,reject)=>{pending.set(id,{method,resolve:resolve as (value:unknown)=>void,reject});try{next.postMessage(JSON.stringify({id,method,payload}));}catch(error){pending.delete(id);reject(error);}});
}
/** Authorization disposal invalidates an outstanding native picker as well as its JS waiter. */
export function cancelAndroidFileOperations():void {
 for(const [id,request] of pending)if(request.method==='saveFile'||request.method==='shareFile'){pending.delete(id);request.reject(new Error('资源授权已改变，文件操作已取消'));}
 // Upload selection is owned by WebChromeClient, so it has no JS save waiter.
 if(hasAndroidHost())void androidRequest('cancelFileOperations',{}).catch(()=>undefined);
}
async function filePayload(blob:Blob,name:string,isCurrent:()=>boolean){
 if(blob.size>64*1024*1024)throw new Error('文件超过 Android 保存上限（64 MiB）');
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let start=0;start<bytes.length;start+=32768)binary+=String.fromCharCode(...bytes.subarray(start,start+32768));
 if(!isCurrent())throw new Error('资源授权已改变');
 return {name,mime:blob.type.split(';')[0].trim().toLowerCase()||'application/octet-stream',base64:btoa(binary)};
}
/** Preserve the real system picker result; cancellation is never reported as a successful save. */
export async function saveAndroidFile(blob:Blob,name:string,isCurrent:()=>boolean=()=>true):Promise<{status:'saved'|'cancelled'}>{
 const payload=await filePayload(blob,name,isCurrent);
 if(!isCurrent())throw new Error('资源授权已改变');
 const result=await androidRequest('saveFile',payload);
 if(!isRecord(result)||(result.status!=='saved'&&result.status!=='cancelled'))throw new Error('Android 返回了无效的保存结果');
 return result;
}
/** Share only the already-authorized bytes; choosing an app does not prove it sent the file. */
export async function shareAndroidFile(blob:Blob,name:string,isCurrent:()=>boolean):Promise<void>{
 const payload=await filePayload(blob,name,isCurrent);
 if(!isCurrent())throw new Error('资源授权已改变');
 const result=await androidRequest('shareFile',payload);
 if(!isRecord(result)||(result.status!=='shared'&&result.status!=='cancelled'))throw new Error('Android 返回了无效的分享结果');
}
if(typeof window!=='undefined')window.addEventListener('pagehide',()=>{for(const request of pending.values())request.reject(new Error('页面已关闭，设备操作结果尚未确认'));pending.clear();});
