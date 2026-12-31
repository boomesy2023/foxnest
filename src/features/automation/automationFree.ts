import type { Article } from "../../types";
import type { AutomationProvider } from "./automationTypes";

/**
 * Default no-op implementation of the automation seam. Every rule is inert,
 * so the free build behaves exactly as before.
 */
function useAutoArchive(): void {
  // no-op
}

export const provider: AutomationProvider = {
  available: false,
  filterArticles: (articles: Article[]) => articles,
  decorateArticleHtml: (html: string) => html,
  shouldAutoFullText: () => false,
  useAutoArchive,
  AutomationPanel: null,
};
