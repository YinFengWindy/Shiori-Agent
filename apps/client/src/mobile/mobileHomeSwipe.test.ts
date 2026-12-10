/// <reference types="node" />
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { bindMobileHomeSwipe } from "./mobileHomeSwipe";

const finger = (x: number, y = 120, id = 1) => ({ clientX: x, clientY: y, identifier: id });
function touch(target: Element, type: string, touches: ReturnType<typeof finger>[], changedTouches = touches) {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches, changedTouches });
  target.dispatchEvent(event);
  return event;
}

async function surface(t: TestContext) {
  const view = await mountTestComponent(null);
  const steps: number[] = [];
  const unbind = bindMobileHomeSwipe(view.container, step => steps.push(step));
  t.after(async () => { unbind(); await view.cleanup(); });
  const row = view.container.appendChild(document.createElement("button"));
  row.setAttribute("data-chat-role-row", "role");
  return { steps, row };
}

test("a swipe from a list button consumes its tap only after a horizontal release", async t => {
  const { row, steps } = await surface(t);
  touch(row, "touchstart", [finger(210)]);
  touch(row, "touchmove", [finger(160)]);
  assert.deepEqual(steps, []);
  assert.ok(touch(row, "touchend", [], [finger(90, 127)]).defaultPrevented);
  touch(row, "touchstart", [finger(90)]);
  touch(row, "touchend", [], [finger(210)]);
  touch(row, "touchstart", [finger(100)]);
  assert.equal(touch(row, "touchend", [], [finger(104)]).defaultPrevented, false);
  assert.deepEqual(steps, [1, -1]);
});

test("vertical scrolling stays native even if the finger later travels sideways", async t => {
  const { row, steps } = await surface(t);
  touch(row, "touchstart", [finger(210)]);
  assert.equal(touch(row, "touchmove", [finger(208, 145)]).defaultPrevented, false);
  assert.equal(touch(row, "touchend", [], [finger(70, 149)]).defaultPrevented, false);
  assert.deepEqual(steps, []);
});

test("an extra finger outside the page or touchcancel invalidates the whole stroke", async t => {
  const { row, steps } = await surface(t);
  const other = document.body.appendChild(document.createElement("nav"));
  touch(row, "touchstart", [finger(200)]);
  touch(other, "touchstart", [finger(200), finger(80, 300, 2)]);
  touch(other, "touchend", [finger(200)], [finger(80, 300, 2)]);
  touch(row, "touchend", [], [finger(75)]);
  touch(row, "touchstart", [finger(200)]);
  touch(row, "touchcancel", [], [finger(90)]);
  touch(row, "touchend", [], [finger(75)]);
  assert.deepEqual(steps, []);
});

test("viewport edges, native controls and a dialog retain their horizontal gestures", async t => {
  const { row, steps } = await surface(t);
  const range = document.createElement("input");
  range.type = "range";
  const dialog = document.createElement("dialog");
  const action = document.createElement("button");
  row.after(range, action, dialog);
  const inDialog = dialog.appendChild(document.createElement("span"));
  for (const [target, x, y] of [
    [range, 100, 100], [action, 100, 100], [inDialog, 100, 100], [row, 12, 120], [row, window.innerWidth - 12, 120],
    [row, 150, window.innerHeight - 8],
  ] as const) {
    touch(target, "touchstart", [finger(x, y)]);
    assert.equal(touch(target, "touchend", [], [finger(260, y)]).defaultPrevented, false);
  }
  assert.deepEqual(steps, []);
});
