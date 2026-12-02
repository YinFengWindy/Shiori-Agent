import { clientRoleFixture, roleImageFixture } from "../shared/testing/clientRoles";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import { chooseRoleIllustration } from "./useRolePresentation";

const role = clientRoleFixture({
  illustrations: ["happy.png", "calm.png"], illustrations_abs: ["C:\\roles\\mira\\happy.png", "C:\\roles\\mira\\calm.png"],
  illustration_resources: [{ asset_key: "happy.png", resource: roleImageFixture("happy-ref") }, { asset_key: "calm.png", resource: roleImageFixture("calm-ref") }],
  chat_background_resource: roleImageFixture("calm-ref"),
});

function createSession(activeIllustration: string): SessionPayload {
  return {
    key: "role:mira",
    created_at: "2026-07-15T00:00:00Z",
    updated_at: "2026-07-15T00:00:00Z",
    last_consolidated: 0,
    metadata: { active_illustration: activeIllustration },
    messages: [],
  };
}

describe("chooseRoleIllustration", () => {
  it("prefers a valid session illustration", () => {
    const session = createSession("C:\\roles\\mira\\happy.png");

    assert.equal(
      chooseRoleIllustration(role, session, "C:\\roles\\mira\\calm.png"),
      "happy-ref",
    );
  });

  it("rejects paths outside the role assets and falls back to the chat background", () => {
    const session = createSession("C:\\outside\\forged.png");

    assert.equal(
      chooseRoleIllustration(role, session, "C:\\outside\\fallback.png"),
      "calm-ref",
    );
  });
});
