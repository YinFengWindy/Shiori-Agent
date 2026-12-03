const secretKey = /^(?:credential|credentials|api[_-]?key|authorization|password|secret|access[_-]?token|refresh[_-]?token)$/i;
const redacted = "[redacted]";

function fields(value: object): Record<string, unknown> {
  if (value instanceof Error) return { ...Object.fromEntries(Object.entries(value)), name: value.name, message: value.message, stack: value.stack, cause: value.cause };
  return Object.fromEntries(Object.entries(value));
}

/** Scrub credential objects and their echoed values before IPC or diagnostic serialization. */
export function redactDiagnosticPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const secrets = new Set<string>(), inspected = new WeakSet<object>(), inspectedSensitive = new WeakSet<object>();
  function collect(value: unknown, sensitive = false): void {
    if (typeof value === "string") { if (sensitive && value) secrets.add(value); return; }
    const visited = sensitive ? inspectedSensitive : inspected;
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    for (const [key, child] of Object.entries(fields(value))) {
      // In a credential edit, the discriminator is safe but its replacement
      // value must also be removed if an error echoes it elsewhere in the row.
      collect(child, sensitive && key !== "action" || secretKey.test(key));
    }
  }
  collect(payload);
  const seen = new WeakSet<object>();
  const scrubText = (text: string) => {
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) text = text.replaceAll(secret, redacted);
    return text;
  };
  function scrub(value: unknown): unknown {
    if (typeof value === "string") return scrubText(value);
    if (!value || typeof value !== "object") return value;
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    if (Array.isArray(value)) return value.map(scrub);
    return Object.fromEntries(Object.entries(fields(value)).map(([key, child]) => [key, secretKey.test(key) ? redacted : scrub(child)]));
  }
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, secretKey.test(key) ? redacted : scrub(value)]));
}
