import React from "react";
import type {ReactNode} from "react";
import {mountTestComponent as mount} from "@yinfengwindy/shiori-sdk/testing";
import {ClientHostProvider,type ClientHost} from "../platform/ClientHost";
import {ClientApplicationProvider,type ClientApplicationServices} from "../application/ClientApplication";
import {ClientNavigationProvider,useClientNavigation} from "../navigation/ClientNavigation";
import {roleHarness} from "./roleTestHarness";
import {SettingsControllerProvider} from "../settings/SettingsContext";
import {useSettingsPageController} from "../settings/useSettingsPageController";
/** Actual provider boundary used by migrated role-component checks. */
export function roleTestProviders(children:ReactNode) {
 const services=roleHarness().services;
 const host:ClientHost={assetUrl:reference=>`asset://${reference}`,mediaInfo:()=>undefined,subscribeResources:()=>()=>{},resourceSnapshot:()=>0,filePolicy:async()=>{throw new Error("not selected");},selectFiles:async()=>[],importFiles:async()=>[],prepareFile:async()=>{throw new Error("not selected");},releaseSelection(){},registerAttachment(){},discardAttachments:async()=>{},describeAttachments:async()=>{},saveResource:async()=>({status:"saved"}),openResource:async()=>{},openExternal:async()=>{},reportError(){}};
 return <ClientHostProvider host={host}><ClientApplicationProvider services={services}><Settings services={services}><Navigation>{children}</Navigation></Settings></ClientApplicationProvider></ClientHostProvider>;
}
function Settings({services,children}:{services:ClientApplicationServices;children:ReactNode}) {
 const controller=useSettingsPageController({services,lifetime:"fixture",ready:false,activate:false});
 return <SettingsControllerProvider controller={controller}>{children}</SettingsControllerProvider>;
}
function Navigation({children}:{children:ReactNode}) {const navigation=useClientNavigation({lifetime:"fixture",editorSources:[]});return <ClientNavigationProvider navigation={navigation}>{children}</ClientNavigationProvider>;}
/** Preserve providers on rerenders; original DOM harness owns teardown. */
export async function mountRoleComponent(element:ReactNode,options?:Parameters<typeof mount>[1]) {
 const view=await mount(roleTestProviders(element),options);
 return {...view,render:(next:ReactNode)=>view.render(roleTestProviders(next))};
}
