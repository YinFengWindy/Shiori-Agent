import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import { clientRoleFixture, roleImageFixture } from "../shared/testing/clientRoles";
import { desktopResources } from "../client/desktopClientHost";
/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDesktopViewModel } from "./desktopSelectors";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { ClientMediaItem } from "../../../../client/src/api/responses.generated";
import type { RoleFormState } from "../shared/types";
import { act, createElement, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { roleHarness, testHost } from "../../../../client/src/roles/roleTestHarness";
import { useRoleEditor } from "../../../../client/src/roles/useRoleEditor";
import { useRoleAssets } from "../../../../client/src/roles/useRoleAssets";
import { useClientSessionSnapshot } from "../../../../client/src/session/useClientSessionSnapshot";


function imageResource(id: string): ClientMediaItem {
  return { id, index: 0, kind: "image", name: "scene.png", mime_type: "image/png", size_bytes: 10,
    availability: "available", source_id: null, url: "shiori-asset://resource/" + id, version: "1" };
}

function createRole(overrides: Partial<RoleRecord> = {}): RoleRecord {
  const value = clientRoleFixture({ ...overrides, illustration_resources: overrides.illustrations?.map(asset_key => ({ asset_key, resource: roleImageFixture("asset-" + asset_key) })) ?? [] });
  for (const item of value.illustration_resources ?? []) desktopResources.register(item.resource);
  return value;
}

function createRoleForm(overrides: Partial<RoleFormState> = {}): RoleFormState {
  return {
    name: overrides.name ?? "Mira",
    description: overrides.description ?? "",
    systemPrompt: overrides.systemPrompt ?? "prompt",
    nsfwMemoryEnabled: overrides.nsfwMemoryEnabled ?? false,
    naturalChatEnabled: overrides.naturalChatEnabled ?? false,
    pluginSettings: overrides.pluginSettings ?? {},
    avatarSource: overrides.avatarSource ?? "",
    illustrationSources: overrides.illustrationSources ?? [],
    removedIllustrations: overrides.removedIllustrations ?? [],
    moodCatalog: overrides.moodCatalog ?? ["平静", "开心"],
    defaultMood: overrides.defaultMood ?? "平静",
    moodIllustrationBindings: overrides.moodIllustrationBindings ?? {},
  };
}

function createSession(): SessionPayload {
  return {
    key: "role:mira",
    created_at: "2026-07-04T12:00:00+08:00",
    updated_at: "2026-07-04T12:00:00+08:00",
    last_consolidated: 0,
    metadata: { role_id: "mira" },
    messages: [],
  };
}

describe("desktopSelectors", () => {
  it("follows saved and remote backgrounds through clearing and reopening despite retained legacy session and storage values", async () => {
    const h = roleHarness();
    h.services.resources = desktopResources;
    await h.services.sessions.identify();
    const old = createRole({ illustrations: ["old.png", "new.png"], chat_background: "old.png", chat_background_resource: roleImageFixture("old-background") });
    desktopResources.register(old.chat_background_resource!);
    h.services.sessions.setRoles([old]);
    const session = createSession();
    session.metadata.active_illustration = "old.png";
    const host = testHost();
    let editor!: ReturnType<typeof useRoleEditor>, assets!: ReturnType<typeof useRoleAssets>;
    let select!: (roleId: string) => void, background = "";
    function Harness() {
      editor = useRoleEditor({ services: h.services, lifetime: "test" });
      assets = useRoleAssets({ services: h.services, host, editor });
      const snapshot = useClientSessionSnapshot(h.services.sessions);
      const [activeRoleId, setActiveRoleId] = useState("mira");
      select = setActiveRoleId;
      background = buildDesktopViewModel({ roles: snapshot.roles, activeRoleId, mainView: { kind: "chat" }, roleForm: editor.draft,
        activeSession: session, selectedChatImageKey: "", health: "online", sendingSessions: {}, cancellingSessions: {} }).chatBackgroundUrl;
      return null;
    }
    const view = await mountTestComponent(createElement(Harness));
    try {
      window.localStorage.setItem("miraDesktop.activeIllustration", "old.png");
      await act(() => editor.open("mira"));
      assert.equal(background, "shiori-asset://resource/old-background");
      let saving!: Promise<boolean>;
      await act(() => { saving = assets.select({ chatBackground: "new.png" }); });
      const update = await h.next("roles.assets.update");
      assert.equal(update.payload.chat_background_asset_key, "new.png");
      const changed = { ...old, chat_background: "new.png", chat_background_resource: roleImageFixture("new-background") };
      await act(async () => { update.ok({ role: changed }); assert.equal(await saving, true); });
      assert.equal(background, "shiori-asset://resource/new-background");
      await act(() => { saving = assets.select({ chatBackground: "" }); });
      const clear = await h.next("roles.assets.update");
      assert.equal(clear.payload.chat_background_asset_key, null);
      await act(async () => { clear.ok({ role: { ...changed, chat_background: null, chat_background_resource: null } }); await saving; });
      assert.equal(background, "");
      await act(() => select(""));
      await act(() => select("mira"));
      assert.equal(background, "");
      await act(() => h.services.sessions.setRoles([changed]));
      assert.equal(background, "shiori-asset://resource/new-background");
      await act(() => h.services.sessions.setRoles([{ ...changed, chat_background: null, chat_background_resource: null }]));
      await view.render(null);
      await view.render(createElement(Harness));
      assert.equal(background, "");
      assert.equal(window.localStorage.getItem("miraDesktop.activeIllustration"), "old.png");
    } finally { await view.cleanup(); }
  });

  it("derives the visible header title from the visible sending chat session", () => {
    const viewModel = buildDesktopViewModel({
      roles: [createRole()],
      activeRoleId: "mira",
      mainView: { kind: "chat" },
      roleForm: createRoleForm(),
      activeSession: createSession(),
      selectedChatImageKey: "",
      health: "online",
      sendingSessions: { "role:mira": "mira" },
      cancellingSessions: { "role:mira": "mira" },
    });

    assert.equal(viewModel.headerTitle, "Mira");
    assert.equal(viewModel.isVisibleChatSending, true);
    assert.equal(viewModel.bridgeReady, true);
    assert.equal(viewModel.isVisibleChatCancelling, true);
  });

  it("keeps duplicate latest images distinct when selection uses the history entry key", () => {
    const session = createSession();
    session.messages = [
      {
        id: "message-1",
        role: "assistant",
        content: "first",
        media: [], ...{ media_items: [imageResource("latest")] },
      },
      {
        id: "message-2",
        role: "assistant",
        content: "second",
        media: [], ...{ media_items: [imageResource("latest")] },
      },
    ];

    const viewModel = buildDesktopViewModel({
      roles: [createRole()],
      activeRoleId: "mira",
      mainView: { kind: "chat" },
      roleForm: createRoleForm(),
      activeSession: session,
      selectedChatImageKey: "message-2:0",
      health: "online",
      sendingSessions: {},
      cancellingSessions: {},
    });

    assert.equal(viewModel.selectedChatImageIndex, 1);
    assert.equal(viewModel.selectedChatImagePosition, 2);
    assert.equal(viewModel.selectedChatImageEntry?.messageId, "message-2");
    assert.equal(viewModel.resolvedChatImageRef, "latest");
  });

  it("keeps indexed images outside the loaded page while adding incremental media", () => {
    const session = createSession();
    session.messages = [{
      id: "role:mira:9",
      role: "assistant",
      content: "最新图片",
      media: [], ...{ media_items: [imageResource("latest")] },
    }];

    const viewModel = buildDesktopViewModel({
      roles: [createRole()],
      activeRoleId: "mira",
      mainView: { kind: "chat" },
      roleForm: createRoleForm(),
      activeSession: session,
      imageHistoryMessages: [{
        id: "role:mira:1",
        seq: 1,
        timestamp: "2026-07-04T12:00:00+08:00",
        media: [], ...{ media_items: [imageResource("older")] },
      }],
      selectedChatImageKey: "role:mira:1:0",
      health: "online",
      sendingSessions: {},
      cancellingSessions: {},
    });

    assert.equal(viewModel.chatImageHistory.length, 2);
    assert.equal(viewModel.selectedChatImageEntry?.messageId, "role:mira:1");
    assert.equal(viewModel.resolvedChatImageRef, "older");
  });

  it("uses the complete media projection when the visible chat page is paginated", () => {
    const session = createSession();
    session.pagination = {
      limit: 50,
      has_more: true,
      oldest_seq: 50,
      newest_seq: 99,
      total_count: 100,
      before_seq: null,
      next_before_seq: 50,
    };
    session.messages = [{
      id: "role:mira:99",
      seq: 99,
      role: "assistant",
      content: "当前页消息",
    }];

    const viewModel = buildDesktopViewModel({
      roles: [createRole()],
      activeRoleId: "mira",
      mainView: { kind: "chat" },
      roleForm: createRoleForm(),
      activeSession: session,
      imageHistoryMessages: [{
        id: "role:mira:4",
        timestamp: "2026-07-04T12:00:00+08:00",
        media: [], ...{ media_items: [imageResource("old")] },
      }],
      selectedChatImageKey: "",
      health: "online",
      sendingSessions: {},
      cancellingSessions: {},
    });

    assert.equal(viewModel.chatImageHistory.length, 1);
    assert.equal(viewModel.selectedChatImageEntry?.messageId, "role:mira:4");
  });

  it("does not turn a legacy path outside the actual role library into a media resource", () => {
    const session = createSession();
    session.metadata = {
      role_id: "mira",
      current_mood: "开心",
    };
    const viewModel = buildDesktopViewModel({
      roles: [createRole({ runtime_config: { mood_illustration_bindings: { 开心: "D:\\roles\\mira\\happy.png" } } })],
      activeRoleId: "mira",
      mainView: { kind: "chat" },
      roleForm: createRoleForm({
        moodIllustrationBindings: {
          开心: "D:\\roles\\mira\\happy.png",
        },
      }),
      activeSession: session,
      selectedChatImageKey: "",
      health: "online",
      sendingSessions: {},
      cancellingSessions: {},
    });

    assert.equal(viewModel.currentMood, "开心");
    assert.equal(viewModel.moodIllustration, "");
    assert.equal(viewModel.moodIllustrationUrl, "");
  });

  it("resolves mood illustration bindings saved as relative role asset paths", () => {
    const session = createSession();
    session.metadata = {
      role_id: "mira",
      current_mood: "开心",
    };
    const viewModel = buildDesktopViewModel({
      roles: [createRole({
        runtime_config: { mood_illustration_bindings: { 开心: "assets/roles/mira/happy.png" } },
        illustrations: ["assets/roles/mira/happy.png"],
        illustrations_abs: ["D:\\roles\\mira\\happy.png"],
      })],
      activeRoleId: "mira",
      mainView: { kind: "chat" },
      roleForm: createRoleForm({
        moodIllustrationBindings: {
          开心: "assets/roles/mira/happy.png",
        },
      }),
      activeSession: session,
      selectedChatImageKey: "",
      health: "online",
      sendingSessions: {},
      cancellingSessions: {},
    });

    assert.equal(viewModel.moodIllustration, "asset-assets/roles/mira/happy.png");
    assert.equal(viewModel.moodIllustrationUrl, "shiori-asset://resource/asset-assets/roles/mira/happy.png");
  });

  it("takes the current thought from the active role's session only", () => {
    const session = createSession();
    session.metadata = { role_id: "mira", current_thought: "我在等你回来。" };
    const build = (activeRoleId: string) => buildDesktopViewModel({
      roles: [createRole(), createRole({ id: "yin", name: "Yin" })],
      activeRoleId,
      mainView: { kind: "chat" },
      roleForm: createRoleForm(),
      activeSession: session,
      selectedChatImageKey: "",
      health: "online",
      sendingSessions: {},
      cancellingSessions: {},
    });

    assert.equal(build("mira").roleSelfView, "我在等你回来。");
    assert.equal(build("yin").roleSelfView, "");
  });
});
