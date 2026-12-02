/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { changeInputValue } from "@yinfengwindy/shiori-sdk/testing";
import { mountWithClientNavigation as mountTestComponent, TestClientNavigation } from "../shared/testing/clientNavigation";
import { ChatComposer } from "./ChatComposer";
import { getChatDraft, getChatDraftKey, updateChatDraft } from "./chatDraftStore";
import { getFeedbackSnapshot, resetFeedback } from "../shared/feedback/feedbackStore";
import type { ChatSendRequest } from "../shared/types";
import type { DesktopInvoke } from "../shared/bridgeInvoke";
import type { ClientFileSelection } from "../../../../client/src/platform/ClientHost";
import type { ClientFilePolicy, ClientPreparedAttachment } from "../../../../client/src/api/responses.generated";

function imageFixture(name: string): { selection: ClientFileSelection; prepared: ClientPreparedAttachment } {
  const id = crypto.randomUUID();
  return {
    selection: { id: `selection-${id}`, name, size: 3, mime_type: "image/png", previewUrl: null },
    prepared: {
      attachment_id: `attachment-${id}`, purpose: "chat", expires_at: "2099-01-01T00:00:00Z",
      resource: { id: `resource-${id}`, version: "v1", name, mime_type: "image/png", kind: "image", size_bytes: 3,
        availability: "available", source_id: null, url: `shiori-asset://resource/resource-${id}` },
    },
  };
}

function composerElement(role: string, props: Partial<React.ComponentProps<typeof ChatComposer>> = {}) {
  return <ChatComposer activeRoleId={role} sessionKey={`role:${role}`} bridgeReady sending={false} cancelling={false}
    onSendMessage={async () => true} onCancelChat={() => undefined} onJumpToMessage={() => undefined} {...props} />;
}

function fakeDesktop(initialPrepared: ClientPreparedAttachment[] = []) {
  const selections = new Map<string, ClientPreparedAttachment>();
  const attachments = new Map(initialPrepared.map(prepared => [prepared.attachment_id, prepared]));
  function selectImages(...names: string[]) {
    const images = names.map(imageFixture);
    for (const image of images) selections.set(image.selection.id, image.prepared);
    return images;
  }
  const policy: ClientFilePolicy = { purpose: "chat", extensions: ["png"], mime_types: ["image/png"],
    max_file_bytes: 32 * 1024 * 1024, max_count: 8, max_image_pixels: 40_000_000 };
  const invoke: DesktopInvoke = async ({ method, payload }) => {
    let result: Record<string, unknown>;
    if (method === "files.policy") result = policy;
    else if (method === "files.describe") {
      assert.ok(Array.isArray(payload.attachment_ids));
      result = { attachments: payload.attachment_ids.map(id => {
        const attachment = attachments.get(id);
        assert.ok(attachment, `unknown prepared attachment: ${id}`);
        return attachment;
      }) };
    } else if (method === "files.discard") result = { discarded: payload.attachment_ids };
    else throw new Error(`unexpected composer request: ${method}`);
    return { id: "composer-test", type: "response", method, payload: result, error: null };
  };
  const clientFiles: Pick<typeof window.miraDesktop.clientFiles, "select" | "import" | "prepare" | "release"> = {
    select: async () => [],
    import: async files => selectImages(...files.map(file => file.name)).map(image => image.selection),
    prepare: async id => {
      const prepared = selections.get(id);
      assert.ok(prepared, `unknown or released selection: ${id}`);
      selections.delete(id);
      attachments.set(prepared.attachment_id, prepared);
      return prepared;
    },
    release: async id => { selections.delete(id); },
  };
  return {
    invoke,
    readSettings: async () => ({ formData: { models: { registrations: [] } } }),
    onEvent: () => () => undefined,
    localAssetUrl: (path: string) => `shiori-asset://local/${path}`,
    clientFiles,
    selectImages,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function dropFiles(view: Awaited<ReturnType<typeof mountTestComponent>>, files: File[]) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files } });
  await act(async () => { view.container.querySelector("textarea")!.dispatchEvent(event); });
  return event;
}

function renderChatComposer({
  sending = false,
  cancelling = false,
}: { sending?: boolean; cancelling?: boolean } = {}): string {
  return renderToStaticMarkup(
    <TestClientNavigation><ChatComposer
      activeRoleId="mira"
      sessionKey="role:mira"
      bridgeReady
      sending={sending}
      cancelling={cancelling}
      onSendMessage={async () => true}
      onCancelChat={() => undefined}
      onJumpToMessage={() => undefined}
    /></TestClientNavigation>,
  );
}

