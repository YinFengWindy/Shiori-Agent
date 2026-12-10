import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { mountTestComponent } from "../testing/domTestHarness";
import { CredentialInput } from "./CredentialInput";

test("revealing a stored credential keeps its value and never edits or submits the form", async () => {
  const edits: string[] = [];
  let submitted = false;
  const view = await mountTestComponent(<form onSubmit={event => { event.preventDefault(); submitted = true; }}>
    <CredentialInput aria-label="API Key" value="${SAMPLE_KEY}" onChange={event => edits.push(event.target.value)} />
  </form>);
  try {
    const input = view.container.querySelector("input")!;
    const toggle = view.container.querySelector("button")!;
    assert.equal(input.type, "password");
    assert.equal(toggle.getAttribute("aria-controls"), input.id);
    await act(() => toggle.click());
    assert.equal(input.type, "text");
    assert.equal(input.value, "${SAMPLE_KEY}");
    await act(() => toggle.click());
    assert.equal(input.type, "password");
    assert.deepEqual(edits, []);
    assert.equal(submitted, false);
  } finally { await view.cleanup(); }
});
