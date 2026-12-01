import React from "react";
import { useMemo, useRef, useState, useEffect } from "react";
import { ArrowLeft, Images, ArrowClockwise } from "@phosphor-icons/react";
import { cx, iconButtonClass, inputClass, cardClass } from "@yinfengwindy/shiori-sdk";
import { ChatSurface } from "../chat/ChatSurface";
import { ChatImageLightbox } from "../chat/ChatImageLightbox";
import { ClientHostProvider, type ClientHost } from "../platform/ClientHost";
import { RoleList } from "../roles/RoleList";
import { copyTextToClipboard } from "../shared/clipboard";
import { primaryButtonClass } from "../shared/styles";
import { useWebChat } from "./useWebChat";
import { uploadImages } from "./connection";
/** Public entry composition; the same conversation surface is rendered by Electron. */
export function WebApp() {
    const chat = useWebChat();
    const endRef = useRef<HTMLDivElement | null>(null);
    const [name, setName] = useState("我的手机");
    const [imageKey, setImageKey] = useState("");
    const [uploading, setUploading] = useState(false);
    const backToRoles = chat.back;
    const role = chat.roles.find(r => r.id === chat.roleId) ?? null;
    const images = (chat.session?.messages ?? []).flatMap((message, index) => Array.isArray(message.media) ? message.media.flatMap((item, mediaIndex) => typeof item === "string" && chat.media.get(item)?.kind === "image" ? [{ key: String(message.id ?? message.render_id ?? index) + ":" + mediaIndex, url: item }] : []) : []);
    const imageIndex = images.findIndex(image => image.key === imageKey);
    const image = images[imageIndex];
    const host = useMemo<ClientHost>(() => {
        const importImages = async (files: File[]) => { setUploading(true); try {
            return await uploadImages(chat.roleId, files, chat.media);
        }
        finally {
            setUploading(false);
        } };
        return { assetUrl: reference => chat.media.get(reference)?.url ?? reference, mediaInfo: reference => chat.media.get(reference), importImages, pickImages: () => new Promise((resolve, reject) => { const input = document.createElement("input"); input.type = "file"; input.accept = "image/*"; input.multiple = true; input.addEventListener("cancel", () => resolve([]), { once: true }); input.addEventListener("change", () => { void importImages(Array.from(input.files ?? [])).then(resolve, reject); }, { once: true }); input.click(); }), openExternal: async (url) => { window.open(url, "_blank", "noopener,noreferrer"); }, reportError: chat.setError };
    }, [chat.roleId, chat.media, chat.setError]);
    useEffect(() => { const update = () => document.documentElement.style.setProperty("--client-height", (window.visualViewport?.height ?? window.innerHeight) + "px"); update(); window.visualViewport?.addEventListener("resize", update); return () => window.visualViewport?.removeEventListener("resize", update); }, []);
    useEffect(() => { const back = () => { if (imageKey)
        setImageKey("");
    else
        backToRoles(); }; window.addEventListener("popstate", back); return () => window.removeEventListener("popstate", back); }, [imageKey, backToRoles]);
    const openImage = (key: string) => { history.pushState(null, "", location.href); setImageKey(key); };
    return <ClientHostProvider host={host}><main className="client-app bg-gradient-app text-ink">
  {chat.error ? <div className="client-notice bg-danger-soft text-danger-text" role="alert">{chat.error}<button type="button" className={iconButtonClass} aria-label="重新连接" onClick={() => void chat.connect()}><ArrowClockwise /></button></div> : null}
  {chat.status === "pairing" ? <form className={cx(cardClass, "m-auto grid w-full max-w-sm gap-4 p-6")} onSubmit={e => { e.preventDefault(); void chat.pair(name); }}><h1 className="font-display text-title">连接 Shiori</h1>{chat.pairToken ? <><label className="grid gap-2">设备名称<input className={inputClass} value={name} onChange={e => setName(e.target.value)} maxLength={80}/></label><button className={primaryButtonClass} type="submit">配对</button></> : <p>请用电脑端生成的二维码配对</p>}</form> :
            chat.status === "connecting" ? <div role="status" className="m-auto">正在连接…</div> :
                <div className={cx("client-workspace", chat.roleId && "client-chat-open")}>
   <aside className="client-roles border-line-soft"><header className="flex items-center justify-between p-4"><h1 className="font-display text-title">Shiori</h1><button className={iconButtonClass} type="button" aria-label="重新连接" onClick={() => void chat.connect()}><ArrowClockwise /></button></header><div className="grid content-start gap-2 overflow-auto p-3"><RoleList roles={chat.roles} activeRoleId={chat.roleId} unreadCounts={{}} bridgeReady={chat.status === "ready"} now={new Date()} onOpenRole={id => { history.pushState(null, "", location.href); void chat.openRole(id); }} renderAvatar={r => { const avatar = chat.roles.find(v => v.id === r.id)?.avatar_abs; return avatar ? <img src={avatar} alt="" className="h-8 w-8 rounded-full object-cover"/> : <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-soft">{r.name.slice(0, 1)}</span>; }}/>{!chat.roles.length && chat.status === "ready" ? <p className="p-4 text-ink-muted">还没有角色</p> : null}</div></aside>
   <section className="client-chat min-h-0 min-w-0">{role ? <><nav className="client-toolbar flex items-center gap-2 border-b border-line-soft px-3 py-2"><button type="button" className={iconButtonClass} aria-label="返回角色列表" onClick={() => chat.back()}><ArrowLeft /></button><span className="flex-1 text-ink-muted">{chat.status === "offline" ? "连接已断开" : uploading ? "正在上传图片…" : ""}</span><button type="button" className={iconButtonClass} aria-label="查看聊天图片" disabled={!images.length} onClick={() => openImage(images.at(-1)!.key)}><Images /></button></nav><ChatSurface activeRole={role} activeRoleId={chat.instanceId + ":" + chat.roleId} activeSession={chat.session} bridgeReady={chat.status === "ready" && !uploading} chatLatestImagePath="" chatLatestImagePosition={0} chatLatestImageSidebarAnimating={false} chatLatestImageSidebarResizing={false} chatLatestImageSidebarCollapsed chatLatestImageSidebarCount={images.length} chatLatestImageSidebarWidth={0} currentMood="" moodIllustrationUrl="" moodUpdatedAt="" roleSelfView="" conversationEndRef={endRef} headerTitle={role.name} highlightedMessageKey="" sending={chat.sending} cancelling={false} visibleIllustrationUrl={role.background} windowVisible onBeginChatLatestImageSidebarResize={() => { }} onGoToNextChatImage={() => { }} onGoToPreviousChatImage={() => { }} onOpenChatImageLightbox={() => openImage(images.at(-1)?.key ?? "")} onOpenChatImagePreview={({ historyKey }) => openImage(historyKey)} onOpenRoleDetail={() => { }} onJumpToMessage={key => document.querySelector<HTMLElement>('[data-message-key="' + CSS.escape(key) + '"]')?.scrollIntoView({ block: "center" })} onBeginAttachmentDrag={() => { }} onCopyMessage={text => void copyTextToClipboard(text).catch(e => chat.setError(String(e)))} onSendMessage={chat.send} onCancelChat={() => void chat.cancel()} onLoadOlderMessages={chat.loadOlder} onToggleChatLatestImageSidebar={() => openImage(images.at(-1)?.key ?? "")}/></> : <div className="grid h-full place-items-center text-ink-muted">选择一个角色</div>}</section>
  </div>}
  <ChatImageLightbox open={Boolean(image)} imagePath={image?.url ?? ""} canAddToAssetLibrary={false} addingToAssetLibrary={false} canGoToNext={imageIndex < images.length - 1} canGoToPrevious={imageIndex > 0} canLocateMessage={false} onAddToAssetLibrary={() => { }} onClose={() => setImageKey("")} onGoToNext={() => setImageKey(images[imageIndex + 1]!.key)} onGoToPrevious={() => setImageKey(images[imageIndex - 1]!.key)} onLocateMessage={() => { }}/>
 </main></ClientHostProvider>;
}
