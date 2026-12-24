import type { ComponentType } from "react";

/**
 * Default no-op implementation of the optional account extension seam.
 * The `@foxnest/account-panel` alias swaps this for a local overlay at build time.
 */
export interface AccountUi {
  SettingsEntry: ComponentType<{ onOpenLogin: () => void }>;
  LoginPage: ComponentType<{ onClose: () => void }>;
}

const Empty: ComponentType = () => null;

export const accountUi: AccountUi = {
  SettingsEntry: Empty,
  LoginPage: Empty,
};
