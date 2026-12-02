import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useChatImageState } from "./useChatImageState";

test("an unavailable native image reports failure and releases the add-to-library busy state", async () => {
  const errors: string[] = [], notices: string[] = [], busy: boolean[] = [];
  let add = async () => {};
  function Harness() {
    const actions = useChatImageState({
      activeRoleId: "joye", activeRole: null, activeSessionKey: "role:joye",
      setSelectedChatImageKey: () => {}, chatImageLightboxOpen: false, setChatImageLightboxOpen: () => {},
      setAddingChatImageToAssetLibrary: value => { assert.equal(typeof value, "boolean"); if (typeof value === "boolean") busy.push(value); },
      resolvedChatImageRef: "removed-image", selectedChatImageIndex: 0, selectedChatImageEntry: null, chatImageHistory: [],
      latestChatGeneratedImageKey: "", openChatLatestImageSidebar: () => {}, loadRolesFromBridge: async () => [],
      updateCommittedActiveSession: () => {}, loadMessagesAround: async () => false, queueMessageNavigation: () => {},
      feedback: { error: message => errors.push(message), success: message => notices.push(message), info: () => {}, warning: () => {} },
    });
    add = actions.addSelectedChatImageToAssetLibrary;
    return null;
  }
  const view = await mountTestComponent(<Harness />, { windowGlobals: { miraDesktop: { clientFiles: {
    addToRole: async () => { throw new Error("资源已删除"); },
  } } } });
  try {
    await act(async () => { await add(); });
    assert.deepEqual(busy, [true, false]);
    assert.deepEqual(errors, ["资源已删除"]);
    assert.deepEqual(notices, []);
  } finally { await view.cleanup(); }
});
