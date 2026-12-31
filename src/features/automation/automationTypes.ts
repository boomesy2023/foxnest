import type { ComponentType } from "react";
import type { Article } from "../../types";

export type KeywordAction = "highlight" | "hide";

export interface KeywordRule {
  id: string;
  keyword: string;
  action: KeywordAction;
}

export interface AutomationSettings {
  /** Feeds whose articles automatically fetch full text when opened. */
  autoFullTextFeedIds: string[];
  /** Keyword rules for highlighting or hiding articles. */
  keywordRules: KeywordRule[];
  /** Auto-archive read & unstarred & note-free articles older than N days; 0 disables. */
  autoArchiveReadAfterDays: number;
}

export interface AutomationPanelProps {
  onClose?: () => void;
}

/** Contract shared by the inert free stub and the private Pro overlay. */
export interface AutomationProvider {
  available: boolean;
  filterArticles: (articles: Article[]) => Article[];
  decorateArticleHtml: (html: string) => string;
  shouldAutoFullText: (feedId: string) => boolean;
  useAutoArchive: () => void;
  AutomationPanel: ComponentType<AutomationPanelProps> | null;
}
