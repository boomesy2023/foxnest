import { useEffect } from "react";
import { isTauri } from "../../lib/db";

export interface ReadingShortcutContext {
  enabled: boolean;
  modalOpen: boolean;
  immersive: boolean;
}

export type ReadingShortcutAction = "prev" | "next" | "back" | null;

type KeyEventLike = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "repeat" | "defaultPrevented"
>;

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Pure key resolver so shortcut rules stay testable without a DOM. */
export function resolveReadingShortcut(
  event: KeyEventLike,
  context: ReadingShortcutContext,
  targetIsEditable: boolean,
): ReadingShortcutAction {
  if (!context.enabled || context.modalOpen || context.immersive) return null;
  if (
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.repeat ||
    targetIsEditable
  ) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === "j") return "next";
  if (key === "k") return "prev";
  if (key === "u") return "back";
  return null;
}

/** True only on desktop Tauri shells; Android WebView and browsers are excluded. */
export function isDesktopShortcutsEnabled(): boolean {
  return (
    typeof navigator !== "undefined" &&
    isTauri() &&
    !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  );
}

/** Desktop-only reading efficiency keys: j/k switch articles, u returns to list. */
export function useDesktopReadingShortcuts(options: ReadingShortcutContext & {
  onPrev: () => void;
  onNext: () => void;
  onBack: () => void;
}): void {
  const { enabled, modalOpen, immersive, onPrev, onNext, onBack } = options;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveReadingShortcut(
        event,
        { enabled, modalOpen, immersive },
        isEditableTarget(event.target),
      );
      if (!action) return;
      event.preventDefault();
      if (action === "prev") onPrev();
      else if (action === "next") onNext();
      else onBack();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, modalOpen, immersive, onPrev, onNext, onBack]);
}
