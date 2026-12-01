/** Normalizes session media payloads into renderer-safe file paths. */
export function normalizeSessionMediaPaths(media: unknown): string[] {
  if (!Array.isArray(media)) {
    return [];
  }
  return media
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

/** Keep source positions when unsupported or unavailable media entries are omitted. */
export function indexedSessionMedia(media: unknown): Array<{ index: number; reference: string }> {
  if (!Array.isArray(media)) return [];
  return media.flatMap((value, index) => typeof value === "string" && value.trim()
    ? [{ index, reference: value.trim() }] : []);
}
