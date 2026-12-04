import type { ClientMediaItem } from "../../../../client/src/api/responses.generated";
import { desktopClientHost, desktopResources } from "../client/desktopClientHost";
/// <reference types="node" />

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { useLayoutEffect, useState, type ReactNode } from "react";
import { createChatContextOwner } from "../../../../client/src/chat/chatContextOwner";
import { ClientApplicationProvider, useClientApplication } from "../../../../client/src/application/ClientApplication";
import { useRoleTasksController } from "../../../../client/src/tasks/useRoleTasks";
import { usePhoneWorkspace } from "../../../../client/src/phone/usePhoneWorkspace";
import { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { createDesktopClientApi } from "../client/desktopClientApi";
import { TestClientNavigation } from "../shared/testing/clientNavigation";
import type { ClientRole } from "../../../../client/src/api/responses.generated";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ChatSurface } from "./ChatSurface";
import { affectionUiRegistry } from "../plugins/affectionUiRegistry";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "../plugins/pluginEnabledStateStore";
import type { RoleRecord, SessionPayload } from "@yinfengwindy/shiori-sdk";


function mediaResource(name: string, index = 0, kind: "image" | "file" = "image"): ClientMediaItem {
  const resource: ClientMediaItem = { id: `resource-${index}-${kind}`, index, name, kind, version: "1", mime_type: kind === "image" ? "image/png" : "text/markdown",
    availability: "available", source_id: null, size_bytes: 10, url: `shiori-asset://resource/opaque-${index}-${kind}` };
  desktopResources.register(resource);
  return resource;
}

function createRole(overrides: Partial<RoleRecord> = {}): ClientRole {
  return {
    background: "", memory_init_state: {}, plugin_state: {},
    profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
    id: overrides.id ?? "mira",
    name: overrides.name ?? "Mira",
    description: overrides.description ?? "",
    system_prompt: overrides.system_prompt ?? "",
    runtime_config: overrides.runtime_config ?? {},
    avatar: overrides.avatar ?? "roles/assets/mira/avatar.png",
    avatar_abs: overrides.avatar_abs ?? "D:\\avatars\\mira.png",
    chat_background: overrides.chat_background ?? null,
    chat_background_abs: overrides.chat_background_abs ?? null,
    illustrations: overrides.illustrations ?? [],
    illustrations_abs: overrides.illustrations_abs ?? [],
    asset_categories: [{ id: "default", name: "默认", allow_role_send: false }],
    asset_category_bindings: {},
    created_at: overrides.created_at ?? "2026-07-03T12:00:00+08:00",
    updated_at: overrides.updated_at ?? "2026-07-03T12:00:00+08:00",
  };
}

function createSession(): SessionPayload {
  return {
    key: "role:mira",
    created_at: "2026-07-03T12:00:00+08:00",
    updated_at: "2026-07-03T12:00:00+08:00",
    last_consolidated: 0,
    metadata: {},
    messages: [],
  };
}

function ConversationFixture({ role, roleId, session, children }: { role: ClientRole | null; roleId: string; session: SessionPayload | null; children: ReactNode }) {
  const [services] = useState(() => {
    const request = createDesktopClientApi().request;
    const values = new Map<string, string>();
    const storage: Storage = { get length() { return values.size; }, clear: () => values.clear(),
      getItem: key => values.get(key) ?? null, key: index => [...values.keys()][index] ?? null,
      removeItem: key => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); } };
    const sessions = createClientSessionStore({ request, scope: () => "desktop-test", storage });
    sessions.setRoles(role ? [role] : []);
    sessions.updateSession(roleId, () => session);
    return { context: createChatContextOwner({ request, sessions }), request, sessions, subscribeEvents: sessions.subscribeEvents, resources: desktopResources };
  });
  useLayoutEffect(() => {
    services.context.start();
    let current = true;
    // Real startup establishes identity before publishing its loaded role/session.
    void services.sessions.identify().then(identified => {
      if (!current || !identified) return;
      services.sessions.setRoles(role ? [role] : []);
      services.sessions.updateSession(roleId, () => session);
    });
    return () => { current = false; services.context.dispose(); };
  }, [services, role, roleId, session]);
  return <ClientApplicationProvider services={services}><ClientHostProvider host={desktopClientHost}>
    <TestClientNavigation>{children}</TestClientNavigation>
  </ClientHostProvider></ClientApplicationProvider>;
}

