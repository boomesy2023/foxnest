/**
 * Stable seam between the core settings/app UI and its optional account
 * extension. Product code imports only from here; the `@foxnest/account-panel`
 * alias decides which implementation is bundled at build time.
 */
import { accountUi } from "@foxnest/account-panel";

export const AccountSettingsEntry = accountUi.SettingsEntry;
export const AccountLoginPage = accountUi.LoginPage;