describe("ChatComposer", () => {
  it("sends supplements during ordinary and natural replies while retaining the stop action for an empty draft", async () => {
    const sent: ChatSendRequest[] = [];
    let stopped = 0;
    const view = await mountTestComponent(composerElement("natural-supplements", {
      sending: true,
      onSendMessage: async (request) => { sent.push(request); return true; },
      onCancelChat: () => { stopped += 1; },
    }), { windowGlobals: { miraDesktop: fakeDesktop() } });
    try {
      assert.ok(view.container.querySelector('[aria-label="中止回复"]'));
      assert.equal(view.container.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.disabled, false);
      await changeInputValue(view.container.querySelector("textarea")!, "补充一句");
      await act(async () => view.container.querySelector<HTMLButtonElement>('[aria-label="中止回复"]')!.click());
      assert.equal(stopped, 1);
      assert.equal(view.container.querySelector("textarea")!.value, "补充一句");
      await act(async () => view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.click());
      assert.deepEqual(sent.map((request) => request.content), ["补充一句"]);
      assert.ok(view.container.querySelector('[aria-label="中止回复"]'));
      await changeInputValue(view.container.querySelector("textarea")!, "再补充");
      await act(async () => view.container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      assert.deepEqual(sent.map((request) => request.content), ["补充一句", "再补充"]);
    } finally { await view.cleanup(); }
  });

  it("prepares drops and repeated file selections independently, removes a preview and sends only prepared IDs", async () => {
    const desktop = fakeDesktop();
    const sent: ChatSendRequest[] = [];
    let imported: File[] = [];
    let dropped = desktop.selectImages("one.png", "two.png");
    const picked = desktop.selectImages("one.png", "three.png");
    desktop.clientFiles.import = async (files) => { imported = files; return dropped.map(image => image.selection); };
    desktop.clientFiles.select = async () => picked.map(image => image.selection);
    const view = await mountTestComponent(composerElement("images", { onSendMessage: async (request) => { sent.push(request); return true; } }),
      { windowGlobals: { miraDesktop: desktop } });
    try {
      await changeInputValue(view.container.querySelector("textarea")!, "正文");
      const files = [new File(["one"], "one.png"), new File(["two"], "two.png")];
      assert.equal((await dropFiles(view, files)).defaultPrevented, true);
      assert.deepEqual(imported, files);
      assert.equal(sent.length, 0);
      assert.equal(view.container.querySelector("textarea")!.value, "正文");
      assert.equal(view.container.querySelectorAll('[data-testid="composer-attachments"] img').length, 2);
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click(); });
      assert.equal(view.container.querySelectorAll('[aria-label="移除图片附件"]').length, 4);
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="移除图片附件"]')!.click(); });
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.click(); });
      assert.deepEqual(sent, [{ content: "正文", attachments: [dropped[1].prepared.attachment_id, ...picked.map(image => image.prepared.attachment_id)], replyTarget: null }]);
      assert.equal(view.container.querySelector("textarea")!.value, "");
      assert.equal(view.container.querySelector('[data-testid="composer-attachments"]'), null);
      dropped = desktop.selectImages("one.png", "two.png");
      await dropFiles(view, files);
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.click(); });
      assert.deepEqual(sent[1], { content: "", attachments: dropped.map(image => image.prepared.attachment_id), replyTarget: null });
    } finally { await view.cleanup(); }
  });

  it("prevents disabled file navigation while leaving ordinary text drags alone", async () => {
    let imports = 0;
    const desktop = fakeDesktop();
    desktop.clientFiles.import = async () => { imports += 1; return desktop.selectImages("disabled.png").map(image => image.selection); };
    const view = await mountTestComponent(composerElement("disabled", { bridgeReady: false }), { windowGlobals: { miraDesktop: desktop } });
    try {
      for (const props of [{ bridgeReady: false }, { activeRoleId: "" }]) {
        await view.render(composerElement("disabled", props));
        assert.equal((await dropFiles(view, [new File(["a"], "a.png")])).defaultPrevented, true);
        const transfer = { types: ["Files"], dropEffect: "copy" };
        const over = new Event("dragover", { bubbles: true, cancelable: true });
        Object.defineProperty(over, "dataTransfer", { value: transfer });
        view.container.querySelector("textarea")!.dispatchEvent(over);
        assert.equal(over.defaultPrevented, true);
        assert.equal(transfer.dropEffect, "none");
      }
      assert.equal(imports, 0);
      const text = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(text, "dataTransfer", { value: { types: ["text/plain"], files: [] } });
      view.container.querySelector("textarea")!.dispatchEvent(text);
      assert.equal(text.defaultPrevented, false);
    } finally { await view.cleanup(); }
  });

  it("finishes asynchronous picker and drop imports in their source draft after navigation and unmount", async () => {
    for (const mode of ["picker", "drop"]) {
      const source = `import-${mode}`;
      const result = deferred<ClientFileSelection[]>();
      const desktop = fakeDesktop();
      desktop.clientFiles.select = () => result.promise;
      desktop.clientFiles.import = () => result.promise;
      const view = await mountTestComponent(composerElement(source), { windowGlobals: { miraDesktop: desktop } });
      try {
        await changeInputValue(view.container.querySelector("textarea")!, "原会话");
        if (mode === "drop") await dropFiles(view, [new File(["a"], "a.png")]);
        else await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click(); });
        assert.equal(view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.disabled, true);
        await view.render(composerElement(`${source}-other`, { sessionKey: `role:${source}` }));
        await changeInputValue(view.container.querySelector("textarea")!, "另一会话");
        await view.render(null);
        await act(async () => { result.resolve(desktop.selectImages("late.png").map(image => image.selection)); });
        await view.render(composerElement(source, { sessionKey: "" }));
        assert.equal(view.container.querySelector("textarea")!.value, "原会话");
        assert.equal(view.container.querySelectorAll('[data-testid="composer-attachments"] img').length, 1);
        await view.render(composerElement(`${source}-other`));
        assert.equal(view.container.querySelector("textarea")!.value, "另一会话");
        assert.equal(view.container.querySelector('[data-testid="composer-attachments"]'), null);
      } finally { await view.cleanup(); }
    }
  });

  it("shows import failures without altering the text or existing attachments", async () => {
    const desktop = fakeDesktop();
    desktop.clientFiles.select = async () => desktop.selectImages("existing.png").map(image => image.selection);
    desktop.clientFiles.import = async () => { throw new Error("图片超过大小限制"); };
    const view = await mountTestComponent(composerElement("import-error"), { windowGlobals: { miraDesktop: desktop } });
    try {
      await changeInputValue(view.container.querySelector("textarea")!, "保留我");
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click(); });
      resetFeedback();
      await dropFiles(view, [new File(["large"], "large.png")]);
      assert.equal(view.container.querySelector("textarea")!.value, "保留我");
      assert.equal(view.container.querySelectorAll('[data-testid="composer-attachments"] img').length, 1);
      assert.match(getFeedbackSnapshot()[0]?.message ?? "", /图片超过大小限制/);
    } finally { await view.cleanup(); }
  });

  it("restores a failed send including its quote while unmounted and protects later edits", async () => {
    const role = "send-race";
    const key = getChatDraftKey(role);
    const quoted = imageFixture("quoted.png").prepared;
    const request = { content: "待发送", attachments: [quoted.attachment_id], replyTarget: { messageId: "m1", content: "被引用", preview: "被引用", sender: "Mira" } };
    updateChatDraft(key, () => request);
    const result = deferred<boolean>();
    const view = await mountTestComponent(composerElement(role, { onSendMessage: () => result.promise }), { windowGlobals: { miraDesktop: fakeDesktop([quoted]) } });
    try {
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.click(); });
      assert.equal(view.container.querySelector('[aria-label="取消引用"]'), null);
      await view.render(composerElement("send-race-other"));
      await changeInputValue(view.container.querySelector("textarea")!, "其他草稿");
      await view.render(null);
      await act(async () => { result.resolve(false); });
      await view.render(composerElement(role));
      assert.equal(view.container.querySelector("textarea")!.value, "待发送");
      assert.ok(view.container.querySelector('[aria-label="取消引用"]'));
      assert.equal(view.container.querySelectorAll('[data-testid="composer-attachments"] img').length, 1);
      const next = deferred<boolean>();
      await view.render(composerElement(role, { onSendMessage: () => next.promise }));
      await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.click(); });
      await changeInputValue(view.container.querySelector("textarea")!, "新编辑");
      await act(async () => { next.resolve(false); });
      assert.equal(view.container.querySelector("textarea")!.value, "新编辑");
      assert.equal(getChatDraft("role:send-race-other").content, "其他草稿");
    } finally { await view.cleanup(); }
  });

  for (const mode of ["picker", "drop"]) {
    it(`restores the submitted draft when a pending ${mode} import completes before send failure`, async () => {
      const role = `import-send-overlap-${mode}`;
      const original = imageFixture("original.png").prepared;
      const request = { content: "待发送正文", attachments: [original.attachment_id], replyTarget: {
        messageId: "source", content: "引用原文", preview: "引用原文", sender: "Mira",
      } };
      updateChatDraft(getChatDraftKey(role), () => request);
      const imported = deferred<ClientFileSelection[]>();
      const sent = deferred<boolean>();
      const desktop = fakeDesktop([original]);
      const newlySelected = desktop.selectImages("original.png", "new.png");
      desktop.clientFiles.select = () => imported.promise;
      desktop.clientFiles.import = () => imported.promise;
      const submittedRequests: ChatSendRequest[] = [];
      const view = await mountTestComponent(composerElement(role, {
        onSendMessage: (submitted) => { submittedRequests.push(submitted); return sent.promise; },
      }), { windowGlobals: { miraDesktop: desktop } });
      try {
        await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="发送消息"]')!.click(); });
        assert.deepEqual(submittedRequests, [request]);
        if (mode === "drop") await dropFiles(view, [new File(["new"], "new.png")]);
        else await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="添加附件"]')!.click(); });
        await view.render(composerElement(`${role}-other`));
        await changeInputValue(view.container.querySelector("textarea")!, "另一会话草稿");
        await view.render(null);
        await act(async () => { imported.resolve(newlySelected.map(image => image.selection)); });
        await act(async () => { sent.resolve(false); });
        await view.render(composerElement(role));
        assert.equal(view.container.querySelector("textarea")!.value, request.content);
        assert.ok(view.container.querySelector('[aria-label="取消引用"]'));
        assert.equal(view.container.querySelectorAll('[data-testid="composer-attachments"] img').length, 3);
        assert.deepEqual(getChatDraft(getChatDraftKey(role)), { ...request, attachments: [original.attachment_id, ...newlySelected.map(image => image.prepared.attachment_id)] });
        assert.equal(getChatDraft(getChatDraftKey(`${role}-other`)).content, "另一会话草稿");
      } finally { await view.cleanup(); }
    });
  }
  it("restores the typed draft after switching roles and leaving the page", async () => {
    const composer = (role: string) => <ChatComposer activeRoleId={role} sessionKey={`role:${role}`} bridgeReady={false}
      sending={false} cancelling={false}
      onSendMessage={async () => true} onCancelChat={() => undefined} onJumpToMessage={() => undefined} />;
    const view = await mountTestComponent(composer("draft-a"), { windowGlobals: { miraDesktop: { onEvent: () => () => undefined } } });
    try {
      const input = () => view.container.querySelector("textarea")!;
      await changeInputValue(input(), "A 的草稿");
      await view.render(composer("draft-b"));
      assert.equal(input().value, "");
      await changeInputValue(input(), "B 的草稿");
      await view.render(composer("draft-a"));
      assert.equal(input().value, "A 的草稿");
      await view.render(null);
      await view.render(composer("draft-b"));
      assert.equal(input().value, "B 的草稿");
    } finally { await view.cleanup(); }
  });
  it("renders attachment, emoji, and send actions in the desktop composer", () => {
    const markup = renderChatComposer();

    assert.match(markup, /aria-label="添加附件"/);
    assert.match(markup, /aria-label="打开常用表情面板"/);
    assert.match(markup, /aria-label="发送消息"/);
  });

  it("replaces send with a stable stop action while a reply streams", () => {
    const markup = renderChatComposer({ sending: true });

    assert.match(markup, /aria-label="中止回复"/);
    assert.doesNotMatch(markup, /aria-label="发送消息"/);
  });

  it("disables the stop action while cancellation is in progress", () => {
    const markup = renderChatComposer({ sending: true, cancelling: true });

    assert.match(markup, /aria-label="中止回复"[^>]*disabled=""/);
  });

  it("uses a contained text mirror instead of synchronous textarea measurement", () => {
    const markup = renderChatComposer();

    assert.match(markup, /data-autosize-textarea-mirror=""/);
    assert.match(markup, /contain:layout/);
    assert.doesNotMatch(markup, /field-sizing/);
  });

  it("does not intercept pointer events outside the visible composer", () => {
    const markup = renderChatComposer();

    assert.match(markup, /composer-wrap pointer-events-none/);
    assert.match(markup, /pointer-events-auto mx-auto w-full max-w-\[700px\]/);
  });
});
