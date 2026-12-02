import type { ClientResource, ClientPreparedAttachment } from "../api/responses.generated";

/** A scope-owned resource cache. Delivery URLs never identify a resource or a draft. */
export function createClientResources() {
  const resources = new Map<string, ClientResource>(), aliases = new Map<string, string>();
  const listeners = new Set<() => void>();
  let revision = 0, generation = 0;
  function publish() { revision++; for (const listener of listeners) listener(); }
  function register(resource: ClientResource) {
    const before = resources.get(resource.id);
    if (before && Object.keys(resource).every(key => Reflect.get(before, key) === Reflect.get(resource, key))) return;
    resources.set(resource.id, resource); publish();
  }
  function get(reference: string) { return resources.get(aliases.get(reference) ?? reference); }
  return {
    register, get,
    get generation() { return generation; },
    registerAttachment(attachment: ClientPreparedAttachment) {
      const changed = aliases.get(attachment.attachment_id) !== attachment.resource.id;
      aliases.set(attachment.attachment_id, attachment.resource.id);
      const before = revision; register(attachment.resource);
      if (changed && before === revision) publish();
    },
    url(reference: string) { return get(reference)?.url ?? ""; },
    ids() { return [...resources.keys()]; },
    clear() { generation++; if (!resources.size && !aliases.size) return; resources.clear(); aliases.clear(); publish(); },
    getSnapshot: () => revision,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