function renderChatSurface(
  activeRole: ClientRole | null,
  activeRoleId: string,
  options: Parameters<typeof chatSurfaceElement>[2] = {},
): string {
  return renderToStaticMarkup(chatSurfaceElement(activeRole, activeRoleId, options));
}

function TestChatSurface(props: Omit<React.ComponentProps<typeof ChatSurface>, "tasksOwner" | "phoneOwner" | "phoneOpen" | "retainedPhonePeers" | "onTogglePhone" | "onPhoneClosed">) {
  const owner = useRoleTasksController(useClientApplication());
  const phoneOwner = usePhoneWorkspace(useClientApplication(), true);
  return <ChatSurface {...props} tasksOwner={owner} phoneOwner={phoneOwner} phoneOpen={false} retainedPhonePeers={() => []} onTogglePhone={() => {}} onPhoneClosed={() => {}} />;
}

function chatSurfaceElement(
  activeRole: ClientRole | null,
  activeRoleId: string,
  options: {
    activeSession?: SessionPayload | null;
    currentMood?: string;
    moodIllustrationUrl?: string;
    roleSelfView?: string;
    chatLatestImageSidebarCollapsed?: boolean;
    windowVisible?: boolean;
    chatLatestImageSidebarCount?: number;
    onToggleChatLatestImageSidebar?: () => void;
  } = {},
) {
  return (
    <ConversationFixture role={activeRole} roleId={activeRoleId} session={options.activeSession === undefined ? createSession() : options.activeSession}><TestChatSurface
      chatImagesLoading={false} onOpenModelSettings={() => undefined}
      activeRoleId={activeRoleId}
      bridgeReady
      chatLatestImagePath=""
      chatLatestImagePosition={0}
      chatLatestImageSidebarAnimating={false}
      chatLatestImageSidebarResizing={false}
      chatLatestImageSidebarCollapsed={options.chatLatestImageSidebarCollapsed ?? true}
      chatLatestImageSidebarCount={options.chatLatestImageSidebarCount ?? (options.chatLatestImageSidebarCollapsed === false ? 1 : 0)}
      chatLatestImageSidebarWidth={320}
      currentMood={options.currentMood ?? ""}
      moodIllustrationUrl={options.moodIllustrationUrl ?? ""}
      moodUpdatedAt=""
      roleSelfView={options.roleSelfView ?? "我最近会不自觉地想起你。"}
      conversationEndRef={React.createRef<HTMLDivElement>()}
      headerTitle={activeRole?.name ?? "Mira"}
      highlightedMessageKey=""
      visibleIllustrationUrl=""
      windowVisible={options.windowVisible ?? true}
      onBeginChatLatestImageSidebarResize={() => undefined}
      onGoToNextChatImage={() => undefined}
      onGoToPreviousChatImage={() => undefined}
      onOpenChatImageLightbox={() => undefined}
      onOpenChatImagePreview={() => undefined}
      onOpenRoleDetail={() => undefined}
      onJumpToMessage={() => undefined}
      onBeginAttachmentDrag={() => undefined}
      onCopyMessage={() => undefined}
      onToggleChatLatestImageSidebar={options.onToggleChatLatestImageSidebar ?? (() => undefined)}
    /></ConversationFixture>
  );
}

