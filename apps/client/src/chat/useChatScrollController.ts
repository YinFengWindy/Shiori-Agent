import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import {
  getChatScrollAnimationDuration,
  getChatScrollAnimationTop,
  getChatScrollMaxTop,
  getChatScrollTargetTop,
  getChatSessionRestoreScrollTop,
  rememberChatSessionScrollState,
  type ChatSessionScrollState,
} from "./chatScrollController";
import { prefersReducedMotion } from "../shared/reducedMotion";

type UseChatScrollControllerArgs = {
  conversationListRef: React.RefObject<HTMLDivElement | null>;
  sessionKey: string;
  sessionScrollStates?: Map<string, ChatSessionScrollState>;
};

/** Scrolls a mounted message and reports when its navigation animation settles. */
export type ChatMessageNavigationScroller = (
  target: HTMLElement,
  onSettled: () => void,
) => void;

/** Owns interruptible bottom scrolling so virtual row measurement cannot cancel a long jump. */
export function useChatScrollController({
  conversationListRef,
  sessionKey,
  sessionScrollStates,
}: UseChatScrollControllerArgs) {
  const animationFrameRef = useRef<number | null>(null);
  const isAutoScrollingRef = useRef(false);
  const expectedScrollTopRef = useRef<number | null>(null);
  const animationSettledRef = useRef<(() => void) | null>(null);
  const [localStates] = useState(() => new Map<string, ChatSessionScrollState>());
  const states = sessionScrollStates ?? localStates;
  const sessionKeyRef = useRef(sessionKey);

  const stopAnimation = useCallback((settle: boolean) => {
    if (animationFrameRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(animationFrameRef.current);
    }
    animationFrameRef.current = null;
    expectedScrollTopRef.current = null;
    isAutoScrollingRef.current = false;
    const onSettled = animationSettledRef.current;
    animationSettledRef.current = null;
    if (settle) {
      onSettled?.();
    }
  }, []);

  const cancelAnimation = useCallback(() => {
    stopAnimation(false);
  }, [stopAnimation]);

  /** Releases an interrupted navigation and cancels its remaining animation frames. */
  const cancelScroll = useCallback(() => stopAnimation(true), [stopAnimation]);

  const rememberSessionScroll = useCallback(() => {
    const container = conversationListRef.current;
    if (!container) return;
    rememberChatSessionScrollState(
      states,
      sessionKeyRef.current,
      container.scrollTop,
      container.scrollHeight,
      container.clientHeight,
    );
  }, [conversationListRef, states]);

  useLayoutEffect(() => {
    if (sessionKeyRef.current !== sessionKey) {
      // Row refs have already measured the destination by this point. Preserve
      // the outgoing session snapshot recorded by its actual scroll events.
      cancelAnimation();
    }
    sessionKeyRef.current = sessionKey;
  }, [cancelAnimation, sessionKey]);

  const restoreSessionScroll = useCallback((targetSessionKey: string) => {
    const state = states.get(targetSessionKey);
    const container = conversationListRef.current;
    if (!state || !container) return null;
    cancelAnimation();
    container.scrollTop = getChatSessionRestoreScrollTop(
      state,
      container.scrollHeight,
      container.clientHeight,
    );
    return state;
  }, [cancelAnimation, conversationListRef, states]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const container = conversationListRef.current;
    if (!container) return;

    // Measurements can arrive while the animation is running. The animation
    // reads the latest target on every frame, so an auto snap here would make
    // a long scroll visibly teleport.
    if (behavior === "auto") {
      if (isAutoScrollingRef.current) return;
      cancelAnimation();
      container.scrollTop = getChatScrollMaxTop(container);
      rememberSessionScroll();
      return;
    }

    if (typeof window === "undefined") return;
    stopAnimation(true);
    const startTop = container.scrollTop;
    const distance = Math.max(0, getChatScrollMaxTop(container) - startTop);
    // Reduced motion: a "smooth" request lands instantly, like a short hop.
    if (distance <= 1 || prefersReducedMotion()) {
      expectedScrollTopRef.current = getChatScrollMaxTop(container);
      container.scrollTop = getChatScrollMaxTop(container);
      rememberSessionScroll();
      return;
    }

    const startedAt = window.performance.now();
    const duration = getChatScrollAnimationDuration(distance);
    isAutoScrollingRef.current = true;
    expectedScrollTopRef.current = startTop;

    const animate = (now: number) => {
      const currentContainer = conversationListRef.current;
      if (!currentContainer) {
        cancelAnimation();
        return;
      }
      const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
      const targetTop = getChatScrollMaxTop(currentContainer);
      const nextScrollTop = getChatScrollAnimationTop(startTop, targetTop, progress);
      expectedScrollTopRef.current = nextScrollTop;
      currentContainer.scrollTop = nextScrollTop;
      if (progress >= 1) {
        expectedScrollTopRef.current = getChatScrollMaxTop(currentContainer);
        currentContainer.scrollTop = getChatScrollMaxTop(currentContainer);
        rememberSessionScroll();
        stopAnimation(true);
        return;
      }
      animationFrameRef.current = window.requestAnimationFrame(animate);
    };

    animationFrameRef.current = window.requestAnimationFrame(animate);
  }, [cancelAnimation, conversationListRef, rememberSessionScroll, stopAnimation]);

  const scrollToMessage = useCallback<ChatMessageNavigationScroller>((target, onSettled) => {
    const container = conversationListRef.current;
    if (!container || typeof window === "undefined") {
      onSettled();
      return;
    }

    stopAnimation(false);
    const getTargetScrollTop = (currentContainer: HTMLDivElement) => {
      const containerRect = currentContainer.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      return getChatScrollTargetTop({
        currentScrollTop: currentContainer.scrollTop,
        containerTop: containerRect.top,
        containerHeight: currentContainer.clientHeight,
        targetTop: targetRect.top,
        targetHeight: targetRect.height,
        maxTop: getChatScrollMaxTop(currentContainer),
      });
    };
    const startTop = container.scrollTop;
    const initialTargetTop = getTargetScrollTop(container);
    const distance = Math.abs(initialTargetTop - startTop);
    if (distance <= 1 || prefersReducedMotion()) {
      container.scrollTop = initialTargetTop;
      onSettled();
      return;
    }

    const startedAt = window.performance.now();
    const duration = getChatScrollAnimationDuration(distance);
    animationSettledRef.current = onSettled;
    isAutoScrollingRef.current = true;
    expectedScrollTopRef.current = startTop;

    const animate = (now: number) => {
      const currentContainer = conversationListRef.current;
      if (
        !currentContainer
        || !target.isConnected
      ) {
        // A removed target cannot resume; settle so navigation releases its pin.
        stopAnimation(true);
        return;
      }
      const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
      const targetTop = getTargetScrollTop(currentContainer);
      const nextScrollTop = getChatScrollAnimationTop(startTop, targetTop, progress);
      expectedScrollTopRef.current = nextScrollTop;
      currentContainer.scrollTop = nextScrollTop;
      if (progress >= 1) {
        currentContainer.scrollTop = getTargetScrollTop(currentContainer);
        stopAnimation(true);
        return;
      }
      animationFrameRef.current = window.requestAnimationFrame(animate);
    };

    animationFrameRef.current = window.requestAnimationFrame(animate);
  }, [conversationListRef, stopAnimation]);

  useEffect(() => {
    const container = conversationListRef.current;
    if (!container) return undefined;

    const interruptAnimation = () => stopAnimation(true);
    const handleScroll = () => rememberSessionScroll();
    window.addEventListener("wheel", interruptAnimation, { passive: true });
    window.addEventListener("touchstart", interruptAnimation, { passive: true });
    window.addEventListener("pointerdown", interruptAnimation, { passive: true });
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("wheel", interruptAnimation);
      window.removeEventListener("touchstart", interruptAnimation);
      window.removeEventListener("pointerdown", interruptAnimation);
      container.removeEventListener("scroll", handleScroll);
    };
  }, [conversationListRef, rememberSessionScroll, stopAnimation]);

  return { isAutoScrollingRef, restoreSessionScroll, scrollToBottom, scrollToMessage, cancelScroll };
}
