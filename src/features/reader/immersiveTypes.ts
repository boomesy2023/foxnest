import type { ComponentType, ReactNode, RefObject } from "react";
import type { ReadingSettings } from "../../types";

/** Options accepted by the immersive behavior hook. Shared contract. */
export interface UseImmersiveModeOptions {
  active: boolean;
  focusRatio?: number;
  scrollRef: RefObject<HTMLElement | null>;
  bodyRef: RefObject<HTMLElement | null>;
  onEnter: () => void;
  onExit: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

export interface ImmersivePanelProps {
  settings: ReadingSettings;
  onChange: (patch: Partial<ReadingSettings>) => void;
  onClose: () => void;
}

export interface ImmersiveEntryButtonProps {
  onClick: () => void;
}

/** The full surface an immersive provider must expose. */
/** Attributes applied to the reader surface for the current mode. */
export interface ReaderSurface {
  dataImmersive: string | undefined;
  dataTone: string | undefined;
  style: Record<string, string> | undefined;
  className: string;
  measureClassName: string;
  /** Spread onto chrome the immersive surface hides. */
  hide: Record<string, boolean>;
  /** Spread onto the article body wrapper. */
  body: Record<string, boolean>;
}

/** App-level wrapper; default build passes children through unchanged. */
export interface AppShellProps {
  children: ReactNode;
}

export interface ImmersiveProvider {
  /** Whether this build may offer immersive reading at all. */
  readerExtraAvailable: boolean;
  /** App-level wrapper around the root component. */
  AppShell: ComponentType<AppShellProps>;
  useImmersiveMode: (options: UseImmersiveModeOptions) => void;
  readingCssVars: (settings: ReadingSettings) => Record<string, string>;
  /** Resolves the reader element's mode-dependent attributes. */
  readerSurface: (immersive: boolean, settings: ReadingSettings) => ReaderSurface;
  ImmersiveEntryButton: ComponentType<ImmersiveEntryButtonProps>;
  ImmersivePanel: ComponentType<ImmersivePanelProps>;
}
