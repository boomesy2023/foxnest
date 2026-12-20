import { useCallback, useEffect, useRef, useState } from "react";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

export interface ZoomTransform {
  scale: number;
  x: number;
  y: number;
}

export interface UseImageZoomOptions {
  containerRef: RefObject<HTMLElement | null>;
  onSwipeNext?: () => void;
  onSwipePrev?: () => void;
}

export interface ImageZoomHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  onWheel: (event: ReactWheelEvent<HTMLElement>) => void;
}

export interface UseImageZoomResult {
  transform: ZoomTransform;
  zoomed: boolean;
  handlers: ImageZoomHandlers;
  reset: () => void;
}

interface PointerPoint {
  x: number;
  y: number;
}

interface Gesture {
  mode: "pan" | "pinch";
  startX: number;
  startY: number;
  startTransform: ZoomTransform;
  startDistance: number;
  centerX: number;
  centerY: number;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_THRESHOLD = 60;
const IDENTITY: ZoomTransform = { scale: 1, x: 0, y: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Pointer-driven zoom/pan for the article image lightbox. Keeps all gesture
 * state in refs so pointer moves never wait on a React render; only the
 * committed transform is mirrored into state for styling.
 */
export function useImageZoom({ containerRef, onSwipeNext, onSwipePrev }: UseImageZoomOptions): UseImageZoomResult {
  const [transform, setTransform] = useState<ZoomTransform>(IDENTITY);
  const transformRef = useRef<ZoomTransform>(IDENTITY);
  const pointers = useRef(new Map<number, PointerPoint>());
  const gesture = useRef<Gesture | null>(null);
  const swipeNext = useRef(onSwipeNext);
  const swipePrev = useRef(onSwipePrev);

  useEffect(() => {
    swipeNext.current = onSwipeNext;
    swipePrev.current = onSwipePrev;
  }, [onSwipeNext, onSwipePrev]);

  const commit = useCallback((next: ZoomTransform) => {
    const container = containerRef.current;
    if (!container) {
      transformRef.current = next;
      setTransform(next);
      return;
    }
    const { width, height } = container.getBoundingClientRect();
    const maxX = (width * (next.scale - 1)) / 2;
    const maxY = (height * (next.scale - 1)) / 2;
    const bounded: ZoomTransform = {
      scale: next.scale,
      x: clamp(next.x, -maxX, maxX),
      y: clamp(next.y, -maxY, maxY),
    };
    transformRef.current = bounded;
    setTransform(bounded);
  }, [containerRef]);

  const reset = useCallback(() => {
    pointers.current.clear();
    gesture.current = null;
    transformRef.current = IDENTITY;
    setTransform(IDENTITY);
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = transformRef.current;
    if (pointers.current.size === 1) {
      gesture.current = {
        mode: "pan",
        startX: event.clientX,
        startY: event.clientY,
        startTransform: current,
        startDistance: 0,
        centerX: event.clientX,
        centerY: event.clientY,
      };
      return;
    }
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      gesture.current = {
        mode: "pinch",
        startX: event.clientX,
        startY: event.clientY,
        startTransform: current,
        startDistance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        centerX: (a.x + b.x) / 2,
        centerY: (a.y + b.y) / 2,
      };
    }
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const active = gesture.current;
    if (!active) return;

    if (active.mode === "pinch" && pointers.current.size >= 2) {
      const [a, b] = Array.from(pointers.current.values());
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const scale = clamp(
        (active.startTransform.scale * distance) / active.startDistance,
        MIN_SCALE,
        MAX_SCALE,
      );
      const factor = scale / active.startTransform.scale;
      const centerX = (a.x + b.x) / 2;
      const centerY = (a.y + b.y) / 2;
      commit({
        scale,
        x: active.startTransform.x * factor + (centerX - active.centerX) * (1 - factor),
        y: active.startTransform.y * factor + (centerY - active.centerY) * (1 - factor),
      });
      return;
    }

    if (active.mode === "pan" && pointers.current.size === 1 && active.startTransform.scale > 1) {
      commit({
        scale: active.startTransform.scale,
        x: active.startTransform.x + (event.clientX - active.startX),
        y: active.startTransform.y + (event.clientY - active.startY),
      });
    }
  }, [commit]);

  const finishPointer = useCallback((event: ReactPointerEvent<HTMLElement>, cancelled = false) => {
    const active = gesture.current;
    pointers.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!active) return;

    // A one-finger drag on an unzoomed image acts as a swipe to the neighbour.
    if (!cancelled && active.mode === "pan" && active.startTransform.scale <= 1.01 && pointers.current.size === 0) {
      const dx = event.clientX - active.startX;
      const dy = event.clientY - active.startY;
      if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.3) {
        if (dx < 0) swipeNext.current?.();
        else swipePrev.current?.();
      }
    }

    if (pointers.current.size === 1) {
      const remaining = Array.from(pointers.current.values())[0];
      gesture.current = {
        mode: "pan",
        startX: remaining.x,
        startY: remaining.y,
        startTransform: transformRef.current,
        startDistance: 0,
        centerX: remaining.x,
        centerY: remaining.y,
      };
    } else if (pointers.current.size === 0) {
      gesture.current = null;
      // A pinch that ends below 2x snaps back to the fitted image.
      if (transformRef.current.scale < 1.05) commit(IDENTITY);
    }
  }, [commit]);

  const onDoubleClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    const current = transformRef.current;
    if (current.scale > 1.05) {
      commit(IDENTITY);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const offsetX = event.clientX - (rect.left + rect.width / 2);
    const offsetY = event.clientY - (rect.top + rect.height / 2);
    commit({
      scale: DOUBLE_TAP_SCALE,
      x: -offsetX * (DOUBLE_TAP_SCALE - 1),
      y: -offsetY * (DOUBLE_TAP_SCALE - 1),
    });
  }, [commit]);

  const onWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    event.preventDefault();
    const current = transformRef.current;
    const scale = clamp(current.scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12), MIN_SCALE, MAX_SCALE);
    if (scale < 1.05) {
      commit(IDENTITY);
      return;
    }
    commit({ scale, x: current.x, y: current.y });
  }, [commit]);

  return {
    transform,
    zoomed: transform.scale > 1.05,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPointer,
      onPointerCancel: (event) => finishPointer(event, true),
      onDoubleClick,
      onWheel,
    },
    reset,
  };
}
