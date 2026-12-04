/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientNavigation } from "./ClientNavigation";

// These real controls perform a DOM availability probe when first imported.
// Keep standalone focused execution equivalent to the official DOM test loader.
const bootstrap = await mountTestComponent(null);
const { ClientNavigationProvider, useClientNavigation, useClientOverlay } = await import("./ClientNavigation");
const { Select } = await import("@yinfengwindy/shiori-sdk");
const { Dialog } = await import("@base-ui/react/dialog");
const { ClientConfirmDialog } = await import("../feedback/ClientConfirmDialog");
await bootstrap.cleanup();

test("one Escape closes only the top mounted overlay and a cancelled Back stays handled", async () => {
  let navigation!: ClientNavigation;
  let page = "editor";
  const editors = [{ identity: { key: "edit", lifetime: 1 }, label: "角色", dirty: true, pending: false, unknown: false, discard() {} }];
  const source = { getSnapshot: () => editors, subscribe: () => () => {} };
  function Layer({ name }: { name: string }) {
    const [open, setOpen] = useState(true);
    useClientOverlay(open, { dismiss: () => setOpen(false) });
    return open ? <section data-overlay={name}>{name}</section> : null;
  }
  function Harness() {
    navigation = useClientNavigation({ lifetime: "device", editorSources: [source] });
    return <ClientNavigationProvider navigation={navigation}><Layer name="image" /><Layer name="menu" /></ClientNavigationProvider>;
  }
  const view = await mountTestComponent(<Harness />);
  try {
    const consumed = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    consumed.preventDefault();
    await act(async () => { window.dispatchEvent(consumed); });
    assert.equal(document.querySelectorAll("[data-overlay]").length, 2);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    assert.ok(document.querySelector('[data-overlay="image"]'));
    assert.equal(document.querySelector('[data-overlay="menu"]'), null);
    await act(async () => { assert.equal(await navigation.requestBack(null), "handled"); });
    assert.equal(document.querySelectorAll("[data-overlay]").length, 0);
    let back!: Promise<"handled" | "root">;
    await act(async () => { back = navigation.requestBack({ retainedEditors: [], commit() { page = "roles"; } }); });
    assert.ok(navigation.confirmation);
    await act(async () => { navigation.cancelLeave(); });
    assert.equal(await back, "handled");
    assert.equal(page, "editor");
    assert.equal(await navigation.requestBack(null), "root");
  } finally { await view.cleanup(); }
});

test("nested Select consumes Escape before its dialog, and nested Base UI confirmations close once without passing a busy layer", async () => {
  let outerClosed = 0, innerClosed = 0;
  function InnerDialog({ open, busy, onClose }: { open: boolean; busy: boolean; onClose(): void }) {
    useClientOverlay(open, { dismiss: onClose, canDismiss: () => !busy });
    return <ClientConfirmDialog open={open} busy={busy} title="确认离开" description="当前修改尚未保存" confirmLabel="离开" onClose={onClose} onConfirm={() => {}} />;
  }
  function AccountDialog({ innerRequested, busy }: { innerRequested: boolean; busy: boolean }) {
    const [open, setOpen] = useState(true);
    const [innerDismissed, setInnerDismissed] = useState(false);
    const [region, setRegion] = useState("a");
    const close = () => { outerClosed++; setOpen(false); };
    useClientOverlay(open, { dismiss: close });
    return <Dialog.Root open={open} onOpenChange={next => { if (!next) close(); }}>
      <Dialog.Portal>
        <Dialog.Popup>
          <Dialog.Title>账号设置</Dialog.Title>
          <Select aria-label="地区" value={region} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} onValueChange={setRegion} />
          <InnerDialog open={innerRequested && !innerDismissed} busy={busy} onClose={() => { innerClosed++; setInnerDismissed(true); }} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>;
  }
  function Harness({ innerRequested = false, busy = false }: { innerRequested?: boolean; busy?: boolean }) {
    const navigation = useClientNavigation({ lifetime: "nested-dialogs", editorSources: [] });
    return <ClientNavigationProvider navigation={navigation}><AccountDialog innerRequested={innerRequested} busy={busy} /></ClientNavigationProvider>;
  }
  async function escapeFromFocus() {
    const target = document.activeElement;
    assert.ok(target && target !== document.body, "the real control or popup must own keyboard focus");
    await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  }
  const view = await mountTestComponent(<Harness />);
  try {
    const select = document.querySelector<HTMLButtonElement>('[role="combobox"]');
    assert.ok(select);
    await act(async () => { select.click(); });
    assert.equal(select.getAttribute("aria-expanded"), "true");
    assert.ok(document.querySelector('[role="listbox"]'));
    await escapeFromFocus();
    assert.equal(outerClosed, 0, "the select's Escape must not dismiss its registered parent");
    assert.equal(select.getAttribute("aria-expanded"), "false");

    await view.render(<Harness innerRequested busy />);
    await escapeFromFocus();
    assert.equal(innerClosed, 0, "an in-flight confirmation cannot close");
    assert.equal(outerClosed, 0, "a busy child must not pass Escape to its parent");
    await view.render(<Harness innerRequested />);
    await escapeFromFocus();
    assert.equal(innerClosed, 1, "Base UI and the shared stack must not both dismiss the same dialog");
    assert.equal(outerClosed, 0);
    // Return focus explicitly to the surviving dialog, as the browser does
    // after its child's exit animation; the test DOM does not run that motion.
    await act(async () => { select.focus(); });
    await escapeFromFocus();
    assert.equal(outerClosed, 1);
    assert.equal(innerClosed, 1);
  } finally { await view.cleanup(); }
});

test("root source subscriptions aggregate hidden dirty and pending editors without remounting navigation", async () => {
  let navigation!: ClientNavigation;
  const identity = { key: "hidden-note", lifetime: 1 };
  let editors = [{ identity, label: "备注", dirty: false, pending: false, unknown: false, discard() {} }];
  const listeners = new Set<() => void>();
  const source = { getSnapshot: () => editors, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  function Harness() {
    navigation = useClientNavigation({ lifetime: "device", editorSources: [source] });
    return null;
  }
  const view = await mountTestComponent(<Harness />);
  try {
    assert.equal(navigation.hasUnsavedChanges, false);
    await act(async () => { editors = [{ ...editors[0], pending: true }]; listeners.forEach(fn => fn()); });
    assert.equal(navigation.hasUnsavedChanges, true);
    let leaving!: Promise<boolean>;
    await act(async () => { leaving = navigation.request({ retainedEditors: [], commit() {} }); });
    assert.equal(navigation.confirmation?.pending, true);
    await act(async () => { editors = [{ ...editors[0], pending: false, dirty: true }]; listeners.forEach(fn => fn()); });
    assert.deepEqual(navigation.confirmation?.labels, ["备注"]);
    await act(async () => { navigation.cancelLeave(); });
    assert.equal(await leaving, false);
    await act(async () => { editors = []; listeners.forEach(fn => fn()); });
    assert.equal(navigation.hasUnsavedChanges, false);
  } finally { await view.cleanup(); }
});
