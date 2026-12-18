import { useLayoutEffect } from "react";
import { isMobileClient } from "../mobile/MobileUI";

/** Keep body portals in the visible part of the shell when the keyboard resizes or pans it. */
export function useWebViewport() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const touchPhone = window.matchMedia("(pointer: coarse) and (hover: none) and ((max-width: 720px) or (max-height: 520px))");
    const update = () => {
      root.toggleAttribute("data-phone", isMobileClient() || touchPhone.matches);
      root.style.setProperty("--client-height", `${viewport?.height ?? window.innerHeight}px`);
      root.style.setProperty("--client-top", `${viewport?.offsetTop ?? 0}px`);
    };
    // Only cancel the browser default. Message rows still own their long-press actions.
    const contextMenu = (event: MouseEvent) => {
      if (!root.hasAttribute("data-phone")) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      event.preventDefault();
    };
    const preventPageZoom = (event: Event) => {
      if (root.hasAttribute("data-phone")) event.preventDefault();
    };
    update();
    touchPhone.addEventListener("change", update);
    window.addEventListener("resize", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    document.addEventListener("contextmenu", contextMenu);
    // WebKit exposes pinch gestures separately from pointer touch-action.
    document.addEventListener("gesturestart", preventPageZoom, { passive: false });
    return () => {
      touchPhone.removeEventListener("change", update);
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      document.removeEventListener("contextmenu", contextMenu);
      document.removeEventListener("gesturestart", preventPageZoom);
      root.removeAttribute("data-phone");
      root.style.removeProperty("--client-height");
      root.style.removeProperty("--client-top");
    };
  }, []);
}
