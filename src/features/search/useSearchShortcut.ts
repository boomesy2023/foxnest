import { useEffect } from "react";

/**
 * Reprograms Cmd/Ctrl+F to open the in-app search panel instead of the
 * browser / WebView find bar.
 *
 * The listener lives in the renderer, so it only fires while the app window is
 * focused — exactly the scope an in-app shortcut should have.
 */
export function useSearchShortcut(onTrigger: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      onTrigger();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onTrigger]);
}
