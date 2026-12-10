const edgeInset = 32;
const axisSlop = 10;
const swipeDistance = 56;
const horizontalBias = 1.5;
// Whole-row destinations support both swiping and tapping. Standalone controls own their gestures.
const dragOwner = [
  "button:not([data-chat-role-row], .mobile-role-person-main, .mobile-row)",
  "input", "textarea", "select", "label", "a[href]", "dialog", '[role="dialog"]',
  '[contenteditable]:not([contenteditable="false"])', '[draggable="true"]',
  '[role="slider"]', '[role="switch"]', '[role="scrollbar"]',
].join(",");

/** Recognize a single horizontal stroke over home content while leaving taps and scrolling native. */
export function bindMobileHomeSwipe(surface: HTMLElement, onSwipe: (step: -1 | 1) => void) {
  const doc = surface.ownerDocument;
  let start: Touch | null = null;
  const cancel = () => { start = null; };

  function begin(event: TouchEvent) {
    cancel();
    const target = event.target;
    if (event.touches.length !== 1 || !(target instanceof Element) || !surface.contains(target) || target.closest(dragOwner)) return;
    const finger = event.touches[0];
    if (finger.clientX <= edgeInset || finger.clientX >= window.innerWidth - edgeInset ||
        finger.clientY <= edgeInset || finger.clientY >= window.innerHeight - edgeInset) return;
    start = finger;
  }

  function horizontal(finger: Touch) {
    if (!start || finger.identifier !== start.identifier) return false;
    const dx = Math.abs(finger.clientX - start.clientX);
    const dy = Math.abs(finger.clientY - start.clientY);
    return dy * horizontalBias <= dx;
  }

  function move(event: TouchEvent) {
    if (!start) return;
    const finger = event.touches[0];
    // Once a scroll has started, turning sideways must not turn it into navigation.
    if (event.touches.length !== 1 || finger.identifier !== start.identifier ||
        (Math.abs(finger.clientY - start.clientY) >= axisSlop && !horizontal(finger))) cancel();
  }

  function finish(event: TouchEvent) {
    const finger = event.changedTouches[0];
    if (start && !event.touches.length && finger && horizontal(finger)) {
      const dx = finger.clientX - start.clientX;
      if (Math.abs(dx) >= swipeDistance && doc.getSelection()?.isCollapsed !== false) {
        // List rows are also buttons. A completed swipe must not activate the row underneath.
        if (event.cancelable) event.preventDefault();
        onSwipe(dx < 0 ? 1 : -1);
      }
    }
    cancel();
  }

  // Observe the second finger even if it lands outside the page (e.g. on the tab bar).
  doc.addEventListener("touchstart", begin, { passive: true, capture: true });
  surface.addEventListener("touchmove", move, { passive: true, capture: true });
  surface.addEventListener("touchend", finish, { passive: false, capture: true });
  surface.addEventListener("touchcancel", cancel, true);
  return () => {
    doc.removeEventListener("touchstart", begin, true);
    surface.removeEventListener("touchmove", move, true);
    surface.removeEventListener("touchend", finish, true);
    surface.removeEventListener("touchcancel", cancel, true);
  };
}
