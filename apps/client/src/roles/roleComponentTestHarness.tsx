import React from "react";
import type {ReactNode} from "react";
import {mountTestComponent as mount} from "@yinfengwindy/shiori-sdk/testing";
import {ClientHostProvider,type ClientHost} from "../platform/ClientHost";
import {ClientApplicationProvider} from "../application/ClientApplication";
import {ClientNavigationProvider,useClientNavigation} from "../navigation/ClientNavigation";
import {roleHarness} from "./roleTestHarness";
/** Actual provider boundary used by migrated role-component checks. */
export function roleTestProviders(children:ReactNode) {
 const services=roleHarness().services;
 const host:ClientHost={assetUrl:reference=>`asset://${reference}`,mediaInfo:()=>undefined,subscribeResources:()=>()=>{},resourceSnapshot:()=>0,filePolicy:async()=>{throw new Error("not selected");},selectFiles:async()=>[],importFiles:async()=>[],prepareFile:async()=>{throw new Error("not selected");},releaseSelection(){},registerAttachment(){},discardAttachments:async()=>{},describeAttachments:async()=>{},saveResource:async()=>({status:"saved"}),openResource:async()=>{},openExternal:async()=>{},reportError(){}};
 return <ClientHostProvider host={host}><ClientApplicationProvider services={services}><Navigation>{children}</Navigation></ClientApplicationProvider></ClientHostProvider>;
}
function Navigation({children}:{children:ReactNode}) {const navigation=useClientNavigation({lifetime:"fixture",editor:null});return <ClientNavigationProvider navigation={navigation}>{children}</ClientNavigationProvider>;}
/** Preserve providers on rerenders; original DOM harness owns teardown. */
export async function mountRoleComponent(element:ReactNode,options?:Parameters<typeof mount>[1]) {
 const view=await mount(roleTestProviders(element),options);
 return {...view,render:(next:ReactNode)=>view.render(roleTestProviders(next))};
}
