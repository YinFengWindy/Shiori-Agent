import React, { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { MobileButton } from "./MobileUI";

/** Route-owned chat tool frame. A scrollable child can own its viewport with scroll="content". */
export function MobileChatToolPage({ title, onBack, children, actions, scroll = "page", className, headingRef }: {
  title: string;
  onBack(): void;
  children: ReactNode;
  actions?: ReactNode;
  scroll?: "page" | "content";
  className?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const titleId = useId();
  const page = useRef<HTMLElement>(null);
  const defaultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Search owns initial input focus; the phone owns focus across its internal views.
    if (!headingRef && !page.current?.contains(document.activeElement)) defaultHeading.current?.focus({ preventScroll: true });
  }, [headingRef, title]);
  return <section ref={page} className={`mobile-chat-tool-page ${className ?? ""}`} aria-labelledby={titleId}>
    <header className="mobile-role-header mobile-chat-tool-header">
      <MobileButton type="button" variant="paper" size="icon" aria-label="返回" onClick={onBack}><ArrowLeft /></MobileButton>
      <h1 id={titleId} ref={headingRef ?? defaultHeading} tabIndex={-1}>{title}</h1>
      {actions}
    </header>
    <div className="mobile-chat-tool-body" data-scroll={scroll}>{children}</div>
  </section>;
}
