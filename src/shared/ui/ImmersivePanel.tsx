import { useState } from "react";
import { ChevronDown, LogOut, Minus, Plus, SlidersHorizontal } from "lucide-react";
import { cn } from "../../lib/cn";
import type { ReadingSettings, ReadingTone } from "../../types";
import {
  READING_LIMITS,
  READING_TONES,
  normalizeReadingSettings,
} from "../../features/articles/immersive/readingSettings";

interface ImmersivePanelProps {
  settings: ReadingSettings;
  onChange: (patch: Partial<ReadingSettings>) => void;
  onClose: () => void;
}

const TONE_SWATCHES: Record<ReadingTone, string> = {
  default: "var(--bg)",
  sepia: "#efe4cc",
  warm: "#faf6ef",
  night: "#12120f",
};

function Stepper({
  label,
  value,
  display,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  const dec = () => onChange(Math.max(min, +(value - step).toFixed(2)));
  const inc = () => onChange(Math.min(max, +(value + step).toFixed(2)));
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[12px] text-[var(--muted)]">{label}</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`减小${label}`}
          disabled={value <= min}
          onClick={dec}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] disabled:opacity-40"
        >
          <Minus size={13} />
        </button>
        <span className="w-12 text-center text-[12px] tabular-nums">{display}</span>
        <button
          type="button"
          aria-label={`增大${label}`}
          disabled={value >= max}
          onClick={inc}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] disabled:opacity-40"
        >
          <Plus size={13} />
        </button>
      </div>
    </div>
  );
}

/** Floating typography controls for immersive reading. */
export function ImmersivePanel({ settings, onChange, onClose }: ImmersivePanelProps) {
  // Collapsed by default: a small hint button so reading stays distraction-free.
  const [expanded, setExpanded] = useState(false);
  const safe = normalizeReadingSettings(settings);

  if (!expanded) {
    return (
      <button
        type="button"
        data-immersive-panel
        aria-label="打开阅读排版设置"
        title="阅读排版设置"
        onClick={() => setExpanded(true)}
        className="fixed bottom-5 right-5 z-[80] flex h-10 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)]/95 px-3 text-[12px] text-[var(--muted)] shadow-xl backdrop-blur transition-colors hover:border-[var(--accent)]/50 hover:text-[var(--text)]"
      >
        <SlidersHorizontal size={15} />
        排版
      </button>
    );
  }

  return (
    <div
      data-immersive-panel
      className="fixed bottom-5 right-5 z-[80] w-[248px] rounded-xl border border-[var(--border)] bg-[var(--surface)]/95 p-3 shadow-2xl backdrop-blur"
    >
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="flex items-center gap-1.5 text-[12px] font-medium"
          title="收起排版面板"
        >
          <SlidersHorizontal size={14} />
          阅读排版
        </button>
        <button
          type="button"
          aria-label="收起排版面板"
          title="收起排版面板"
          onClick={() => setExpanded(false)}
          className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--accent-soft)]"
        >
          <ChevronDown size={14} />
        </button>
      </div>

      <div className="mt-3 space-y-3">
          <Stepper
            label="字号"
            value={safe.readingFontSize}
            display={`${safe.readingFontSize}px`}
            min={READING_LIMITS.fontSize.min}
            max={READING_LIMITS.fontSize.max}
            step={READING_LIMITS.fontSize.step}
            onChange={(readingFontSize) => onChange({ readingFontSize })}
          />
          <Stepper
            label="行距"
            value={safe.readingLineHeight}
            display={safe.readingLineHeight.toFixed(2)}
            min={READING_LIMITS.lineHeight.min}
            max={READING_LIMITS.lineHeight.max}
            step={READING_LIMITS.lineHeight.step}
            onChange={(readingLineHeight) => onChange({ readingLineHeight })}
          />
          <Stepper
            label="宽度"
            value={safe.readingWidth}
            display={`${safe.readingWidth}`}
            min={READING_LIMITS.width.min}
            max={READING_LIMITS.width.max}
            step={READING_LIMITS.width.step}
            onChange={(readingWidth) => onChange({ readingWidth })}
          />
          <div className="border-t border-[var(--border)] pt-2.5">
            <span className="text-[12px] text-[var(--muted)]">底色</span>
            <div className="mt-2 flex items-center gap-2">
              {READING_TONES.map((tone) => (
                <button
                  key={tone.value}
                  type="button"
                  title={tone.label}
                  aria-label={tone.label}
                  onClick={() => onChange({ readingTone: tone.value })}
                  className={cn(
                    "h-7 w-7 rounded-full border-2 transition-transform",
                    safe.readingTone === tone.value
                      ? "scale-110 border-[var(--accent)]"
                      : "border-[var(--border)]",
                  )}
                  style={{ background: TONE_SWATCHES[tone.value] }}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border)] py-1.5 text-[12px] text-[var(--muted)] transition-colors hover:border-[var(--accent)]/50 hover:text-[var(--text)]"
          >
            <LogOut size={13} />
            退出沉浸
            <span className="text-[10px] opacity-60">Esc</span>
          </button>
        </div>
    </div>
  );
}
