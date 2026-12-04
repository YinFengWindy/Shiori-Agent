import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientIdentity, ClientPairingCreated, ClientPairingUpdated } from "../api/responses.generated";
import { registerResponseMedia } from "../session/protocolAdapter";
/** Page-only pairing secret and bound identities, scoped to the admitted connection. */
export function createIdentitiesController(services: ClientApplicationServices) {
  let state = {
    identities: null as ClientIdentity[] | null,
    code: null as ClientPairingCreated | null,
    now: Date.now(),
    loading: false,
    creating: false,
    error: "",
    codeError: "",
    pendingUnbind: null as ClientIdentity | null,
    unbinding: false,
    unbindError: ""
  };
  let life = 0,
    read = 0,
    connected = true,
    latestPairing: ClientPairingUpdated | null = null,
    eventRevision = 0,
    invalidatedPairingRevision = 0;
  let bindings: Set<string> | null = null;
  const listeners = new Set<() => void>(),
    publish = (next: typeof state) => {
      state = next;
      listeners.forEach(fn => fn());
    };
  async function refresh() {
    if (!connected) return;
    const ticket = life,
      version = ++read;
    publish({ ...state, loading: true });
    try {
      const result = await services.request("identities.list", {});
      if (ticket !== life || version !== read) return;
      const keys = new Set(result.identities.map(item => JSON.stringify([item.id, item.bound_at])));
      const newlyBound = bindings && [...keys].some(key => !bindings!.has(key));
      bindings = keys;
      registerResponseMedia(result, services.resources.register);
      publish({
        ...state,
        identities: result.identities,
        code: newlyBound ? null : state.code,
        error: ""
      });
    } catch (error) {
      if (ticket === life && version === read) publish({ ...state, error: errorMessage(error) });
    }
    finally {
      if (ticket === life && version === read) publish({ ...state, loading: false });
    }
  }
  function clear() {
    life++;
    read++;
    latestPairing = null;
    eventRevision++;
    bindings = null;
    publish({
      ...state,
      identities: null,
      code: null,
      loading: false,
      creating: false,
      pendingUnbind: null,
      unbinding: false,
      error: "",
      codeError: "",
      unbindError: ""
    });
  }
  const off = services.subscribeEvents(notification => {
    if (notification.type === "disconnected" || notification.type === "revoked") {
      connected = false;
      clear();
      return;
    }
    if (notification.type === "resync") {
      connected = true;
      if (notification.reason === "connection") clear();
      else {
        // An identity list cannot prove that a skipped pairing event left this secret valid.
        latestPairing = null;
        invalidatedPairingRevision = ++eventRevision;
        publish({ ...state, code: null });
      }
      void refresh();
      return;
    }
    const event = notification.event;
    if (event.method === "identities.updated" || event.method === "accounts.updated") void refresh();
    if (event.method === "identities.pairing.updated") {
      latestPairing = event.payload;
      eventRevision++;
      if (state.code
        && (state.code.pairing_id !== event.payload.pairing_id || event.payload.status !== "created")) publish({ ...state, code: null });
    }
  });
  const timer = setInterval(
    () => {
      const now = Date.now();
      if (state.code) publish({
        ...state,
        now,
        code: Date.parse(state.code.expires_at) <= now ? null : state.code
      });
    },
    1000
  );
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    refresh,
    async createCode() {
      if (!connected || state.creating) return;
      const ticket = life,
        observed = eventRevision;
      publish({
        ...state,
        code: null,
        creating: true,
        codeError: ""
      });
      try {
        const result = await services.request("identities.pairing.create", {});
        if (ticket !== life) return;
        if (observed < invalidatedPairingRevision) return;
        // A safe lifecycle event can overtake the secret response, including consumption.
        if (observed !== eventRevision
          && (latestPairing?.pairing_id !== result.pairing_id || latestPairing.status !== "created")) return;
        const expiry = Date.parse(result.expires_at);
        if (!Number.isFinite(expiry)) throw new Error("配对码到期时间无效");
        publish({
          ...state,
          code: expiry > Date.now() ? result : null,
          now: Date.now()
        });
      } catch (error) {
        if (ticket === life) publish({ ...state, codeError: errorMessage(error) });
      }
      finally {
        if (ticket === life) publish({ ...state, creating: false });
      }
    },
    requestUnbind(identity: ClientIdentity) {
      publish({
        ...state,
        pendingUnbind: identity,
        unbindError: ""
      });
    },
    cancelUnbind() {
      if (!state.unbinding) publish({ ...state, pendingUnbind: null });
    },
    async confirmUnbind() {
      const identity = state.pendingUnbind,
        ticket = life;
      if (!identity || !connected || state.unbinding) return;
      publish({
        ...state,
        unbinding: true,
        unbindError: ""
      });
      try {
        const result = await services.request("identities.unbind", { identity_id: identity.id });
        if (ticket !== life) return;
        if (result.identity_id !== identity.id) throw new Error("身份解除结果不匹配");
        publish({ ...state, pendingUnbind: null });
      } catch (error) {
        if (ticket === life) publish({ ...state, unbindError: errorMessage(error) });
      }
      finally {
        if (ticket === life) {
          publish({ ...state, unbinding: false });
          await refresh();
        }
      }
    },
    dispose() {
      off();
      clearInterval(timer);
      connected = false;
      clear();
    },
  };
}
