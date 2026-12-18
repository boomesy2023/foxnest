import type { ReactNode } from "react";
import type { ReadingSettings } from "../../types";
import type {
  AppShellProps,
  ImmersiveProvider,
  ReaderSurface,
  UseImmersiveModeOptions,
} from "./immersiveTypes";

/**
 * Default no-op implementation of the reader extension seam. Every capability
 * is inert. Changing `readerExtraAvailable` here has no effect because all
 * other exports are no-ops.
 */

/** No-op hook; accepts options for type parity. */
function useImmersiveMode(_options: UseImmersiveModeOptions): void {
  // no-op
}

function readingCssVars(_settings: ReadingSettings): Record<string, string> {
  return {};
}

/** Default builds use the plain reader surface. */
function readerSurface(_immersive: boolean, _settings: ReadingSettings): ReaderSurface {
  return {
    dataImmersive: undefined,
    dataTone: undefined,
    style: undefined,
    className: "h-full overflow-y-auto px-5 py-4 md:px-8 md:py-5",
    measureClassName: "mx-auto w-full max-w-[46rem]",
    hide: {},
    body: {},
  };
}

/** No entry button in the default build. */
const ImmersiveEntryButton = (): null => null;

/** No typography panel in the default build. */
const ImmersivePanel = (): null => null;

/** Default build passes the app through untouched. */
function AppShell({ children }: AppShellProps): ReactNode {
  return children;
}

export const provider: ImmersiveProvider = {
  readerExtraAvailable: false,
  AppShell,
  useImmersiveMode,
  readingCssVars,
  readerSurface,
  ImmersiveEntryButton,
  ImmersivePanel,
};
