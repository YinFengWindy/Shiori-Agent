/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatImageLightbox } from "./ChatImageLightbox";
import { TestClientNavigation } from "../shared/testing/clientNavigation";

function renderLightbox(withPluginAction: boolean): string {
  return renderToStaticMarkup(
    <TestClientNavigation><ChatImageLightbox
      addToLibrary={{ enabled: true, busy: false, run: () => undefined }}
      canGoToNext={false}
      canGoToPrevious={false}
      canLocateMessage
      imagePath="D:\\images\\scene.png"
      pluginActions={withPluginAction ? <button aria-label="插件图片操作" /> : null}
      open
      onClose={() => undefined}
      onGoToNext={() => undefined}
      onGoToPrevious={() => undefined}
      onLocateMessage={() => undefined}
    /></TestClientNavigation>,
  );
}

describe("ChatImageLightbox", () => {
  it("renders a plugin-owned image action when contributed", () => {
    assert.match(renderLightbox(true), /aria-label="插件图片操作"/);
  });
  it("has no generation control when no plugin contributes one", () => {
    assert.doesNotMatch(renderLightbox(false), /插件图片操作|重新生成图片/);
    assert.match(renderLightbox(false), /定位到对应消息/);
  });
});
