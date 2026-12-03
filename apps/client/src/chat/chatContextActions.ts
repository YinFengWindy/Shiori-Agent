/** Match the existing host command head, including case and bot addressing. */
export function isCompactCommand(content: string) {
  return content.trim().split(/\s+/, 1)[0]?.toLowerCase().split("@", 1)[0] === "/compact";
}
