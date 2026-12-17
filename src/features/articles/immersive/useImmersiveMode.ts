import { useEffect, type RefObject } from "react";
import { findFocusedParagraph } from "./readingSettings";
import { resolveSwipeNavigation } from "./swipeNavigation";

interface UseImmersiveModeOptions {
  /** Whether immersive mode is currently active. */
  active: boolean;
  /** Where the focus line sits, as a fraction of the viewport height. */
  focusRatio?: number;
  /** Scrollable reader element (used to track paragraph focus and swipes). */
  scrollRef: RefObject<HTMLElement | null>;
  /** Element whose direct children are paragraphs (the .article-body block). */
  bodyRef: RefObject<HTMLElement | null>;
  onEnter: () => void;
  onExit: () => void;
  /** Navigate to the previous / next article (arrow keys on desktop, swipe on touch). */
  onPrev?: () => void;
  onNext?: () => void;
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/** Resolves the element whose children are paragraphs (the .article-body block). */
function focusTarget(body: HTMLElement): HTMLElement {
  return body.classList.contains("article-body")
    ? body
    : (body.querySelector<HTMLElement>(".article-body") ?? body);
}

/** Reads focus-relevant rects from the paragraph-like children of the body. */
function paragraphRects(target: HTMLElement): Array<{ top: number; bottom: number }> {
  const elements = Array.from(target.children).filter((child) => {
    const tag = child.tagName;
    return (
      tag === "P" ||
      tag === "H1" ||
      tag === "H2" ||
      tag === "H3" ||
      tag === "H4" ||
      tag === "H5" ||
      tag === "H6" ||
      tag === "LI" ||
      tag === "BLOCKQUOTE" ||
      tag === "PRE"
    );
  });
  return elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });
}

/**
 * Manages immersive reading mode: keyboard shortcuts (i to enter, Esc to exit,
 * arrow keys to navigate), horizontal swipe navigation on touch devices, a
 * best-effort fullscreen request with graceful degradation, and scroll-based
 * paragraph focusing. The caller renders the visual surface; this hook only
 * owns behavior and DOM state.
 */
export function useImmersiveMode({
  active,
  focusRatio = 0.4,
  scrollRef,
  bodyRef,
  onEnter,
  onExit,
  onPrev,
  onNext,
}: UseImmersiveModeOptions): void {
  // Keyboard shortcuts. Only fire outside text fields to avoid hijacking typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTextEntry(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (!active && event.key.toLowerCase() === "i") {
        event.preventDefault();
        onEnter();
      } else if (active && event.key === "Escape") {
        event.preventDefault();
        onExit();
      } else if (active && event.key === "ArrowLeft" && onPrev) {
        event.preventDefault();
        onPrev();
      } else if (active && event.key === "ArrowRight" && onNext) {
        event.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, onEnter, onExit, onPrev, onNext]);

  // Horizontal swipe on the reader surface navigates articles. Listeners are
  // passive so vertical scrolling is never blocked; resolveSwipeNavigation
  // filters out dominant-vertical gestures before calling a handler.
  useEffect(() => {
    const container = scrollRef.current;
    if (!active || !container || (!onPrev && !onNext)) return;
    let startX: number | null = null;
    let startY = 0;

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        startX = null;
        return;
      }
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (startX === null || event.changedTouches.length === 0) return;
      const touch = event.changedTouches[0];
      const direction = resolveSwipeNavigation(touch.clientX - startX, touch.clientY - startY);
      startX = null;
      // A horizontal drag that selects text (for the note/translation toolbar)
      // is not a page turn — leave it to the selection handlers.
      if (direction && (window.getSelection()?.toString().length ?? 0) > 0) return;
      if (direction === "next") onNext?.();
      else if (direction === "prev") onPrev?.();
    };
    const onTouchCancel = () => {
      startX = null;
    };

    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchend", onTouchEnd, { passive: true });
    container.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [active, scrollRef, onPrev, onNext]);

  // Mark the document so global styles can hide navigation while immersive.
  useEffect(() => {
    document.body.dataset.immersive = active ? "true" : "false";
    return () => {
      delete document.body.dataset.immersive;
    };
  }, [active]);

  // Best-effort fullscreen. WebViews / mobile browsers may reject it — the
  // CSS-based "hide distractions" path still gives a consistent experience.
  useEffect(() => {
    if (!active) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      return;
    }
    const element = scrollRef.current;
    if (element && typeof element.requestFullscreen === "function") {
      void element.requestFullscreen().catch(() => undefined);
    }
  }, [active, scrollRef]);

  // Scroll-based paragraph focus. rAF-throttled; clears focus when inactive.
  useEffect(() => {
    const container = scrollRef.current;
    if (!active || !container) return;
    let frame = 0;

    const update = () => {
      frame = 0;
      const body = bodyRef.current;
      if (!body) return;
      const target = focusTarget(body);
      const focusY = window.innerHeight * focusRatio;
      const focused = findFocusedParagraph(paragraphRects(target), focusY);
      if (focused >= 0) target.setAttribute("data-has-focus", "true");
      else target.removeAttribute("data-has-focus");
      Array.from(target.children).forEach((child, index) => {
        if (index === focused) child.setAttribute("data-immersive-active", "true");
        else child.removeAttribute("data-immersive-active");
      });
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    container.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    update();

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      container.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      const body = bodyRef.current;
      if (body) {
        const target = focusTarget(body);
        target.removeAttribute("data-has-focus");
        Array.from(target.children).forEach((child) =>
          child.removeAttribute("data-immersive-active"),
        );
      }
    };
  }, [active, bodyRef, scrollRef, focusRatio]);
}
