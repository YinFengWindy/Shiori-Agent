/** The part of the trigger button's rect the popover is placed against. */
export type ChatComposerPopoverAnchorRect = Pick<DOMRect, "left" | "right" | "top">;

/** Which edge of the trigger the popover lines up with. */
export type ChatComposerPopoverAlign = "start" | "end";

/** Space kept between a popover and any window edge. */
const viewportMargin = 8;

/**
 * Positions a composer popover (model menu, emoji panel) above its trigger in
 * window coordinates, for a `position: fixed` panel portalled to the body so
 * no clipping ancestor (the composer card is `overflow: hidden`) can cut it.
 *
 * - `align: "start"` lines the panel's left edge up with the trigger's, `"end"`
 *   its right edge with the trigger's right edge; either way the left edge is
 *   clamped so a narrow window never pushes the panel off-screen.
 * - `bottom` sits `gap` px above the trigger, so the panel grows upward.
 * - `maxHeight` is the room between the trigger and the top of the window: a
 *   short window makes the panel scroll inside itself instead of running off
 *   the top.
 */
export function getChatComposerPopoverPosition(
  anchor: ChatComposerPopoverAnchorRect,
  viewport: { width: number; height: number },
  popoverWidth: number,
  { align = "start", gap = 4 }: { align?: ChatComposerPopoverAlign; gap?: number } = {},
) {
  const preferredLeft = align === "end" ? anchor.right - popoverWidth : anchor.left;
  const spaceAbove = anchor.top - gap - viewportMargin;
  return {
    left: `clamp(var(--phone-left, ${viewportMargin}px), ${preferredLeft}px, calc(${viewport.width - popoverWidth}px - var(--phone-right, ${viewportMargin}px)))`,
    bottom: viewport.height - anchor.top + gap,
    // Body portals inherit native insets even when the system bars change while open.
    maxHeight: `max(var(--composer-popover-min-height, 120px), calc(${spaceAbove}px - var(--client-top, 0px) - var(--mobile-safe-top, env(safe-area-inset-top, 0px))))`,
  };
}

/** Result of `getChatComposerPopoverPosition`, applied as fixed-position inline style. */
export type ChatComposerPopoverPosition = ReturnType<typeof getChatComposerPopoverPosition>;
