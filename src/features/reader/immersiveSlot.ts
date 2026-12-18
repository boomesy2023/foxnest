/**
 * Stable seam between the core reader and its optional extensions.
 * Product code imports extension capabilities only from here, never from a
 * concrete implementation. The `@foxnest/immersive` alias decides which
 * implementation is bundled at build time.
 */
import { provider } from "@foxnest/immersive";

export const readerExtraAvailable = provider.readerExtraAvailable;
export const AppShell = provider.AppShell;
export const useImmersiveMode = provider.useImmersiveMode;
export const readingCssVars = provider.readingCssVars;
export const readerSurface = provider.readerSurface;
export const ImmersiveEntryButton = provider.ImmersiveEntryButton;
export const ImmersivePanel = provider.ImmersivePanel;

export type {
  AppShellProps,
  UseImmersiveModeOptions,
  ImmersivePanelProps,
  ImmersiveEntryButtonProps,
  ReaderSurface,
} from "./immersiveTypes";
