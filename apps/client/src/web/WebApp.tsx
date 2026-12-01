import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Images, ArrowClockwise } from "@phosphor-icons/react";
import { cx, iconButtonClass, inputClass, cardClass, useLatestRef } from "@yinfengwindy/shiori-sdk";
import { ChatSurface } from "../chat/ChatSurface";
import { ChatImageLightbox } from "../chat/ChatImageLightbox";
import { collectChatImageHistoryFromMessages, findChatImageHistoryIndex } from "../chat/chatImageHistory";
import { ClientHostProvider, type ClientHost } from "../platform/ClientHost";
import { RoleList } from "../roles/RoleList";
import { copyTextToClipboard } from "../shared/clipboard";
import { primaryButtonClass } from "../shared/styles";
import { useWebChat } from "./useWebChat";
import { useWebMessageNavigation } from "./useWebMessageNavigation";
import { discardUploads, uploadImages } from "./connection";

type NavigationState = { shioriClient: true; roleId: string; imageKey: string; overlay?: string };

function navigationState(): NavigationState | null {
  const state: unknown = history.state;
  if (!state || typeof state !== "object" || !("shioriClient" in state) || state.shioriClient !== true
    || !("roleId" in state) || typeof state.roleId !== "string"
    || !("imageKey" in state) || typeof state.imageKey !== "string") return null;
  return { shioriClient: true, roleId: state.roleId, imageKey: state.imageKey,
    ...("overlay" in state && typeof state.overlay === "string" ? { overlay: state.overlay } : {}) };
}

function chooseImages(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.addEventListener("change", () => resolve(Array.from(input.files ?? [])), { once: true });
    input.click();
  });
}

