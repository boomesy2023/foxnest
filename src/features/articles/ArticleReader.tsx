import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, ExternalLink, Star, RefreshCw, FileText, Headphones, Sparkles, StickyNote, Languages, Share2, X } from "lucide-react";
import { isTauri, openExternalUrl } from "../../lib/db";
import { shareArticle, shareArticleWithSource, saveImage, copyText } from "../../lib/share";
import { imageFileName, saveImageSource } from "../../lib/imageSave";
import { ImageLightbox } from "./ImageLightbox";
import type { FullTextErrorInfo } from "./fullTextErrors";
import { renderShareCard, SHARE_CARD_STYLE_LIST } from "../sharing/shareCard";
import type { ShareCardStyle } from "../../types";
import { useAppStore } from "../../store/useAppStore";
import { Button } from "../../shared/ui/Button";
import { SummaryCard } from "../../shared/ui/SummaryCard";
import {
  readerExtraAvailable,
  useImmersiveMode,
  readerSurface,
  ImmersiveEntryButton,
  ImmersivePanel,
} from "../reader/immersiveSlot";
import { isDesktopShortcutsEnabled, useDesktopReadingShortcuts } from "../reader/useReadingShortcuts";
import {
  SUMMARY_STYLES,
  summarizeArticle,
  type SummaryStyle,
} from "../translation/summaryService";
import { formatDistanceToNow } from "date-fns";
import { zhCN } from "date-fns/locale";
import { displayText } from "../../lib/textDisplay";
import { formatArticleHtml, stripHtml, truncate } from "../../lib/utils";
import { provider as automation } from "@foxnest/automation";
import { isPodcastEpisode, type Article } from "../../types";
import { EpisodeAudio } from "../podcast/EpisodeAudio";
import { formatClock, parseChapterTime } from "../podcast/format";
import { usePlayerStore } from "../podcast/playerStore";
import { episodeFromArticle } from "../podcast/types";
import {
  AlreadyTargetLanguageError,
  translateFullText,
  translateSelection,
  type TranslationResult,
} from "../translation/translationService";
import { isAlreadyTargetLanguage, targetLabel } from "../translation/languageDetect";
import { t } from "../../i18n";

interface TranslationPopup {
  quote: string;
  x: number;
  y: number;
  loading: boolean;
  result?: TranslationResult;
  error?: string;
  notice?: string;
}

interface TranslationView {
  title: string;
  body: string;
}

