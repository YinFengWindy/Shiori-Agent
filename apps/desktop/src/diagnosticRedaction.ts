const secretKey = /^(?:credential|credentials|api[_-]?key|authorization|password|secret|access[_-]?token|refresh[_-]?token)$/i;
const redacted = "[redacted]";

function fields(value: object): Record<string, unknown> {
  if (value instanceof Error) return { ...Object.fromEntries(Object.entries(value)), name: value.name, message: value.message, stack: value.stack, cause: value.cause };
  return Object.fromEntries(Object.entries(value));
}

/** Scrub credential objects and their echoed values before IPC or diagnostic serialization. */
export function redactDiagnosticPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const secrets = new Set<string>(), protectedEdits = new WeakSet<object>();
  let hasProtectedInput = false;
  const inspected = { ordinary: new WeakSet<object>(), credential: new WeakSet<object>(), protected: new WeakSet<object>() };
  function collectProtectedEdit(edit: unknown): void {
    if (!edit || typeof edit !== "object") return;
    const properties = fields(edit);
    if (properties.action !== "replace" || !("value" in properties)) return;
    hasProtectedInput = true;
    protectedEdits.add(edit);
    // An opaque replacement can contain arbitrary keys, including "action".
    // Only the edit discriminator itself is public metadata.
    collect(properties.value, "protected");
  }
  function collectConfigInput(value: unknown): void {
    if (!value || typeof value !== "object") return;
    const properties = fields(value);
    if (!Array.isArray(properties.changes)) return;
    for (const change of properties.changes) {
      if (!change || typeof change !== "object") continue;
      const item = fields(change);
      if (!("value" in item)) continue;
      // A rejected advanced edit may name a new write-only field the client
      // cannot classify yet. Only this formal request's input values are private.
      hasProtectedInput = true;
      protectedEdits.add(change);
      collect(item.value, "protected");
    }
  }
  function collect(value: unknown, mode: keyof typeof inspected = "ordinary"): void {
    if (typeof value === "string") { if (mode !== "ordinary" && value) secrets.add(value); return; }
    const visited = inspected[mode];
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    const properties = fields(value);
    if (properties.method === "plugin.config.patch") collectConfigInput(properties.payload);
    if (typeof properties.candidate_ref === "string" && typeof properties.schema_revision === "string") collectConfigInput(value);
    if (properties.kind === "protected") collectProtectedEdit(properties.edit);
    if (Array.isArray(properties.protected_decisions)) {
      for (const decision of properties.protected_decisions) {
        if (decision && typeof decision === "object") collectProtectedEdit(fields(decision).edit);
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      // In a credential edit, the discriminator is safe but its replacement
      // value must also be removed if an error echoes it elsewhere in the row.
      collect(child, mode === "protected" ? "protected"
        : mode === "credential" && key !== "action" || secretKey.test(key) ? "credential" : "ordinary");
    }
  }
  collect(payload);
  const seen = new WeakSet<object>();
  const scrubText = (text: string) => {
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) text = text.replaceAll(secret, redacted);
    return text;
  };
  function scrubFields(value: object): Record<string, unknown> {
    return Object.fromEntries(Object.entries(fields(value)).map(([key, child]) => {
      // These are the existing main/renderer error fields. An error can echo
      // a protected number/bool without retaining its source shape: omit the
      // raw text instead of replacing common words/digits across the record.
      const rawError = hasProtectedInput && typeof child === "string" && ["message", "stack", "error", "reason"].includes(key);
      return [key, rawError || secretKey.test(key) || key === "value" && protectedEdits.has(value) ? redacted : scrub(child)];
    }));
  }
  function scrub(value: unknown): unknown {
    if (typeof value === "string") return scrubText(value);
    if (!value || typeof value !== "object") return value;
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    if (Array.isArray(value)) return value.map(scrub);
    return scrubFields(value);
  }
  return scrubFields(payload);
}