describe("ChatSurface", () => {
  // A loaded roster: mounts read the enabled state without a bridge round-trip.
  beforeEach(() => setPluginEnabledSnapshot([]));
  afterEach(() => resetPluginEnabledStateForTests());

  it("restores text, picked attachments and an actual quoted message after role changes, loading and page unmount", async () => {
    const role = createRole({ id: "surface-draft" });
    const session = { ...createSession(), key: "role:surface-draft", messages: [{ id: "quoted-message", role: "assistant", content: "要引用的消息" }] };
    const otherRole = createRole({ id: "surface-other" });
    const desktop = {
      invoke: async ({ method }: { method: string }) => ({ id: "test", type: "response", method, error: null,
        payload: method === "files.policy" ? { purpose: "chat", extensions: ["png"], mime_types: ["image/png"], max_file_bytes: 1024, max_count: 8, max_image_pixels: 40000000 }
          : method === "roles.modelOptions" ? { registrations: [] } : { roles: [role, otherRole] } }),
      readSettings: async () => ({ formData: { models: { registrations: [] } } }),
      localAssetUrl: (path: string) => `shiori-asset://local/${path}`,
      onEvent: () => () => undefined,
      clientFiles: {
        select: async () => [{ id: "selected", name: "surface.png", size: 10, mime_type: "image/png", previewUrl: null }],
        prepare: async () => ({ attachment_id: "prepared", purpose: "chat", expires_at: "later", resource: mediaResource("surface.png") }),
        release: async () => {},
      },
    };
    const element = () => chatSurfaceElement(role, role.id, { activeSession: session });
    const view = await mountTestComponent(element(), { windowGlobals: { miraDesktop: desktop } });
    try {
      await changeInputValue(view.container.querySelector("textarea")!, "完整草稿");
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click(); });
      await act(async () => { view.container.querySelector('[data-message-key="quoted-message"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[data-testid="message-context-menu-quote"]')!.click(); });
      assert.ok(view.container.querySelector('[aria-label="取消引用"]'));
      // The old session can still be present during a role switch; it cannot own the new draft.
      await view.render(chatSurfaceElement(otherRole, otherRole.id, { activeSession: session }));
      assert.equal(view.container.querySelector("textarea")!.value, "");
      assert.equal(view.container.querySelector('[aria-label="取消引用"]'), null);
      await changeInputValue(view.container.querySelector("textarea")!, "另一角色");
      await view.render(chatSurfaceElement(role, role.id, { activeSession: null }));
      assert.equal(view.container.querySelector("textarea")!.value, "完整草稿");
      await view.render(null);
      await view.render(element());
      assert.equal(view.container.querySelector("textarea")!.value, "完整草稿");
      assert.equal(view.container.querySelectorAll('[data-testid="composer-attachments"] img').length, 1);
      assert.match(view.container.querySelector('[aria-label="跳转到引用来源消息"]')!.textContent ?? "", /要引用的消息/);
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="取消引用"]')!.click(); });
      await view.render(null);
      await view.render(element());
      assert.equal(view.container.querySelector('[aria-label="取消引用"]'), null);
    } finally { await view.cleanup(); }
  });

  it("treats a suggestion as a single edit and does not replay it when returning to the page", async () => {
    const role = createRole({ id: "suggestion-draft" });
    const session = { ...createSession(), key: "role:suggestion-draft" };
    const element = () => chatSurfaceElement(role, role.id, { activeSession: session });
    const view = await mountTestComponent(element(), { windowGlobals: { miraDesktop: {
      invoke: async ({ method }: { method: string }) => ({ payload: method === "roles.modelOptions" ? { registrations: [] } : { roles: [role] }, error: null }),
      readSettings: async () => ({ formData: { models: { registrations: [] } } }),
      localAssetUrl: (path: string) => `shiori-asset://local/${path}`, onEvent: () => () => undefined,
    } } });
    try {
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[data-testid="chat-empty-state"] button')!.click(); });
      assert.equal(view.container.querySelector("textarea")!.value, "你好呀～");
      await changeInputValue(view.container.querySelector("textarea")!, "自己修改的内容");
      await view.render(null);
      await view.render(element());
      assert.equal(view.container.querySelector("textarea")!.value, "自己修改的内容");
    } finally { await view.cleanup(); }
  });
  it("renders the header avatar as a role-detail button when an active role is present", () => {
    const markup = renderChatSurface(createRole(), "mira");

    assert.match(markup, /data-testid="chat-header-avatar-button"/);
    assert.match(markup, /aria-label="查看角色 Mira 详情"/);
  });

  it("keeps the header avatar non-interactive when there is no active role", () => {
    const markup = renderChatSurface(null, "");

    assert.doesNotMatch(markup, /data-testid="chat-header-avatar-button"/);
    assert.doesNotMatch(markup, /aria-label="查看角色 .* 详情"/);
  });

  it("renders sent text attachments as compact file pills", () => {
    const session = createSession();
    session.messages = [
      {
        role: "assistant",
        content: "给你文件",
        ...{ media_items: [mediaResource("yinfeng-chat-history.md", 0, "file")] },
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, />yinfeng-chat-history\.md</);
    assert.doesNotMatch(markup, />附件</);
  });

  it("renders assistant media after and outside the text message bubble", () => {
    const session = createSession();
    session.messages = [
      {
        role: "assistant",
        content: "先看文字",
        ...{ media_items: [mediaResource("reaction.png", 0, "image")] },
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, /先看文字[\s\S]*data-message-media="separate"/);
    assert.doesNotMatch(markup, /data-message-media="separate"[\s\S]*先看文字/);
  });

  it("renders assistant bubbles without per-message backdrop filters", () => {
    const session = createSession();
    session.messages = [{ role: "assistant", content: "保持半透明观感" }];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });
    const bubbleClass = markup.match(/class="([^"]*message-bubble[^"]*)"/)?.[1];

    assert.ok(bubbleClass);
    assert.match(bubbleClass, /bg-white\/80/);
    assert.doesNotMatch(bubbleClass, /backdrop-blur/);
  });

  it("preserves the full image inside the message attachment frame", () => {
    const session = createSession();
    session.messages = [
      {
        role: "assistant",
        content: "看这张图",
        ...{ media_items: [mediaResource("portrait.png", 0, "image")] },
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, /<img class="block object-contain"[^>]*alt="message attachment"/);
    assert.match(markup, /class="block w-fit max-w-full[^"]*cursor-grab/);
  });

  it("renders persisted reply previews inside message bubbles", () => {
    const session = createSession();
    session.messages = [
      {
        role: "user",
        content: "继续",
        metadata: {
          reply_to_message_id: "message-1",
          reply_to_sender: "Mira",
          reply_to_content: "她停顿了一下，然后把声音放轻。",
        },
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, />Mira</);
    assert.match(markup, />她停顿了一下，然后把声音放轻。</);
    assert.match(markup, />继续</);
    assert.match(markup, /aria-label="跳转到被引用消息"/);
  });

  it("keeps DOM lookup keys pinned to persisted message ids even when render ids exist", () => {
    const session = createSession();
    session.messages = [
      {
        id: "message-1",
        render_id: "local:user:1",
        role: "user",
        content: "继续",
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, /data-message-key="message-1"/);
  });

  it("keeps message rows on a fixed-width track so long content does not shift the whole row", () => {
    const session = createSession();
    session.messages = [
      {
        role: "assistant",
        content: "这是一条很长很长的消息，用来确认消息行本身不会跟着气泡内容宽度一起伸缩。",
      },
      {
        role: "user",
        content: "我这边也来一条很长的消息，确认右侧气泡仍然只是在固定轨道里对齐。",
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, /class="group w-full rounded-md"/);
    assert.match(markup, /message-row flex w-full items-start gap-3/);
    assert.match(markup, /message-body flex min-w-0 w-full max-w-\[82%\] flex-col text-sm leading-6 text-ink/);
    assert.match(markup, /ml-auto items-end/);
  });

  it("renders only the recent chat window first without a manual older-message control", () => {
    const session = createSession();
    session.messages = Array.from({ length: 220 }, (_value, index) => ({
      id: `message-${index + 1}`,
      role: index % 2 === 0 ? "assistant" : "user",
      content: `message-${index + 1}`,
    }));

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.doesNotMatch(markup, />更早消息/);
    assert.doesNotMatch(markup, /data-message-key="message-1"/);
    assert.match(markup, /data-message-key="message-220"/);
  });

  it("marks sent attachments as draggable so they can be dragged out of the desktop app", () => {
    const session = createSession();
    session.messages = [
      {
        role: "assistant",
        content: "",
        ...{ media_items: [mediaResource("scene.png"), mediaResource("notes.md", 1, "file")] },
      },
    ];

    const markup = renderChatSurface(createRole(), "mira", { activeSession: session });

    assert.match(markup, /draggable="true"/);
    assert.doesNotMatch(markup, /scene\.png/);
    assert.match(markup, /notes\.md/);
  });

  it("keeps the status tab operable when the role has only a mood and no illustration or thought", () => {
    const markup = renderChatSurface(createRole(), "mira", {
      currentMood: "开心",
      moodIllustrationUrl: "",
      roleSelfView: "",
      chatLatestImageSidebarCollapsed: false,
    });

    assert.match(markup, /aria-label="图片"/);
    assert.doesNotMatch(markup, /aria-label="状态"[^>]*aria-disabled="true"/);
    assert.match(markup, /aria-label="状态" aria-pressed="true"/);
    assert.match(markup, />开心</);
    // Segments rely on the global focus-visible ring instead of opting out of it.
    assert.doesNotMatch(markup, /<button class="[^"]*focus:ring-0[^"]*"[^>]*aria-label="图片"/);
    assert.doesNotMatch(markup, />使用回退立绘</);
  });

  it("keeps the image tab available when a status illustration exists", () => {
    const markup = renderChatSurface(createRole(), "mira", {
      currentMood: "开心",
      moodIllustrationUrl: "shiori-asset://local/mood-happy-token",
      chatLatestImageSidebarCollapsed: false,
    });

    assert.match(markup, /aria-label="图片"/);
    assert.match(markup, /aria-label="状态"/);
    assert.doesNotMatch(markup, /aria-label="状态"[^>]*aria-disabled/);
  });

  it("renders the core thought and the affection plugin's block for the active role inside the status sidebar", () => {
    affectionUiRegistry.registerChat({ pluginId: "affection", Component: ({ roleId }) => <div>好感区块:{roleId}</div> });
    setPluginEnabledSnapshot([{ id: "affection", enabled: true, state: "ACTIVE" }]);
    let markup: string;
    try {
      markup = renderChatSurface(createRole(), "mira", {
        currentMood: "开心",
        moodIllustrationUrl: "shiori-asset://local/mood-happy-token",
        chatLatestImageSidebarCollapsed: false,
      });
    } finally {
      affectionUiRegistry.unregister("affection");
    }

    assert.match(markup, />当下想法</);
    assert.match(markup, />我最近会不自觉地想起你。</);
    assert.match(markup, /好感区块:mira/);
  });

  it("unmounts the status illustration when the desktop window is hidden", () => {
    const markup = renderChatSurface(createRole(), "mira", {
      currentMood: "开心",
      moodIllustrationUrl: "shiori-asset://local/mood-happy-token",
      chatLatestImageSidebarCollapsed: false,
      windowVisible: false,
    });

    assert.match(markup, />窗口隐藏时已暂停图片渲染</);
    assert.doesNotMatch(markup, /happy\.png/);
  });

  it("marks a new image with a dot instead of opening the role panel", async () => {
    let toggles = 0;
    const onToggle = () => { toggles += 1; };
    const role = createRole();
    const fakeDesktop = { invoke: async ({ method }: { method: string }) => ({ payload: method === "roles.modelOptions" ? { registrations: [] } : { roles: [role] }, error: null }), readSettings: async () => ({ formData: { models: { registrations: [] } } }), localAssetUrl: (path: string) => `shiori-asset://local/${path}`, onEvent: () => () => undefined };
    const view = await mountTestComponent(
      chatSurfaceElement(role, "mira", { chatLatestImageSidebarCount: 0, onToggleChatLatestImageSidebar: onToggle }),
      { windowGlobals: { miraDesktop: fakeDesktop } },
    );
    try {
      const toggle = () => view.container.querySelector('[data-testid="chat-panel-toggle"]');
      assert.equal(toggle()?.getAttribute("aria-label"), "展开角色面板");
      assert.equal(view.container.querySelector('[data-testid="chat-panel-toggle-badge"]'), null);
      await view.render(chatSurfaceElement(role, "mira", { chatLatestImageSidebarCount: 1, onToggleChatLatestImageSidebar: onToggle }));
      await act(async () => undefined);
      assert.equal(toggles, 0);
      assert.ok(view.container.querySelector('[data-testid="chat-panel-toggle-badge"]'));
      assert.equal(toggle()?.getAttribute("aria-label"), "展开角色面板（有新内容）");
    } finally { await view.cleanup(); }
  });
});