/** Public shell: shared chat owns its rendering; browser history owns navigation. */
export function WebApp() {
  const chat = useWebChat();
  const chatRef = useLatestRef(chat);
  const endRef = useRef<HTMLDivElement | null>(null);
  const overlays = useRef(new Map<string, () => void>());
  const [name, setName] = useState("我的手机");
  const [imageKey, setImageKey] = useState("");
  const [pairing, setPairing] = useState(false);
  const role = chat.roles.find(item => item.id === chat.roleId) ?? null;
  const images = collectChatImageHistoryFromMessages(
    chat.session?.messages ?? [],
    reference => chat.media.get(reference)?.kind === "image",
  );
  // The accepted message can replace an optimistic row while its image is open.
  const imageIndex = imageKey ? findChatImageHistoryIndex(images, imageKey) : -1;
  const image = images[imageIndex];
  // The authenticated hook supplies the device namespace after session discovery.
  const draftScope = chat.draftScope;
  const scopeRef = useLatestRef(draftScope);
  const { highlightedMessageKey, jumpToMessage, onMessageNavigationTargetMounted } =
    useWebMessageNavigation(draftScope, chat.roleId, chat.session);

  const host = useMemo<ClientHost>(() => ({
    draftScope,
    enterToSend: false,
    assetUrl: reference => chat.media.get(reference)?.url ?? reference,
    mediaInfo: reference => chat.media.get(reference),
    pickImages: async () => uploadImages(chat.roleId, await chooseImages(), chat.media),
    importImages: files => uploadImages(chat.roleId, files, chat.media),
    selectImages: chooseImages,
    prepareImage: async (file, signal) => {
      if (signal.aborted) throw new DOMException("上传已取消", "AbortError");
      const references = await uploadImages(chat.roleId, [file], chat.media, signal);
      return references[0]!;
    },
    discardImages: discardUploads,
    isAuthorized: () => scopeRef.current === draftScope && chatRef.current.status !== "pairing",
    refreshMedia: () => chatRef.current.refreshSession(),
    registerOverlay: dismiss => {
      const id = crypto.randomUUID();
      overlays.current.set(id, dismiss);
      const state = navigationState() ?? { shioriClient: true, roleId: chat.roleId, imageKey: "" };
      history.pushState({ ...state, overlay: id }, "", location.href);
      return () => {
        overlays.current.delete(id);
        if (navigationState()?.overlay === id) history.back();
      };
    },
    openExternal: async url => { window.open(url, "_blank", "noopener,noreferrer"); },
    reportError: chat.setError,
  }), [chat.roleId, chat.media, chat.setError, chatRef, draftScope, overlays, scopeRef]);

  useEffect(() => {
    const update = () => document.documentElement.style.setProperty(
      "--client-height", (window.visualViewport?.height ?? window.innerHeight) + "px",
    );
    update();
    window.visualViewport?.addEventListener("resize", update);
    return () => window.visualViewport?.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    history.replaceState({ shioriClient: true, roleId: "", imageKey: "" }, "", location.href);
    const restore = () => {
      const state = navigationState();
      for (const [id, dismiss] of overlays.current) {
        if (id !== state?.overlay) { overlays.current.delete(id); dismiss(); }
      }
      setImageKey(state?.imageKey ?? "");
      const current = chatRef.current;
      if (!state?.roleId) current.back();
      else if (current.roleId !== state.roleId) void current.openRole(state.roleId);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [chatRef, overlays]);

  function openRole(id: string) {
    const state: NavigationState = { shioriClient: true, roleId: id, imageKey: "" };
    if (chat.roleId) history.replaceState(state, "", location.href);
    else history.pushState(state, "", location.href);
    setImageKey("");
    void chat.openRole(id);
  }
  function backToRoles() {
    if (navigationState()?.roleId) history.back();
    else chat.back();
  }
  function openImage(key: string) {
    if (!key) return;
    const state: NavigationState = { shioriClient: true, roleId: chat.roleId, imageKey: key };
    if (navigationState()?.imageKey) history.replaceState(state, "", location.href);
    else history.pushState(state, "", location.href);
    setImageKey(key);
  }
  function closeImage() {
    if (navigationState()?.imageKey) history.back();
    else setImageKey("");
  }
  async function pair() {
    if (pairing) return;
    setPairing(true);
    try { await chat.pair(name); } finally { setPairing(false); }
  }

  return (
    <ClientHostProvider host={host}>
      <main className="client-app bg-gradient-app text-ink">
        {chat.error ? (
          <div className="client-notice bg-danger-soft text-danger-text" role="alert">
            <span>{chat.error}</span>
            <button type="button" className={iconButtonClass} aria-label="重新连接" onClick={() => void chat.connect()}>
              <ArrowClockwise />
            </button>
          </div>
        ) : null}
        {chat.status === "pairing" ? (
          <form className={cx(cardClass, "m-auto grid w-full max-w-sm gap-4 p-6")}
            onSubmit={event => { event.preventDefault(); void pair(); }}>
            <h1 className="font-display text-title">连接 Shiori</h1>
            {chat.pairToken ? (
              <>
                <label className="grid gap-2">设备名称
                  <input className={inputClass} value={name} onChange={event => setName(event.target.value)} maxLength={80} required />
                </label>
                <button className={primaryButtonClass} type="submit" disabled={pairing}>
                  {pairing ? "正在配对…" : "配对"}
                </button>
              </>
            ) : <p>请用电脑端生成的二维码配对</p>}
          </form>
        ) : chat.status === "connecting" && !chat.roles.length ? (
          <div role="status" className="m-auto">正在连接…</div>
        ) : (
          <div className={cx("client-workspace", chat.roleId && "client-chat-open")}>
            <aside className="client-roles border-line-soft">
              <header className="flex items-center justify-between p-4">
                <h1 className="font-display text-title">Shiori</h1>
                <button className={iconButtonClass} type="button" aria-label="重新连接" onClick={() => void chat.connect()}><ArrowClockwise /></button>
              </header>
              <div className="grid content-start gap-2 overflow-auto p-3">
                <RoleList roles={chat.roles} activeRoleId={chat.roleId} unreadCounts={chat.unreadCounts} bridgeReady={chat.status === "ready"}
                  now={new Date()} onOpenRole={openRole} renderAvatar={item => {
                    const avatar = chat.roles.find(value => value.id === item.id)?.avatar_abs;
                    return avatar
                      ? <img src={avatar} alt="" className="h-8 w-8 rounded-full object-cover" />
                      : <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-soft">{item.name.slice(0, 1)}</span>;
                  }} />
                {!chat.roles.length && chat.status === "ready" ? <p className="p-4 text-ink-muted">还没有角色</p> : null}
              </div>
            </aside>
            <section className="client-chat min-h-0 min-w-0">
              {role ? (
                <>
                  <nav className="client-toolbar flex items-center gap-2 border-b border-line-soft px-3 py-2">
                    <button type="button" className={iconButtonClass} aria-label="返回角色列表" onClick={backToRoles}><ArrowLeft /></button>
                    <span className="flex-1 text-ink-muted" role="status">{chat.status === "offline" ? "连接已断开" : chat.status === "connecting" ? "正在连接…" : ""}</span>
                    <button type="button" className={iconButtonClass} aria-label="查看聊天图片" disabled={!images.length}
                      onClick={() => openImage(images.at(-1)!.historyKey)}><Images /></button>
                  </nav>
                  <ChatSurface
                    activeRole={role} activeRoleId={chat.roleId} activeSession={chat.session}
                    bridgeReady={chat.status === "ready"} conversationEndRef={endRef} headerTitle={role.name}
                    highlightedMessageKey={highlightedMessageKey} sending={chat.sending} cancelling={chat.cancelling}
                    onMessageNavigationTargetMounted={onMessageNavigationTargetMounted}
                    visibleIllustrationUrl={role.chat_background_abs ?? ""} windowVisible
                    chatLatestImagePath="" chatLatestImagePosition={0} chatLatestImageSidebarAnimating={false}
                    chatLatestImageSidebarResizing={false} chatLatestImageSidebarCollapsed
                    chatLatestImageSidebarCount={images.length} chatLatestImageSidebarWidth={0}
                    currentMood="" moodIllustrationUrl="" moodUpdatedAt="" roleSelfView=""
                    onBeginChatLatestImageSidebarResize={() => {}}
                    onGoToNextChatImage={() => {}} onGoToPreviousChatImage={() => {}}
                    onOpenChatImageLightbox={() => openImage(images.at(-1)?.historyKey ?? "")}
                    onOpenChatImagePreview={({ historyKey }) => openImage(historyKey)}
                    onJumpToMessage={jumpToMessage} onBeginAttachmentDrag={() => {}}
                    onCopyMessage={text => void copyTextToClipboard(text).catch(error => chat.setError(String(error)))}
                    onSendMessage={chat.send} onCancelChat={() => void chat.cancel()} onLoadOlderMessages={chat.loadOlder}
                    onRetryFailedTurn={errorKey => void chat.retry(errorKey)}
                    onToggleChatLatestImageSidebar={() => openImage(images.at(-1)?.historyKey ?? "")}
                  />
                </>
              ) : <div className="grid h-full place-items-center text-ink-muted">选择一个角色</div>}
            </section>
          </div>
        )}
        <ChatImageLightbox
          open={Boolean(image)} imagePath={image?.path ?? ""} canAddToAssetLibrary={false} addingToAssetLibrary={false}
          canGoToNext={imageIndex >= 0 && imageIndex < images.length - 1} canGoToPrevious={imageIndex > 0}
          canLocateMessage={Boolean(image)} onClose={closeImage}
          onGoToNext={() => openImage(images[imageIndex + 1]!.historyKey)}
          onGoToPrevious={() => openImage(images[imageIndex - 1]!.historyKey)}
          onLocateMessage={() => { closeImage(); if (image) jumpToMessage(image.messageId); }}
        />
      </main>
    </ClientHostProvider>
  );
}
