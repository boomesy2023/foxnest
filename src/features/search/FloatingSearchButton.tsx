import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "../../lib/cn";
import { t } from "../../i18n";

type Side = "left" | "right";

interface FabPosition {
  side: Side;
  /** Distance from the viewport top to the button's top edge, in pixels. */
  top: number;
}

const STORAGE_KEY = "foxnest.searchFab.position";
const EDGE_GAP = 16;
const BUTTON_SIZE = 52;
const TOP_MIN = 72; // keep clear of the header
const NAV_RESERVE = 88; // mobile bottom nav
const PLAYER_EXTRA = 72; // additional space when the podcast player is showing

function clampTop(top: number, reserve: number): number {
  const max = Math.max(TOP_MIN, window.innerHeight - reserve - BUTTON_SIZE);
  return Math.min(max, Math.max(TOP_MIN, top));
}

function defaultPosition(reserve: number): FabPosition {
  return { side: "right", top: clampTop(window.innerHeight - 180, reserve) };
}

function loadPosition(reserve: number): FabPosition {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FabPosition>;
      if (
        (parsed.side === "left" || parsed.side === "right") &&
        typeof parsed.top === "number" &&
        Number.isFinite(parsed.top)
      ) {
        return { side: parsed.side, top: clampTop(parsed.top, reserve) };
      }
    }
  } catch {
    // Corrupt or unavailable storage — fall back to the default.
  }
  return defaultPosition(reserve);
}

interface DragStart {
  pointerId: number;
  clientX: number;
  clientY: number;
  /** Pointer offset from the button centre, so the button doesn't jump. */
  grabX: number;
  grabY: number;
  moved: boolean;
}

interface FloatingSearchButtonProps {
  onClick: () => void;
  /** Raise the button when a bottom bar (e.g. podcast player) is visible. */
  hasPlayer?: boolean;
}

/**
 * Floating search trigger. Tap to open search; drag to move it anywhere and
 * release to snap to the nearest horizontal edge. The chosen side and vertical
 * position are remembered across sessions, so left- or right-handed users can
 * park it where it feels natural.
 */
export function FloatingSearchButton({ onClick, hasPlayer = false }: FloatingSearchButtonProps) {
  const reserve = NAV_RESERVE + (hasPlayer ? PLAYER_EXTRA : 0);
  const [position, setPosition] = useState<FabPosition>(() => loadPosition(reserve));
  const [dragCentre, setDragCentre] = useState<{ x: number; y: number } | null>(null);
  const startRef = useRef<DragStart | null>(null);

  // Re-clamp after a rotation, resize, or when the player appears/disappears so
  // the button stays reachable and never hides behind a bottom bar.
  useEffect(() => {
    const onResize = () => setPosition((prev) => ({ ...prev, top: clampTop(prev.top, reserve) }));
    window.addEventListener("resize", onResize);
    onResize();
    return () => window.removeEventListener("resize", onResize);
  }, [reserve]);

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    startRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      grabX: event.clientX - (rect.left + rect.width / 2),
      grabY: event.clientY - (rect.top + rect.height / 2),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = startRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.clientX;
    const dy = event.clientY - start.clientY;
    if (!start.moved && Math.hypot(dx, dy) < 6) return; // tolerate small taps
    start.moved = true;
    setDragCentre({
      x: event.clientX - start.grabX,
      y: Math.min(
        window.innerHeight - reserve + BUTTON_SIZE / 2,
        Math.max(TOP_MIN + BUTTON_SIZE / 2, event.clientY - start.grabY),
      ),
    });
  };

  const finishDrag = (event: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const start = startRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    startRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (!cancelled && !start.moved) {
      onClick();
      return;
    }
    if (!cancelled) {
      const centreX = event.clientX - start.grabX;
      const centreY = event.clientY - start.grabY;
      const next: FabPosition = {
        side: centreX < window.innerWidth / 2 ? "left" : "right",
        top: clampTop(centreY - BUTTON_SIZE / 2, reserve),
      };
      setPosition(next);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Position still applies for this session even if it can't be saved.
      }
    }
    setDragCentre(null);
  };

  const style: React.CSSProperties = {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    ...(dragCentre
      ? { left: dragCentre.x - BUTTON_SIZE / 2, top: dragCentre.y - BUTTON_SIZE / 2 }
      : position.side === "left"
        ? { left: EDGE_GAP, top: position.top }
        : { right: EDGE_GAP, top: position.top }),
  };

  return (
    <button
      type="button"
      aria-label={t("搜索本地文章（拖动可调整位置）")}
      title={t("点击搜索，拖动可调整位置")}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishDrag(event)}
      onPointerCancel={(event) => finishDrag(event, true)}
      style={style}
      className={cn(
        "fixed z-30 flex touch-none select-none items-center justify-center rounded-full",
        "bg-[var(--accent)] text-[var(--surface)] shadow-lg shadow-black/25",
        "ring-1 ring-black/5 transition-shadow active:shadow-xl",
        dragCentre ? "cursor-grabbing" : "cursor-grab",
      )}
    >
      <Search size={22} strokeWidth={2.2} />
    </button>
  );
}
