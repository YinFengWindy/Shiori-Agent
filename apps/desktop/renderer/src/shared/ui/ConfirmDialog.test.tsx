import assert from "node:assert/strict";
import { before, test } from "node:test";
import { act, useState } from "react";
import { useClientNavigationContext } from "../../../../../client/src/navigation/ClientNavigation";
import { RoleSearchDialog } from "../../roles/RoleSearchDialog";
import { mountWithClientNavigation as mountTestComponent } from "../testing/clientNavigation";

let ConfirmDialog: typeof import("./ConfirmDialog").ConfirmDialog;
before(async () => {
  const view = await mountTestComponent(null);
  ({ ConfirmDialog } = await import("./ConfirmDialog"));
  await view.cleanup();
});

test("desktop Back and Escape consume only the top actual dialog before page navigation", async () => {
  let pageMoves = 0;
  function Stack() {
    const navigation = useClientNavigationContext();
    const [search, setSearch] = useState(true);
    const [confirm, setConfirm] = useState(true);
    return <>
      <button data-testid="back" onClick={() => void navigation.requestBack({ nextDraftKey: null, commit: () => { pageMoves++; } })}>Back</button>
      <RoleSearchDialog open={search} query="draft" searching={false} results={[]} onClose={() => setSearch(false)} onSelectResult={() => {}} onUpdateQuery={() => {}} />
      <ConfirmDialog open={confirm} title="Discard?" description="Unsaved role" confirmLabel="Discard" onClose={() => setConfirm(false)} onConfirm={() => setConfirm(false)} />
    </>;
  }
  const view = await mountTestComponent(<Stack />);
  try {
    await act(async () => view.container.querySelector<HTMLButtonElement>('[data-testid="back"]')!.click());
    assert.equal(pageMoves, 0);
    assert.ok(view.container.querySelector('[aria-label="搜索"]'));
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    assert.equal(view.container.querySelector('[aria-label="搜索"]'), null);
    assert.equal(pageMoves, 0);
    await act(async () => view.container.querySelector<HTMLButtonElement>('[data-testid="back"]')!.click());
    assert.equal(pageMoves, 1);
  } finally { await view.cleanup(); }
});

test("confirmation exposes its title/description, content and explicit actions", async () => {
  let confirmed = 0;
  let cancelled = 0;
  const view = await mountTestComponent(<ConfirmDialog open title="安装插件" description="完整信任说明" confirmLabel="信任并安装" destructive={false} error="校验失败" onConfirm={() => { confirmed++; }} onClose={() => { cancelled++; }}>
    <span>demo · 2.0.0</span>
  </ConfirmDialog>);
  try {
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent, "安装插件");
    assert.equal(document.getElementById(dialog.getAttribute("aria-describedby")!)?.textContent, "完整信任说明");
    assert.match(dialog.textContent ?? "", /demo · 2.0.0/);
    assert.equal(dialog.querySelector('[role="alert"]')?.textContent, "校验失败");
    const buttons = dialog.querySelectorAll<HTMLButtonElement>("button");
    await act(async () => buttons[1].click());
    assert.equal(confirmed, 1);
    await act(async () => buttons[0].click());
    assert.equal(cancelled, 1);
  } finally { await view.cleanup(); }
});

test("busy confirmations disable both actions and refuse Escape dismissal", async () => {
  let cancelled = 0;
  let confirmed = 0;
  const view = await mountTestComponent(<ConfirmDialog open busy title="确认删除角色" description="不可撤销" confirmLabel="确认删除" onClose={() => { cancelled++; }} onConfirm={() => { confirmed++; }} />);
  try {
    const dialog = document.querySelector('[role="dialog"]')!;
    const buttons = dialog.querySelectorAll<HTMLButtonElement>("button");
    assert.equal(buttons[1].textContent, "删除中...");
    assert.ok(buttons[1].className.includes("bg-danger"));
    for (const button of Array.from(buttons)) assert.equal(button.disabled, true);
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      for (const button of Array.from(buttons)) button.click();
    });
    assert.equal(cancelled, 0);
    assert.equal(confirmed, 0);
  } finally { await view.cleanup(); }
});

test("unresolved consequences disable confirmation while keeping cancel available", async () => {
  let confirmed = 0;
  const view = await mountTestComponent(<ConfirmDialog open confirmDisabled title="确认删除角色" description="正在读取关联账号..."
    confirmLabel="确认删除" onClose={() => {}} onConfirm={() => { confirmed++; }} />);
  try {
    const buttons = document.querySelector('[role="dialog"]')!.querySelectorAll<HTMLButtonElement>("button");
    assert.equal(buttons[0].disabled, false);
    assert.equal(buttons[1].disabled, true);
    await act(async () => buttons[1].click());
    assert.equal(confirmed, 0);
  } finally { await view.cleanup(); }
});
