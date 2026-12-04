import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useClientApplication } from "../application/ClientApplication";
import { ReadError, ReadStatusLine } from "../shared/feedback/ReadStatus";
import { MemoryDocumentView } from "./MemoryDocumentView";
import type { MemoryTab, RoleMemoryDocumentsPayload } from "./memoryDocuments";
import { MemoryNav } from "./MemoryNav";
import { memoryReadKey, readMemoryDocuments, type MemoryReadContext } from "./memoryReads";
import { MemoryTimeline } from "./MemoryTimeline";
import { useScopedRead } from "../shared/useScopedRead";
import { createMemoryProviderController } from "./memoryProviderController";
/** Fixed public memory host page, independent of a Windows plugin roster. */
export function RoleMemoryPage({ roleId }: { roleId: string }) {
 const services = useClientApplication(), owner = useMemo(() => createMemoryProviderController(services), [services]);
 const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
 useEffect(() => { void owner.refresh(); return () => owner.dispose(); }, [owner]);
 if (!state.connected) return <ReadStatusLine text="连接已断开" />;
 if (state.error) return <ReadError error={state.error} onRetry={() => { void owner.refresh(); }} />;
 const provider = state.provider;
 if (!provider) return <ReadStatusLine text="加载中…" />;
 if (provider.status !== "ready" || !provider.provider_revision) return provider.status === "disabled" ? <ReadStatusLine text="记忆服务未启用" /> : <ReadError error={provider.error || "记忆服务不支持当前读取接口"} onRetry={() => { void owner.refresh(); }} />;
 const context: MemoryReadContext = { request: services.request, roleId, providerRevision: provider.provider_revision, lifetime: state.lifetime, refreshKey: state.refreshKey };
 return <MemoryWorkspace key={JSON.stringify([roleId, state.lifetime, provider.provider_revision])} context={context} onRefresh={() => { void owner.refresh(); }} />;
}
function MemoryWorkspace({ context, onRefresh }: { context: MemoryReadContext; onRefresh(): void }) {
 const [tab, setTab] = useState<MemoryTab>("timeline"), key = memoryReadKey(context, "documents");
 const documents = useScopedRead<RoleMemoryDocumentsPayload>({ scope: key, key, read: () => readMemoryDocuments(context) });
 return <section className="grid gap-4" aria-label="角色记忆" data-testid="role-memory-panel"><MemoryNav tab={tab} onTab={setTab} onRefresh={onRefresh} /><div role="tabpanel">{tab === "timeline" ? <MemoryTimeline context={context} /> : <MemoryDocumentView name={tab} documents={documents} />}</div></section>;
}
