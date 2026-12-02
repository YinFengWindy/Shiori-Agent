/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClientOverlayStack } from "./clientOverlayStack";

test("only the top overlay can dismiss, blocked overlays retain navigation, and cleanup never dismisses a sibling", () => {
  const stack = createClientOverlayStack();
  const open = new Set(["image", "confirmation"]);
  const image = stack.register({ dismiss() { open.delete("image"); image.unregister(); } });
  let busy = true;
  const confirmation = stack.register({ canDismiss: () => !busy, dismiss() { open.delete("confirmation"); confirmation.unregister(); } });
  const snapshot = stack.getSnapshot();
  assert.equal(stack.getSnapshot(), snapshot);
  assert.equal(stack.dismissTop(), "blocked");
  assert.deepEqual([...open], ["image", "confirmation"]);
  busy = false;
  assert.equal(stack.dismissTop(), "dismissed");
  assert.deepEqual([...open], ["image"]);
  const remaining = stack.getSnapshot();
  confirmation.unregister();
  assert.equal(stack.getSnapshot(), remaining);
  assert.equal(stack.dismissTop(), "dismissed");
  assert.equal(open.size, 0);
  assert.equal(stack.dismissTop(), "empty");
});
