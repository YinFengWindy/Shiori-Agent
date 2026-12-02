import { createClientResources } from "../resources/clientResources";

/** Browser-only authentication lifetime and resource registry; contains no chat state. */
export function createWebAuthorization() {
  let scope = "", generation = 0;
  const media = createClientResources();
  return {
    media,
    get scope() { return scope; },
    get generation() { return generation; },
    advance() { return ++generation; },
    identify(nextScope: string) { scope = nextScope; },
    clear() { scope = ""; media.clear(); },
    registerMedia: media.register,
  };
}
