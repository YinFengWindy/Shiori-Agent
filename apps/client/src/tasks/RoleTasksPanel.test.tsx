/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientRoleTask } from "../api/responses.generated";
import { MobileChatTasksPage } from "../mobile/MobileChatTasksPage";
import { ClientNavigationProvider, useClientNavigation } from "../navigation/ClientNavigation";

const task: ClientRoleTask = {
  task_ref: { kind: "subagent", epoch: "e", generation: "g", id: "a", started_at: "2026-12-10T10:00:00Z" },
  id: "a", role_id: "mira", kind: "subagent", status: "running", label: "整理资料", detail: "任务详情",
  created_at: "2026-12-10T10:00:00Z", cancellable: true,
};

for (const back of ["header", "system"]) {
  test(`mobile ${back} Back returns from task details to the list, then to chat`, async () => {
    let systemBack!: () => Promise<void>;
    const cancelled: ClientRoleTask[] = [];
    function Harness() {
      const [inChat, setInChat] = useState(false);
      const navigation = useClientNavigation({ lifetime: "mobile", editorSources: [] });
      const leave = () => setInChat(true);
      systemBack = async () => { await navigation.requestBack({ retainedEditors: [], commit: leave }); };
      return <ClientNavigationProvider navigation={navigation}>
        {inChat ? <h1>聊天</h1> : <MobileChatTasksPage onBack={leave} tasks={{
          tasks: [task], cancellingTaskKey: "", unknownTaskKeys: [], error: "", notice: "", clearError() {},
          async cancel(item) { cancelled.push(item); return true; },
        }} />}
      </ClientNavigationProvider>;
    }
    const view = await mountTestComponent(<Harness />);
    try {
      const taskRow = () => view.container.querySelector<HTMLElement>('[data-testid="role-task-title"]')?.closest("button");
      const goBack = () => act(async () => {
        if (back === "system") await systemBack();
        else view.container.querySelector<HTMLButtonElement>('header [aria-label="返回"]')!.click();
      });
      await act(async () => taskRow()!.click());
      const button = (label: string) => Array.from(view.container.querySelectorAll("button")).find(item => item.textContent === label);
      await act(async () => button("取消")!.click());
      assert.ok(button("确认取消"));
      await goBack();
      assert.ok(taskRow(), "first Back must show the task list");
      assert.deepEqual(cancelled, []);
      await goBack();
      assert.equal(view.container.querySelector("h1")?.textContent, "聊天");
    } finally { await view.cleanup(); }
  });
}