export function ArticleReader({ queue, onBack }: { queue: Article[]; onBack?: () => void }) {
  const settings = useAppStore((s) => s.settings);
  const setShareCardStyleSetting = useAppStore((s) => s.setShareCardStyle);
  const selectedId = useAppStore((s) => s.selectedArticleId);
  const selectArticle = useAppStore((s) => s.selectArticle);
  const saveReadingProgress = useAppStore((s) => s.saveReadingProgress);
  const articles = useAppStore((s) => s.articles);
  const toggleRead = useAppStore((s) => s.toggleRead);
  const toggleStarred = useAppStore((s) => s.toggleStarred);
  const fullTextLoadingId = useAppStore((s) => s.fullTextLoadingId);
  const loadFullText = useAppStore((s) => s.loadFullText);
  const addNote = useAppStore((s) => s.addNote);
  const saveArticleSummary = useAppStore((s) => s.saveArticleSummary);
  const updateReadingSettings = useAppStore((s) => s.updateReadingSettings);
  const autoFullTextArticle = articles.find((item) => item.id === selectedId);
  useEffect(() => {
    if (!autoFullTextArticle) return;
    if (!automation.shouldAutoFullText(autoFullTextArticle.feedId)) return;
    if (
      autoFullTextArticle.fullContent ||
      autoFullTextArticle.fullContentHtml ||
      autoFullTextArticle.fullContentFetchedAt > 0 ||
      fullTextLoadingId === autoFullTextArticle.id
    ) return;
    void loadFullText(autoFullTextArticle.id);
  }, [autoFullTextArticle, fullTextLoadingId, loadFullText]);
  const showToast = useAppStore((s) => s.showToast);
  const bodyRef = useRef<HTMLDivElement>(null);
  const fullBodyRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLElement>(null);
  const translationCache = useRef(new Map<string, TranslationView>());
  const [selectionNote, setSelectionNote] = useState<{ quote: string; x: number; y: number } | null>(null);
  const [translationPopup, setTranslationPopup] = useState<TranslationPopup | null>(null);
  const [translationView, setTranslationView] = useState<TranslationView | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translationProgress, setTranslationProgress] = useState("");
  const [translationError, setTranslationError] = useState("");
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [fullSummaryOpen, setFullSummaryOpen] = useState(false);
  const [summaryStyle, setSummaryStyle] = useState<SummaryStyle>("tldr");
  const [summarizing, setSummarizing] = useState(false);
  const [summaryProgress, setSummaryProgress] = useState("");
  const [summaryError, setSummaryError] = useState("");
  const [fullTextOpen, setFullTextOpen] = useState(false);
  const [fullTextError, setFullTextError] = useState<FullTextErrorInfo | null>(null);
  const [fullTextSource, setFullTextSource] = useState<"web" | "rss" | null>(null);
  const [immersive, setImmersive] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [shareMenuPos, setShareMenuPos] = useState<{ left: number; top: number } | null>(null);
  const shareBtnRef = useRef<HTMLDivElement>(null);
  const [shareCardPreview, setShareCardPreview] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const [shareCardStyle, setShareCardStyle] = useState<ShareCardStyle>(settings.shareCardStyle);
  // Latest data used to regenerate the preview when the user switches style.
  const shareCardDataRef = useRef<{ title: string; summary: string; siteName: string } | null>(null);
  // Set while the pointer is down on the selection toolbar so the selectionchange
  // caused by that tap does not dismiss the toolbar before its click fires.
  const toolbarPointerDown = useRef(false);
  // Set when navigation originates inside immersive mode so switching articles
  // keeps the reader immersive; selecting from the list still exits it.
  const immersiveNavRef = useRef(false);
  // Reading position is debounced so scrolling never writes to SQLite per frame.
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgressRef = useRef<{ id: string; progress: number } | null>(null);

  const surface = readerSurface(immersive, settings);
  const article = articles.find((item) => item.id === selectedId);
  const articleIndex = queue.findIndex((item) => item.id === selectedId);
  const previousArticle = articleIndex > 0 ? queue[articleIndex - 1] : undefined;
  const nextArticle = articleIndex >= 0 ? queue[articleIndex + 1] : undefined;
  const isFavorite = article?.isStarred === 1;
  const translationConfigKey = `${settings.translationEngine}:${settings.translationBaseUrl}:${settings.translationModel}`;
  const prevArticleId = previousArticle?.id;
  const nextArticleId = nextArticle?.id;
  const navigatePrev = useCallback(() => {
    if (prevArticleId) {
      immersiveNavRef.current = true;
      selectArticle(prevArticleId);
    }
  }, [prevArticleId, selectArticle]);
  const navigateNext = useCallback(() => {
    if (nextArticleId) {
      immersiveNavRef.current = true;
      selectArticle(nextArticleId);
    }
  }, [nextArticleId, selectArticle]);

  useImmersiveMode({
    active: immersive,
    scrollRef: readerRef,
    bodyRef,
    onEnter: () => setImmersive(true),
    onExit: () => setImmersive(false),
    onPrev: prevArticleId ? navigatePrev : undefined,
    onNext: nextArticleId ? navigateNext : undefined,
  });

  const desktopShortcuts = isDesktopShortcutsEnabled();
  useDesktopReadingShortcuts({
    enabled: desktopShortcuts,
    modalOpen:
      fullTextOpen ||
      Boolean(lightbox) ||
      Boolean(shareCardPreview) ||
      shareMenuOpen ||
      summaryOpen ||
      fullSummaryOpen ||
      Boolean(translationPopup) ||
      Boolean(selectionNote),
    immersive,
    onPrev: navigatePrev,
    onNext: navigateNext,
    onBack: () => onBack?.(),
  });

  // Sample the article's own text (title + best available body) so the UI can
  // tell up front whether a translation request would be pointless. The guard
  // in translationService covers direct calls; this keeps the button honest.
  const articleLanguageSample = article
    ? [
        displayText(article.title),
        article.fullContent || displayText(article.content) || displayText(article.summary),
      ]
        .join("\n")
        .trim()
    : "";
  const alreadyInTargetLanguage =
    settings.translationEnabled && isAlreadyTargetLanguage(articleLanguageSample, settings.translationTargetLanguage);

  useEffect(() => {
    setSelectionNote(null);
    setTranslationPopup(null);
    setTranslationError("");
    setFullTextOpen(false);
    setFullTextError(null);
    // Overlays stay mounted when the reader is only hidden (mobile back gesture),
    // so clear them on article change to avoid stale dialogs on re-entry.
    setLightbox(null);
    setShareCardPreview(null);
    setShareMenuOpen(false);
    setShareMenuPos(null);
    if (immersiveNavRef.current) {
      // Keep immersion across prev/next navigation; scroll position is reset
      // by the separate article?.id effect below.
      immersiveNavRef.current = false;
    } else {
      setImmersive(false);
    }
    setTranslationView(selectedId ? translationCache.current.get(selectedId) ?? null : null);
    setSummaryOpen(false);
    setFullSummaryOpen(false);
    setSummaryError("");
    setSummarizing(false);
    setSummaryProgress("");
    const cached = selectedId
      ? useAppStore.getState().articles.find((item) => item.id === selectedId)
      : undefined;
    setSummaryStyle(
      cached?.aiSummaryStyle && SUMMARY_STYLES.includes(cached.aiSummaryStyle as SummaryStyle)
        ? (cached.aiSummaryStyle as SummaryStyle)
        : "tldr",
    );
  }, [selectedId]);

  useEffect(() => {
    if (!fullTextOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullTextOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [fullTextOpen]);

  // Leaving the full-text dialog dismisses any selection toolbar anchored to it.
  useEffect(() => {
    if (fullTextOpen) return;
    setSelectionNote(null);
    setTranslationPopup(null);
  }, [fullTextOpen]);

  // Sync the persisted share-card style once settings finish loading.
  useEffect(() => {
    setShareCardStyle(settings.shareCardStyle);
  }, [settings.shareCardStyle]);

  useEffect(() => {
    translationCache.current.clear();
    setTranslationView(null);
  }, [translationConfigKey]);

  useEffect(() => {
    if (!settings.translationEnabled) {
      setTranslationPopup(null);
      setTranslationView(null);
    }
  }, [settings.translationEnabled]);

  const handleBodySelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setSelectionNote(null);
      setTranslationPopup(null);
      return;
    }
    const range = selection.getRangeAt(0);
    // The selection toolbar works in both the article body and the full-text
    // dialog, which scrolls inside its own container.
    const body = [bodyRef.current, fullBodyRef.current].find(
      (el): el is HTMLDivElement => Boolean(el && el.contains(range.commonAncestorContainer)),
    );
    if (!body) {
      setSelectionNote(null);
      setTranslationPopup(null);
      return;
    }
    const quote = selection.toString().replace(/\s+/g, " ").trim();
    if (!quote) {
      setSelectionNote(null);
      setTranslationPopup(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const fallback = body.getBoundingClientRect();
    // Estimated toolbar width (copy / share / save, plus translate when enabled)
    // so the bar stays fully on screen without waiting for a post-render measure.
    const toolbarWidth = settings.translationEnabled ? 300 : 228;
    const x = Math.min(
      Math.max(12, rect.left + rect.width / 2 - toolbarWidth / 2),
      Math.max(12, window.innerWidth - toolbarWidth - 12),
    );
    // The system selection menu (Android/iOS) shows above the selection, so on
    // touch devices the toolbar goes below it, clear of the selection handles.
    const top = rect.height > 0 ? rect.top : fallback.top;
    const bottom = rect.height > 0 ? rect.bottom : fallback.top + 24;
    const below = window.matchMedia("(pointer: coarse)").matches && bottom + 76 < window.innerHeight;
    const y = below ? bottom + 28 : Math.max(12, top - 42);
    setTranslationPopup(null);
    setSelectionNote({ quote, x, y });
  };

  // Touch selection (long-press + handles) fires selectionchange but not mouseup/keyup.
  useEffect(() => {
    let timer = 0;
    const onChange = () => {
      window.clearTimeout(timer);
      if (toolbarPointerDown.current) return;
      timer = window.setTimeout(handleBodySelection, 60);
    };
    document.addEventListener("selectionchange", onChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", onChange);
    };
  }, [settings.translationEnabled]);

  const flushReadingProgress = useCallback(() => {
    if (progressTimerRef.current) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    const pending = pendingProgressRef.current;
    pendingProgressRef.current = null;
    if (pending) saveReadingProgress(pending.id, pending.progress);
  }, [saveReadingProgress]);

  useEffect(() => {
    const reader = readerRef.current;
    if (reader) {
      const maxScroll = reader.scrollHeight - reader.clientHeight;
      reader.scrollTop = maxScroll > 0 ? (article?.readingProgress ?? 0) * maxScroll : 0;
      window.getSelection()?.removeAllRanges();
    }
    return () => flushReadingProgress();
  }, [article?.id, flushReadingProgress]);

  const openArticle = (id: string) => {
    selectArticle(id);
  };

  if (!article) {
    return (
      <div className="flex h-full items-center justify-center text-[var(--muted)]">
        <div className="text-center">
          <p className="text-4xl font-light text-[var(--border)]">F</p>
          <p className="mt-3">{t("选择一篇文章开始阅读")}</p>
        </div>
      </div>
    );
  }

  const loadingFull = fullTextLoadingId === article.id;
  const hasDigest = Boolean(article.contentHtml);
  const isMorningBrief = hasDigest && (
    article.contentHtml.includes("morning-cover") ||
    article.contentHtml.includes("morning-toc-item")
  );
  const isHeadlineCollection = hasDigest && article.contentHtml.includes("collection-overview");
  const isFeedFullContent = hasDigest && article.contentHtml.includes("feed-full-content");
  const hasFullHtml = Boolean(article.fullContentHtml);
  const hasFull = hasFullHtml || Boolean(article.fullContent);
  // The web build has no working full-text proxy; without cached full text the
  // fetch would hit a 403 endpoint. Desktop/Android fetch via Rust and are fine.
  const webNeedsFullFetch = !isTauri();
  const isEpisode = isPodcastEpisode(article);
  const excerpt = article.content || article.summary;
  const isExcerpt = !hasFull && (!hasDigest || isHeadlineCollection);

  // Fetch the original page and extract readable content (FeedFox-style), then
  // show the cleaned result in the in-app dialog. Cached full text opens directly.
  const showFullText = () => {
    setSelectionNote(null);
    setTranslationPopup(null);
    window.getSelection()?.removeAllRanges();
    setFullTextOpen(true);
  };

  const openFullText = async () => {
    if (hasFull) {
      setFullTextError(null);
      showFullText();
      return;
    }
    setFullTextError(null);
    setFullTextSource(null);
    setFullTextOpen(true);
    if (!isTauri()) {
      setFullTextError({
        code: "web-unsupported",
        message: t("网页版无法抓取全文"),
        hint: t("请用桌面或 Android 客户端打开，或直接跳转原文。"),
        retryable: false,
      });
      return;
    }
    const result = await loadFullText(article.id, true);
    if (useAppStore.getState().selectedArticleId !== article.id) return;
    if (result?.source) setFullTextSource(result.source);
    if (result && result.status !== "ok") {
      setFullTextError(result.error ?? {
        code: "unknown",
        message: result.message ?? t("全文抓取失败"),
        hint: t("可重试一次，或直接打开原文阅读。"),
        retryable: true,
      });
      return;
    }
    const updated = useAppStore.getState().articles.find((item) => item.id === article.id);
    if (updated?.fullContentHtml || updated?.fullContent) {
      setFullTextError(null);
    } else {
      setFullTextError({
        code: "empty",
        message: t("未能加载全文"),
        hint: t("可重试一次，或直接打开原文阅读。"),
        retryable: true,
      });
    }
  };

  // Position the share menu in viewport coordinates so it never gets clipped by
  // the reader's scroll container or hidden behind the bottom nav. It anchors to
  // the button, clamps horizontally, and flips above the button when there is not
  // enough room below (e.g. when the share button wraps to a second row).
  const toggleShareMenu = () => {
    if (shareMenuOpen) {
      setShareMenuOpen(false);
      return;
    }
    const MENU_W = 224; // w-56
    const MENU_H = 196; // 3 options incl. subtitles, measured upper bound
    const MARGIN = 8;
    const GAP = 4;
    const rect = shareBtnRef.current?.getBoundingClientRect();
    let left = MARGIN;
    let top = MARGIN;
    if (rect) {
      // Prefer right-aligning to the button, but keep the whole menu on screen.
      left = Math.min(Math.max(MARGIN, rect.right - MENU_W), Math.max(MARGIN, window.innerWidth - MENU_W - MARGIN));
      const below = window.innerHeight - rect.bottom;
      const placeBelow = below >= MENU_H + MARGIN;
      const rawTop = placeBelow ? rect.bottom + GAP : rect.top - MENU_H - GAP;
      // Clamp into the viewport so the menu is fully visible even when the
      // button sits near an edge (e.g. wrapped into a lower row on short screens).
      top = Math.min(Math.max(MARGIN, rawTop), Math.max(MARGIN, window.innerHeight - MENU_H - MARGIN));
    }
    setShareMenuPos({ left, top });
    setShareMenuOpen(true);
  };

  const shareBasics = () => {
    const title = displayText(article!.title);
    const summary = truncate(stripHtml(article!.summary || article!.content).replace(/\s+/g, " ").trim(), 240);
    return { title, summary, url: article!.link || "" };
  };

  // Original: share the article's own title/summary/link only.
  const handleSharePlain = async () => {
    if (!article?.link || sharing) return;
    setShareMenuOpen(false);
    const { title, summary, url } = shareBasics();
    setSharing(true);
    try {
      const result = await shareArticle({ title, ...(summary ? { text: summary } : {}), url });
      if (result === "copied") showToast(t("文章链接已复制，可以粘贴分享"));
      if (result === "failed") showToast(t("分享失败，请稍后重试"));
    } finally {
      setSharing(false);
    }
  };

  // Share text that carries the Foxnest source line and a download link.
  const handleShareWithSource = async () => {
    if (!article?.link || sharing) return;
    setShareMenuOpen(false);
    const { title, summary, url } = shareBasics();
    setSharing(true);
    try {
      const result = await shareArticleWithSource({ title, ...(summary ? { text: summary } : {}), url });
      if (result === "copied") showToast(t("已复制带来源的分享文案，可粘贴到朋友圈"));
      if (result === "failed") showToast(t("分享失败，请稍后重试"));
    } finally {
      setSharing(false);
    }
  };

  // Render a branded PNG card and show it for preview/saving.
  const handleShareCard = async () => {
    if (!article || sharing) return;
    setShareMenuOpen(false);
    const { title, summary } = shareBasics();
    setSharing(true);
    try {
      let siteName = "";
      try { siteName = new URL(article.link!).hostname.replace(/^www\./, ""); } catch { /* no link */ }
      const data = { title, summary, siteName };
      shareCardDataRef.current = data;
      const dataUrl = await renderShareCard(data, shareCardStyle);
      setShareCardPreview(dataUrl);
    } catch {
      showToast(t("生成分享图片失败，请稍后重试"));
    } finally {
      setSharing(false);
    }
  };

  // Re-render the current article's card in a different style and remember the choice.
  const handleSwitchCardStyle = async (style: ShareCardStyle) => {
    if (sharing || style === shareCardStyle || !shareCardDataRef.current) return;
    setSharing(true);
    try {
      const dataUrl = await renderShareCard(shareCardDataRef.current, style);
      setShareCardPreview(dataUrl);
      setShareCardStyle(style);
      void setShareCardStyleSetting(style);
    } catch {
      showToast(t("切换风格失败，请稍后重试"));
    } finally {
      setSharing(false);
    }
  };

  const handleSaveCard = async () => {
    if (!shareCardPreview) return;
    const title = displayText(article?.title ?? "foxnest");
    const safeName = `Foxnest-${title.slice(0, 30).replace(/[\\/:*?"<>|]/g, "")}.png`;
    const result = await saveImage(shareCardPreview, safeName);
    if (result === "saved") showToast(t("图片已保存，可从相册/文件发到朋友圈"));
    if (result === "cancelled") showToast(t("已取消保存"));
    if (result === "failed") showToast(t("保存失败，请稍后重试"));
  };

  const handleSaveLightboxImage = async (src: string) => {
    const result = await saveImageSource(src, imageFileName(src));
    if (result === "saved") showToast(t("图片已保存"));
    if (result === "cancelled") showToast(t("已取消保存"));
    if (result === "failed") showToast(t("保存失败，请稍后重试"));
  };

  // Links inside sanitized HTML open in the system browser, never in the
  // WebView. Podcast chapter markers (#t=...) instead seek the player.
  const handleBodyClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // Images take precedence over an enclosing link: tapping a picture opens
    // the full-screen viewer instead of leaving the article.
    const image = target.closest("img");
    if (image) {
      event.preventDefault();
      const container = image.closest(".article-body, .digest-body");
      const clicked = image.currentSrc || image.getAttribute("src") || "";
      if (!container || !clicked) return;
      const images = Array.from(container.querySelectorAll("img"))
        .map((el) => el.currentSrc || el.getAttribute("src") || "")
        .filter((src) => src.startsWith("data:image/") || src.startsWith("http://") || src.startsWith("https://"));
      if (images.length === 0) return;
      setSelectionNote(null);
      setTranslationPopup(null);
      setShareMenuOpen(false);
      setLightbox({ images, index: Math.max(0, images.indexOf(clicked)) });
      return;
    }
    const anchor = target.closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const hashIndex = href.indexOf("#");
    const marker = hashIndex >= 0 ? href.slice(hashIndex + 1) : "";
    if (isEpisode && /^t=/i.test(marker)) {
      const seconds = parseChapterTime(marker);
      if (seconds !== null) {
        event.preventDefault();
        const player = usePlayerStore.getState();
        if (player.episode?.id !== article.id) {
          player.playEpisode(episodeFromArticle(article));
        } else if (player.audio.paused || player.audio.ended) {
          player.toggle();
        }
        player.seek(seconds);
        return;
      }
    }
    event.preventDefault();
    void openExternalUrl(href);
  };

  const saveSelectionNote = () => {
    if (!selectionNote) return;
    const quote = selectionNote.quote;
    setSelectionNote(null);
    setTranslationPopup(null);
    window.getSelection()?.removeAllRanges();
    void addNote(article.id, quote);
  };

  const copySelectionQuote = async () => {
    if (!selectionNote) return;
    const quote = selectionNote.quote;
    setSelectionNote(null);
    setTranslationPopup(null);
    window.getSelection()?.removeAllRanges();
    showToast((await copyText(quote)) ? t("已复制所选内容") : t("复制失败，请重试"));
  };

  const shareSelectionQuote = async () => {
    if (!selectionNote || !article || sharing) return;
    const quote = selectionNote.quote;
    setSelectionNote(null);
    setTranslationPopup(null);
    window.getSelection()?.removeAllRanges();
    setSharing(true);
    try {
      const result = await shareArticleWithSource({
        title: displayText(article.title),
        text: quote,
        url: article.link || "",
      });
      if (result === "copied") showToast(t("已复制带来源的分享文案，可粘贴到朋友圈"));
      if (result === "failed") showToast(t("分享失败，请稍后重试"));
    } finally {
      setSharing(false);
    }
  };

  const runSelectionTranslation = async () => {
    if (!selectionNote) return;
    const { quote, x, y } = selectionNote;
    setTranslationPopup({ quote, x, y, loading: true });
    try {
      const result = await translateSelection(quote, settings);
      if (useAppStore.getState().selectedArticleId !== article.id) return;
      setTranslationPopup({ quote, x, y, loading: false, result });
    } catch (error) {
      if (useAppStore.getState().selectedArticleId !== article.id) return;
      if (error instanceof AlreadyTargetLanguageError) {
        setTranslationPopup({ quote, x, y, loading: false, notice: error.message });
        return;
      }
      setTranslationPopup({
        quote,
        x,
        y,
        loading: false,
        error: error instanceof Error ? error.message : t("翻译失败"),
      });
    }
  };

  const closeTranslationPopup = () => {
    setTranslationPopup(null);
    setSelectionNote(null);
    window.getSelection()?.removeAllRanges();
  };

  const toggleFullTranslation = async () => {
    if (!article) return;
    if (translationView) {
      setTranslationView(null);
      return;
    }
    const cached = translationCache.current.get(article.id);
    if (cached) {
      setTranslationView(cached);
      return;
    }
    const body = bodyRef.current;
    if (!body) return;
    setTranslating(true);
    setTranslationError("");
    setTranslationProgress("0 / 1");
    try {
      const translatedTitle = await translateFullText(displayText(article.title), settings);
      if (useAppStore.getState().selectedArticleId !== article.id) return;
      const translatedBody = await translateFullText(body.innerText.trim(), settings, (completed, total) => {
        setTranslationProgress(`${completed} / ${total}`);
      });
      if (useAppStore.getState().selectedArticleId !== article.id) return;
      const view = { title: translatedTitle, body: translatedBody };
      translationCache.current.set(article.id, view);
      setTranslationView(view);
    } catch (error) {
      if (useAppStore.getState().selectedArticleId !== article.id) return;
      if (error instanceof AlreadyTargetLanguageError) {
        showToast(error.message);
        return;
      }
      setTranslationError(error instanceof Error ? error.message : t("全文翻译失败"));
    } finally {
      setTranslating(false);
      setTranslationProgress("");
    }
  };

  const handleGenerateSummary = async (source: "reader" | "full" = "reader") => {
    if (!article || summarizing) return;
    const sourceText =
      source === "full"
        ? fullBodyRef.current?.innerText.trim() ||
          (hasFullHtml ? stripHtml(article.fullContentHtml) : displayText(article.fullContent)).trim()
        : bodyRef.current?.innerText.trim() ||
          displayText(article.content) ||
          displayText(article.summary);
    if (!sourceText) {
      setSummaryError(t("这篇文章没有可摘要的正文"));
      return;
    }
    if (source === "full") setFullSummaryOpen(true);
    else setSummaryOpen(true);
    setSummarizing(true);
    setSummaryError("");
    setSummaryProgress("");
    const articleId = article.id;
    try {
      const result = await summarizeArticle(sourceText, summaryStyle, settings, (completed, total) => {
        setSummaryProgress(`${completed} / ${total}`);
      });
      if (useAppStore.getState().selectedArticleId !== articleId) return;
      const modelLabel = `${settings.translationEngine}:${settings.translationModel.trim()}`;
      await saveArticleSummary(articleId, result, summaryStyle, modelLabel);
    } catch (error) {
      if (useAppStore.getState().selectedArticleId !== articleId) return;
      setSummaryError(error instanceof Error ? error.message : t("生成摘要失败"));
    } finally {
      setSummarizing(false);
      setSummaryProgress("");
    }
  };

  const handleStyleChange = (next: SummaryStyle) => {
    setSummaryStyle(next);
    setSummaryError("");
  };

  const renderBody = () => {
    if (translationView) {
      return <div className="article-body whitespace-pre-wrap">{translationView.body}</div>;
    }
    if (hasDigest) {
      return (
        <div
          className={
            isMorningBrief
              ? "article-body morning-body"
              : isHeadlineCollection
                ? "article-body collection-body"
                : isFeedFullContent
                  ? "article-body feed-full-body"
                  : "digest-body"
          }
          onClick={handleBodyClick}
          dangerouslySetInnerHTML={{ __html: automation.decorateArticleHtml(formatArticleHtml(article.contentHtml)) }}
        />
      );
    }
    if (excerpt) {
      return <p className="article-body whitespace-pre-wrap">{displayText(excerpt)}</p>;
    }
    return (
      <p className="article-body text-[var(--muted)]">
        {isEpisode ? t("这一期没有提供文字介绍，直接播放即可。") : t("该订阅源未提供正文，点击「查看全文」抓取原文阅读。")}
      </p>
    );
  };

  return (
    <>
    <article
      ref={readerRef}
      data-immersive={surface.dataImmersive}
      data-tone={surface.dataTone}
      style={surface.style as CSSProperties | undefined}
      className={surface.className}
      onScroll={() => {
        setSelectionNote(null);
        setTranslationPopup(null);
        setShareMenuOpen(false);
        const reader = readerRef.current;
        if (!reader || !article) return;
        const maxScroll = reader.scrollHeight - reader.clientHeight;
        if (maxScroll <= 0) return;
        const raw = reader.scrollTop / maxScroll;
        // Reaching the end resets progress so reopening starts at the top
        // instead of dropping the reader at the very bottom.
        const progress = raw >= 0.98 ? 0 : Math.min(1, Math.max(0, raw));
        if (Math.abs(progress - article.readingProgress) < 0.005) return;
        pendingProgressRef.current = { id: article.id, progress };
        if (progressTimerRef.current) window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = window.setTimeout(flushReadingProgress, 400);
      }}
    >
      <div className={surface.measureClassName}>
      <div {...surface.hide} className="mb-2 flex min-h-9 items-center justify-between gap-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-[var(--muted)] hover:bg-[var(--accent-soft)] md:hidden"
          >
            <ArrowLeft size={15} /> {t("返回列表")}
          </button>
        )}
        <Button
          size="sm"
          variant={isFavorite ? "primary" : "outline"}
          className="ml-auto shadow-sm"
          onClick={() => void toggleStarred(article.id)}
        >
          <Star size={14} className={isFavorite ? "fill-amber-300 text-amber-300" : ""} />
          {isFavorite ? t("已收藏") : t("收藏")}
        </Button>
        {readerExtraAvailable && !immersive && (
          <ImmersiveEntryButton onClick={() => setImmersive(true)} />
        )}
      </div>
      {selectionNote && (
        <div
          data-note-toolbar
          className="fixed z-[60] inline-flex items-center gap-1 rounded-md bg-[var(--accent)] p-1 text-xs font-medium text-white shadow-lg"
          style={{ left: selectionNote.x, top: selectionNote.y }}
          onMouseDown={(event) => event.preventDefault()}
          onPointerDown={() => { toolbarPointerDown.current = true; }}
          onPointerUp={() => { toolbarPointerDown.current = false; }}
          onPointerCancel={() => { toolbarPointerDown.current = false; }}
          onPointerLeave={() => { toolbarPointerDown.current = false; }}
        >
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-black/10"
            onClick={() => void copySelectionQuote()}
            title={t("复制：{v0}", { v0: selectionNote.quote })}
          >
            <Copy size={14} /> {t("复制")}
          </button>
          <span className="h-4 w-px bg-white/30" />
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-black/10"
            onClick={() => void shareSelectionQuote()}
            title={t("分享：{v0}", { v0: selectionNote.quote })}
          >
            <Share2 size={14} /> {t("分享")}
          </button>
          <span className="h-4 w-px bg-white/30" />
          {settings.translationEnabled && (
            <>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-black/10"
                onClick={() => void runSelectionTranslation()}
                title={t("翻译：{v0}", { v0: selectionNote.quote })}
              >
                <Languages size={14} /> {t("翻译")}
              </button>
              <span className="h-4 w-px bg-white/30" />
            </>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-black/10"
            onClick={saveSelectionNote}
            title={t("保存：{v0}", { v0: selectionNote.quote })}
          >
            <StickyNote size={14} /> {t("存为笔记")}
          </button>
        </div>
      )}
      {translationPopup && (
        <div
          className="fixed z-[60] w-[360px] max-w-[calc(100vw-24px)] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xl"
          style={{
            left: Math.min(Math.max(12, translationPopup.x), Math.max(12, window.innerWidth - 384)),
            top: Math.min(Math.max(12, translationPopup.y + 40), Math.max(12, window.innerHeight - 260)),
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="line-clamp-2 text-xs text-[var(--muted)]">{translationPopup.quote}</p>
            <button
              type="button"
              className="rounded p-1 text-[var(--muted)] hover:bg-[var(--border)]"
              onClick={closeTranslationPopup}
              aria-label={t("关闭翻译")}
            >
              <X size={14} />
            </button>
          </div>
          {translationPopup.loading ? (
            <p className="mt-3 text-sm text-[var(--muted)]">{t("翻译中…")}</p>
          ) : translationPopup.notice ? (
            <p className="mt-3 text-sm text-[var(--muted)]">{translationPopup.notice}</p>
          ) : translationPopup.error ? (
            <p className="mt-3 text-sm text-red-600">{translationPopup.error}</p>
          ) : (
            <>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{translationPopup.result?.text}</p>
              <p className="mt-3 text-[11px] text-[var(--muted)]">
                {translationPopup.result?.source === "dictionary"
                  ? t("内置离线词典")
                  : translationPopup.result?.source === "ollama"
                    ? "Ollama"
                    : t("OpenAI 兼容引擎")}
              </p>
            </>
          )}
        </div>
      )}
      <h1 {...surface.hide} className="text-[24px] font-semibold leading-[1.35] tracking-tight md:text-[30px] md:leading-[1.3]">
        {translationView?.title ?? displayText(article.title)}
      </h1>
      <div {...surface.hide} className="mb-3 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-5 text-[var(--muted)]">
        <span>{formatDistanceToNow(article.publishedAt, { addSuffix: true, locale: zhCN })}</span>
        <span>·</span>
        <span>{displayText(article.feedTitle)}</span>
        {article.author && (
          <>
            <span>·</span>
            <span>{displayText(article.author)}</span>
          </>
        )}
        {(hasDigest || hasFull || isEpisode) && (
          <>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-[var(--accent)]">
              {isEpisode ? <Headphones size={11} /> : <FileText size={11} />}
              {isEpisode ? t("播客") : isMorningBrief || (isHeadlineCollection && /早报/.test(article.title)) ? t("早报") : isHeadlineCollection ? t("合集") : isFeedFullContent ? t("全文") : hasDigest ? t("日报") : t("全文")}
            </span>
          </>
        )}
        {isEpisode && article.audioDurationSecs > 0 && (
          <>
            <span>·</span>
            <span className="tabular-nums">{formatClock(article.audioDurationSecs)}</span>
          </>
        )}
      </div>
      <div {...surface.hide} className="mt-3 flex flex-wrap items-center gap-2 border-y border-[var(--border)] py-2">
        {settings.translationEnabled && (
          <Button
            size="sm"
            className="min-h-9 text-[13px]"
            variant={translationView ? "primary" : "outline"}
            disabled={
              translating ||
              (!translationView &&
                (settings.translationEngine === "dictionary" || alreadyInTargetLanguage))
            }
            onClick={() => void toggleFullTranslation()}
            title={
              !translationView && alreadyInTargetLanguage
                ? t("文章已是{v0}，无需翻译", { v0: targetLabel(settings.translationTargetLanguage) })
                : !translationView && settings.translationEngine === "dictionary"
                  ? t("全文翻译需要先配置翻译引擎")
                  : undefined
            }
          >
            <Languages size={14} />
            {translating ? t("翻译中 {v0}", { v0: translationProgress }) : translationView ? t("显示原文") : t("全文翻译")}
          </Button>
        )}
        <Button
          size="sm"
          className="min-h-9 text-[13px]"
          variant={summaryOpen ? "primary" : "outline"}
          disabled={settings.translationEngine === "dictionary" || !settings.translationModel.trim()}
          onClick={() => setSummaryOpen((open) => !open)}
          title={
            settings.translationEngine === "dictionary" || !settings.translationModel.trim()
              ? t("AI 摘要需要先在设置中配置 AI 引擎和模型")
              : undefined
          }
        >
          <Sparkles size={14} />
          {summarizing ? t("摘要中 {v0}", { v0: summaryProgress }) : t("AI 摘要")}
        </Button>
        <Button size="sm" className="min-h-9 text-[13px]" variant="outline" onClick={() => void toggleRead(article.id)}>
          {article.isRead ? t("标为未读") : t("标为已读")}
        </Button>
        <div className="relative" ref={shareBtnRef}>
          <Button
            size="sm"
            className="min-h-9 text-[13px]"
            disabled={sharing}
            onClick={toggleShareMenu}
            title={t("选择分享方式")}
          >
            <Share2 size={14} />
            {sharing ? t("分享中…") : t("分享")}
          </Button>
          {shareMenuOpen && shareMenuPos && (
            <>
              <button
                type="button"
                aria-label={t("关闭分享菜单")}
                className="fixed inset-0 z-30 cursor-default"
                onClick={() => setShareMenuOpen(false)}
              />
              <div
                className="fixed z-50 w-56 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg"
                style={{ left: shareMenuPos.left, top: shareMenuPos.top }}
              >
                <button
                  type="button"
                  className="flex w-full items-start gap-2.5 rounded-md px-3 py-2.5 text-left text-[13px] hover:bg-[var(--accent-soft)]"
                  onClick={() => void handleShareCard()}
                >
                  <span className="mt-0.5 text-[var(--accent)]">▧</span>
                  <span><span className="block font-medium">{t("图片卡片")}</span><span className="block text-[var(--muted)]">{t("带二维码，扫码下载 App")}</span></span>
                </button>
                <button
                  type="button"
                  className="flex w-full items-start gap-2.5 rounded-md px-3 py-2.5 text-left text-[13px] hover:bg-[var(--accent-soft)]"
                  onClick={() => void handleShareWithSource()}
                >
                  <span className="mt-0.5 text-[var(--accent)]">↗</span>
                  <span><span className="block font-medium">{t("文字（带来源）")}</span><span className="block text-[var(--muted)]">{t("附下载链接，适合朋友圈")}</span></span>
                </button>
                {article.link && (
                  <button
                    type="button"
                    className="flex w-full items-start gap-2.5 rounded-md px-3 py-2.5 text-left text-[13px] hover:bg-[var(--accent-soft)]"
                    onClick={() => void handleSharePlain()}
                  >
                    <span className="mt-0.5 text-[var(--accent)]">≡</span>
                    <span><span className="block font-medium">{t("仅原文")}</span><span className="block text-[var(--muted)]">{t("只发标题和链接")}</span></span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {(article.link || !isEpisode) && <span className="mx-1 hidden h-5 w-px bg-[var(--border)] sm:block" />}
        {article.link && (
          <Button size="sm" className="min-h-9 text-[13px]" onClick={() => void openExternalUrl(article.link!)}>
            <ExternalLink size={14} /> {t("查看原文")}
          </Button>
        )}
        {article.link && !isEpisode && (
          <Button
            size="sm"
            className="min-h-9 text-[13px]"
            variant="primary"
            disabled={loadingFull || (webNeedsFullFetch && !hasFull)}
            onClick={() => void openFullText()}
            title={
              hasFull
                ? t("在弹窗中阅读全文")
                : webNeedsFullFetch
                  ? t("网页版无法抓取全文，请用桌面或 Android 客户端打开")
                  : t("抓取原文正文并在弹窗中打开")
            }
          >
            <RefreshCw size={14} className={loadingFull ? "animate-spin" : ""} />
            {loadingFull ? t("获取全文中…") : t("查看全文")}
          </Button>
        )}
      </div>
      {summaryOpen && !immersive && (
        <SummaryCard
          summary={article.aiSummary}
          style={summaryStyle}
          summaryStyle={article.aiSummaryStyle}
          model={article.aiSummaryModel}
          generatedAt={article.aiSummaryAt}
          loading={summarizing}
          progress={summaryProgress}
          error={summaryError}
          onStyleChange={handleStyleChange}
          onGenerate={() => void handleGenerateSummary()}
          onClose={() => setSummaryOpen(false)}
          onToast={showToast}
        />
      )}
      {isEpisode && !immersive && <EpisodeAudio article={article} />}
      <div {...surface.body} className="mt-5 border-t border-[var(--border)] pt-5">
        {translationError && <p className="mb-4 text-[13px] text-red-600">{translationError}</p>}
        <div ref={bodyRef} onMouseUp={handleBodySelection} onKeyUp={handleBodySelection}>
          {renderBody()}
        </div>
        {isExcerpt && !isEpisode && (
          <p {...surface.hide} className="mt-7 border-t border-[var(--border)] pt-5 text-[13px] leading-6 text-[var(--muted)]">
            {t("当前为订阅源摘要。点「查看全文」抓取原文正文阅读完整内容。")}
          </p>
        )}
        {(previousArticle || nextArticle) && (
          <div {...surface.hide} className="mt-8 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-5">
            <Button
              size="sm"
              variant="ghost"
              disabled={!previousArticle}
              title={desktopShortcuts ? t("上一篇（K）") : t("上一篇")}
              onClick={() => previousArticle && openArticle(previousArticle.id)}
            >
              <ChevronLeft size={14} /> {t("上一篇")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!nextArticle}
              title={desktopShortcuts ? t("下一篇（J）") : t("下一篇")}
              onClick={() => nextArticle && openArticle(nextArticle.id)}
            >
              {t("下一篇")} <ChevronRight size={14} />
            </Button>
          </div>
        )}
      </div>
      </div>
      {fullTextOpen && article.link && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2 md:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={t("查看全文")}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setFullTextOpen(false);
          }}
        >
          <div className="flex h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4 md:px-7 md:py-5">
              <div className="min-w-0">
                <p className="mb-1 text-[12px] font-medium text-[var(--accent)]">
                  {t("全文")}{fullTextSource === "rss" ? t(" · 来自订阅源") : ""}
                </p>
                <h2 className="line-clamp-2 text-[17px] font-semibold leading-snug md:text-xl">
                  {displayText(article.title)}
                </h2>
              </div>
              <button
                type="button"
                autoFocus
                className="shrink-0 rounded-md p-2 text-[var(--muted)] hover:bg-[var(--accent-soft)]"
                onClick={() => setFullTextOpen(false)}
                aria-label={t("关闭全文")}
              >
                <X size={18} />
              </button>
            </div>
            {fullTextError && (
              <div className="border-b border-[var(--border)] bg-[var(--accent-soft)]/40 px-5 py-3 md:px-7">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium text-red-600">{fullTextError.message}</p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{fullTextError.hint}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {fullTextError.retryable && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={loadingFull}
                        onClick={() => void openFullText()}
                      >
                        <RefreshCw size={13} className={loadingFull ? "animate-spin" : ""} />
                        {loadingFull ? t("重试中…") : t("重试")}
                      </Button>
                    )}
                    {article.link && (
                      <Button size="sm" variant="outline" onClick={() => void openExternalUrl(article.link!)}>
                        <ExternalLink size={13} /> {t("查看原文")}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}
            {loadingFull && (
              <p className="border-b border-[var(--border)] px-5 py-3 text-[13px] text-[var(--muted)] md:px-7">
                {t("正在抓取原文正文；若站点要求人机验证，会弹出验证窗口，完成后自动继续…")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-5 py-2 md:px-7">
              <Button
                size="sm"
                variant={fullSummaryOpen ? "primary" : "outline"}
                disabled={settings.translationEngine === "dictionary" || !settings.translationModel.trim()}
                onClick={() => setFullSummaryOpen((open) => !open)}
                title={
                  settings.translationEngine === "dictionary" || !settings.translationModel.trim()
                    ? t("AI 摘要需要先在设置中配置 AI 引擎和模型")
                    : undefined
                }
              >
                <Sparkles size={14} />
                {summarizing ? t("摘要中 {v0}", { v0: summaryProgress }) : t("AI 摘要")}
              </Button>
            </div>
            {fullSummaryOpen && (
              <div className="border-b border-[var(--border)] px-5 py-3 md:px-7">
                <div className="mx-auto w-full max-w-[44rem]">
                  <SummaryCard
                    summary={article.aiSummary}
                    style={summaryStyle}
                    summaryStyle={article.aiSummaryStyle}
                    model={article.aiSummaryModel}
                    generatedAt={article.aiSummaryAt}
                    loading={summarizing}
                    progress={summaryProgress}
                    error={summaryError}
                    onStyleChange={handleStyleChange}
                    onGenerate={() => void handleGenerateSummary("full")}
                    onClose={() => setFullSummaryOpen(false)}
                    onToast={showToast}
                  />
                </div>
              </div>
            )}
            <div
              className="min-h-0 flex-1 overflow-y-auto px-5 py-6 md:px-8 md:py-8"
              onScroll={() => {
                setSelectionNote(null);
                setTranslationPopup(null);
                setShareMenuOpen(false);
              }}
            >
              <div ref={fullBodyRef} className="mx-auto w-full max-w-[44rem]">
              {loadingFull && !hasFull ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-[13px] text-[var(--muted)]">
                  <RefreshCw size={18} className="animate-spin" />
                  <span>{t("正在抓取原文正文…")}</span>
                </div>
              ) : hasFullHtml ? (
                <div
                  className="article-body"
                  onClick={handleBodyClick}
                  dangerouslySetInnerHTML={{ __html: automation.decorateArticleHtml(formatArticleHtml(article.fullContentHtml)) }}
                />
              ) : (
                <p className="whitespace-pre-wrap text-[16px] leading-[1.9] md:text-[17px]">
                  {displayText(article.fullContent)}
                </p>
              )}
              </div>
            </div>
          </div>
        </div>
      )}
      {immersive && (
        <ImmersivePanel
          settings={settings}
          onChange={(patch) => void updateReadingSettings(patch)}
          onClose={() => setImmersive(false)}
        />
      )}
    </article>
    {lightbox && (
      <ImageLightbox
        images={lightbox.images}
        initialIndex={lightbox.index}
        onClose={() => setLightbox(null)}
        onSave={(src) => handleSaveLightboxImage(src)}
      />
    )}
    {shareCardPreview && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setShareCardPreview(null)}>
        <div className="flex max-h-full w-full max-w-md flex-col items-center gap-3 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
          <img src={shareCardPreview} alt={t("分享卡片预览")} className="max-h-[55vh] w-full shrink-0 rounded-xl object-contain shadow-2xl" />
          <div className="flex flex-wrap items-center justify-center gap-2">
            {SHARE_CARD_STYLE_LIST.map((style) => (
              <button
                key={style.id}
                type="button"
                disabled={sharing}
                onClick={() => void handleSwitchCardStyle(style.id)}
                title={t(style.label)}
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] transition-colors disabled:opacity-50 ${
                  shareCardStyle === style.id
                    ? "border-white bg-white/15 text-white"
                    : "border-white/25 text-white/70 hover:border-white/60 hover:text-white"
                }`}
              >
                <span className="flex overflow-hidden rounded-full border border-white/30">
                  {style.swatch.map((color, i) => (
                    <span key={i} className="h-3.5 w-3.5" style={{ backgroundColor: color }} />
                  ))}
                </span>
                {style.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Button variant="outline" onClick={() => setShareCardPreview(null)}>{t("关闭")}</Button>
            <Button variant="primary" disabled={sharing} onClick={() => void handleSaveCard()}>
              {sharing ? t("生成中…") : t("保存图片")}
            </Button>
          </div>
          <p className="text-center text-[12px] text-white/70">{t("选风格实时预览 · 保存后从相册发到朋友圈 · 朋友圈需手动发布")}</p>
        </div>
      </div>
    )}
    </>
  );
}
