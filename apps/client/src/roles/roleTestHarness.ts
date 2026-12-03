import { createChatContextOwner } from "../chat/chatContextOwner";
import assert from "node:assert/strict";
import { createClientApi } from "../api/clientApi";
import { createClientSessionStore } from "../session/clientSessionStore";
import { createClientResources } from "../resources/clientResources";
import type { ClientRole } from "../api/responses.generated";
import type { ClientMethod } from "../api/requests.generated";
/** Role fixture with the real generated shape. */
export function testRole(id = "joye"): ClientRole { return { id, name: id, description: "", system_prompt: "role rules", background: "", profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "role rules", response_constraints: "", nickname: "" } }, runtime_config: {}, memory_init_state: {}, avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null, illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, plugin_state: {}, created_at: "", updated_at: "" }; }
/** Explicitly controlled response permits testing late writes and authorization changes. */
export function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void; return { promise: new Promise<T>((yes, no) => { resolve = yes; reject = no; }), resolve, reject }; }
/** Wire decoder and real session store; no duplicate fake domain owner. */
export function roleHarness() {
    const pending: Array<{
        method: ClientMethod;
        payload: Record<string, unknown>;
        reply: ReturnType<typeof deferred<unknown>>;
    }> = [];
    const api = createClientApi((method, payload) => { const reply = deferred<unknown>(); pending.push({ method, payload, reply }); return reply.promise; });
    const storage: Storage = { length: 0, clear() { }, getItem() { return null; }, key() { return null; }, removeItem() { }, setItem() { } };
    const sessions = createClientSessionStore({ request: api.request, storage, scope: () => "instance:owner" });
    const services = { context: createChatContextOwner({request: api.request, sessions}), request: api.request, sessions, resources: createClientResources(), subscribeEvents: sessions.subscribeEvents };
    return { services, async next(method: ClientMethod) { await new Promise<void>(resolve => setImmediate(resolve)); const index = pending.findIndex(item => item.method === method); assert.notEqual(index, -1, `expected ${method}`); const [item] = pending.splice(index, 1); return { payload: item.payload, ok(payload: unknown) { item.reply.resolve({ id: "request", type: "response", method, payload, error: null }); }, reject: item.reply.reject }; }, pending };
}
/** Resource descriptor for presentation fixtures; its ID deliberately stays stable. */
export function testResource(id = "resource"): import("../api/responses.generated").ClientResource { return { id, version: "1", name: "image.png", mime_type: "image/png", kind: "image", size_bytes: 1, source_id: null, availability: "available", url: `asset://${id}` }; }
/** Fill generated card fields while allowing each test to vary only its scenario. */
export function testCardPreview(): import("./types").RoleCardImportPreview { return { import_id: "preview", name: "role", description: "", system_prompt: "rules", profile: testRole().profile, provenance: null, report: { adapted_fields: [], discarded_fields: [], unsupported_macros: [], unsupported_resources: [], unsupported_rules: [] }, assets: [] }; }
/** Decoded import asset with explicit unavailable preview by default. */
export function testCardAsset(): import("./types").RoleCardImportAsset { return { asset_id: "asset", kind: "emotion", name: null, path: "", media_type: null, size: null, preview_resource: null }; }
/** Complete formal role resource slots for legacy test data. */
export function completeTestRole(value: Partial<ClientRole>): ClientRole {
    const role = { ...testRole(), ...value };
    return { ...role,
        avatar_resource: role.avatar_abs ? testResource(role.avatar_abs) : null,
        chat_background_resource: role.chat_background_abs ? testResource(role.chat_background_abs) : null,
        illustration_resources: role.illustrations.map((asset_key, index) => ({ asset_key, resource: testResource(role.illustrations_abs[index] ?? asset_key) })) };
}
/** Minimal explicit device operations for owner lifetime probes. */
export function testHost(overrides: Partial<import("../platform/ClientHost").ClientHost> = {}): import("../platform/ClientHost").ClientHost {
    return { assetUrl: reference => `asset://${reference}`, mediaInfo: () => undefined, subscribeResources: () => () => { }, resourceSnapshot: () => 0, filePolicy: async () => { throw new Error("unused"); }, selectFiles: async () => [], importFiles: async () => [], prepareFile: async () => { throw new Error("unused"); }, releaseSelection() { }, registerAttachment() { }, discardAttachments: async () => { }, describeAttachments: async () => { }, saveResource: async () => ({ status: "cancelled" }), openResource: async () => { }, openExternal: async () => { }, reportError() { }, ...overrides };
}
