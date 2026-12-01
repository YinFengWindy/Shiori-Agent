/** Accepts only user-visible external protocols supported by the desktop shell. */
export function normalizeExternalLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    return url.origin === "null" || !url.hostname ? null : url.toString();
  }
  if (url.protocol === "mailto:" && url.pathname.trim()) {
    return url.toString();
  }
  return null;
}
