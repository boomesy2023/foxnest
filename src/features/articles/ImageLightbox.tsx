import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useImageZoom } from "./useImageZoom";
import { t } from "../../i18n";

export interface ImageLightboxProps {
  images: string[];
  initialIndex: number;
  onClose: () => void;
  onSave: (src: string) => Promise<void>;
}

/** Full-screen image viewer for article bodies: fit, pinch zoom, swipe, save. */
export function ImageLightbox({ images, initialIndex, onClose, onSave }: ImageLightboxProps) {
  const [index, setIndex] = useState(initialIndex);
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const goNext = useCallback(() => {
    setIndex((current) => (images.length > 1 ? (current + 1) % images.length : current));
  }, [images.length]);
  const goPrev = useCallback(() => {
    setIndex((current) => (images.length > 1 ? (current - 1 + images.length) % images.length : current));
  }, [images.length]);

  const zoom = useImageZoom({ containerRef, onSwipeNext: goNext, onSwipePrev: goPrev });

  useEffect(() => {
    zoom.reset();
    setSaving(false);
  }, [index, zoom.reset]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") goNext();
      else if (event.key === "ArrowLeft") goPrev();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, goNext, goPrev]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(images[index]);
    } finally {
      setSaving(false);
    }
  };

  const src = images[index] ?? "";

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={t("图片预览")}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 py-3 text-[13px]">
        <span className="tabular-nums text-white/70">
          {images.length > 1 ? `${index + 1} / ${images.length}` : t("图片预览")}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-[13px] text-white/90 hover:bg-white/10 disabled:opacity-50"
            onClick={() => void handleSave()}
            disabled={saving}
            aria-label={t("保存图片")}
          >
            <Download size={16} /> {saving ? t("保存中…") : t("保存")}
          </button>
          <button
            type="button"
            className="rounded-md p-2 text-white/90 hover:bg-white/10"
            onClick={onClose}
            aria-label={t("关闭图片预览")}
          >
            <X size={20} />
          </button>
        </div>
      </header>

      <div
        ref={containerRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 pb-3"
        style={{ touchAction: "none" }}
        {...zoom.handlers}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <img
          src={src}
          alt={t("文章图片")}
          draggable={false}
          className="max-h-full max-w-full select-none object-contain shadow-2xl"
          style={{
            transform: `translate(${zoom.transform.x}px, ${zoom.transform.y}px) scale(${zoom.transform.scale})`,
            transformOrigin: "center center",
          }}
        />
        {images.length > 1 && !zoom.zoomed && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label={t("上一张图片")}
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/45 p-2 text-white/80 hover:bg-black/70"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label={t("下一张图片")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/45 p-2 text-white/80 hover:bg-black/70"
            >
              <ChevronRight size={22} />
            </button>
          </>
        )}
      </div>

      <footer className="shrink-0 pb-[max(10px,env(safe-area-inset-bottom))] text-center text-[11px] text-white/50">
        {t("双击缩放 · 双指缩放 · 左右滑动切换")}
      </footer>
    </div>
  );
}
