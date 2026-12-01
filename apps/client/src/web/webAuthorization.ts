import type { ClientMedia } from "../platform/ClientHost";

/** Browser-only authentication lifetime and resource registry; contains no chat state. */
export function createWebAuthorization() {
  let scope = "", generation = 0;
  const media = new Map<string, ClientMedia>();
  return {
    media,
    get scope() { return scope; },
    get generation() { return generation; },
    advance() { return ++generation; },
    identify(nextScope: string) { scope = nextScope; },
    clear() { scope = ""; media.clear(); },
    registerMedia(descriptor: ClientMedia) { media.set(descriptor.url, descriptor); },
  };
}
