import type { ChatSession } from "../shared/types";
import type { ClientMedia } from "../platform/ClientHost";

/** Mutable connection-owned cache; React views receive snapshots through callbacks. */
export class WebChatMemory {
  readonly media = new Map<string, ClientMedia>();
  readonly sessions = new Map<string, ChatSession>();
  readonly turns = new Set<string>();
  private selected = "";
  private identity = "";
  private version = 0;
  get roleId() { return this.selected; }
  get scope() { return this.identity; }
  get generation() { return this.version; }
  select(roleId: string) { this.selected = roleId; }
  identify(scope: string) { this.identity = scope; }
  advance() { return ++this.version; }
  clearTurns() { this.turns.clear(); }
  clear() { this.identity = ""; this.selected = ""; this.sessions.clear(); this.turns.clear(); this.media.clear(); }
}
