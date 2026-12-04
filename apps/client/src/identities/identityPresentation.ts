/** Whole-second pairing lifetime display; never a negative countdown. */
export function formatCountdown(remainingMs: number) {
 const seconds = Math.max(0, Math.floor(remainingMs / 1000));
 return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
