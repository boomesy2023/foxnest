import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Copy, Database, Download, Globe, MessageCircle, RefreshCw } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import type { TranslationEngine } from "../../types";
import { TARGET_LANGUAGES } from "../translation/languageDetect";
import { cn } from "../../lib/cn";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { Toggle } from "../../shared/ui/Toggle";
import {
  getTranslationApiKey,
  installNativeClipHost,
  isTauri,
  nativeClipHostStatus,
  openExternalUrl,
  type NativeHostInstallResult,
} from "../../lib/db";
import {
  checkAndroidUpdate,
  checkDesktopUpdate,
  describeUpdateError,
  getUpdatePlatformInfo,
  installAndroidUpdate,
  installDesktopUpdate,
  type UpdateEvent,
  type UpdateInfo,
  type UpdatePlatformInfo,
} from "../../lib/updater";
import { detectFeedbackPlatform, openFeedbackIssue } from "./feedback";
import { provider as automation } from "@foxnest/automation";
import { provider as podcastOffline } from "@foxnest/podcast";
import { version as appVersion } from "../../../package.json";
import { AccountSettingsEntry } from "../account/accountSlot";
import { isDesktopShortcutsEnabled } from "../reader/useReadingShortcuts";
import { t } from "../../i18n";

const AUTO_REFRESH_OPTIONS = [
  { value: 0, label: t("关闭") },
  { value: 15, label: t("15 分钟") },
  { value: 30, label: t("30 分钟") },
  { value: 60, label: t("60 分钟") },
];

const TRANSLATION_ENGINES: Array<{ value: TranslationEngine; label: string; hint: string }> = [
  { value: "dictionary", label: t("离线词典"), hint: t("内置 3 万词条，不联网") },
  { value: "openai", label: t("OpenAI 兼容"), hint: t("自定义接口与模型") },
  { value: "ollama", label: "Ollama", hint: t("本地模型服务") },
];

export function SettingsPanel() {
  const AutomationPanel = automation.AutomationPanel;
  const PodcastOfflinePanel = podcastOffline.PodcastOfflinePanel;
  const desktopShortcuts = isDesktopShortcutsEnabled();
  const settings = useAppStore((s) => s.settings);
  const setPage = useAppStore((s) => s.setPage);
  const setTheme = useAppStore((s) => s.setTheme);
  const setUILanguage = useAppStore((s) => s.setUILanguage);
  const setAutoRefreshMinutes = useAppStore((s) => s.setAutoRefreshMinutes);
  const setTranslationEnabled = useAppStore((s) => s.setTranslationEnabled);
  const setTranslationEngine = useAppStore((s) => s.setTranslationEngine);
  const setTranslationTargetLanguage = useAppStore((s) => s.setTranslationTargetLanguage);
  const updateTranslationConfig = useAppStore((s) => s.updateTranslationConfig);
  const saveTranslationKey = useAppStore((s) => s.saveTranslationKey);
  const clearTranslationKey = useAppStore((s) => s.clearTranslationKey);
  const [baseUrl, setBaseUrl] = useState(settings.translationBaseUrl);
  const [model, setModel] = useState(settings.translationModel);
  const [apiKey, setApiKey] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  // The key lives in the OS keychain; reading it triggers a macOS authorization
  // prompt. Load it lazily only when the user actually interacts with this field.
  const apiKeyLoaded = useRef(false);
  const [savingTranslation, setSavingTranslation] = useState(false);
  const [translationError, setTranslationError] = useState("");
  const [updatePlatform, setUpdatePlatform] = useState<UpdatePlatformInfo | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState("");
  const [updateError, setUpdateError] = useState("");
  const [updateNeedsPermission, setUpdateNeedsPermission] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{ downloaded: number; total: number } | null>(null);
  const browserMode = !isTauri();
  const mobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const desktopApp = !browserMode && !mobileDevice;
  const [nativeHostInstalled, setNativeHostInstalled] = useState(false);
  const [nativeHostBusy, setNativeHostBusy] = useState(false);
  const [nativeHostResult, setNativeHostResult] = useState<NativeHostInstallResult | null>(null);
  const [nativeHostError, setNativeHostError] = useState("");

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void getUpdatePlatformInfo()
      .then((info) => {
        if (!cancelled) setUpdatePlatform(info);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!desktopApp) return;
    void nativeClipHostStatus().then(setNativeHostInstalled).catch(() => undefined);
  }, [desktopApp]);

  useEffect(() => {
    setBaseUrl(settings.translationBaseUrl);
    setModel(settings.translationModel);
  }, [settings.translationBaseUrl, settings.translationModel]);

  const loadApiKeyState = useCallback(() => {
    if (apiKeyLoaded.current) return;
    apiKeyLoaded.current = true;
    void getTranslationApiKey()
      .then((key) => setHasApiKey(Boolean(key)))
      .catch(() => setHasApiKey(false));
  }, []);

  const installBrowserClip = async () => {
    setNativeHostBusy(true);
    setNativeHostError("");
    try {
      const result = await installNativeClipHost();
      setNativeHostResult(result);
      setNativeHostInstalled(true);
    } catch (error) {
      setNativeHostError(error instanceof Error ? error.message : t("安装失败"));
    } finally {
      setNativeHostBusy(false);
    }
  };

  const copyExtensionPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      // Clipboard access can be denied; the path is still selectable.
    }
  };

  const saveTranslationConfig = async () => {
    setSavingTranslation(true);
    setTranslationError("");
    try {
      await updateTranslationConfig({ baseUrl, model });
      if (apiKey.trim()) {
        await saveTranslationKey(apiKey);
        setApiKey("");
        setHasApiKey(true);
      }
    } catch (error) {
      setTranslationError(error instanceof Error ? error.message : t("翻译配置保存失败"));
    } finally {
      setSavingTranslation(false);
    }
  };

  const isDesktopUpdate = updatePlatform?.platform === "desktop";

  const checkForUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError("");
    setUpdateMessage("");
    setUpdateNeedsPermission(false);
    try {
      const nextUpdate = isDesktopUpdate ? await checkDesktopUpdate() : await checkAndroidUpdate();
      setUpdate(nextUpdate);
      if (!nextUpdate) setUpdateMessage(t("当前已是最新版本"));
    } catch (error) {
      setUpdateError(
        isDesktopUpdate
          ? describeUpdateError(error)
          : error instanceof Error
            ? error.message
            : t("检查更新失败"),
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const downloadAndInstall = async () => {
    setInstallingUpdate(true);
    setUpdateError("");
    setUpdateMessage("");
    setUpdateNeedsPermission(false);
    setDownloadProgress(null);
    const onEvent = (event: UpdateEvent) => {
      if (event.event === "progress") {
        setDownloadProgress({ downloaded: event.data.downloaded, total: event.data.contentLength });
      }
      if (event.event === "finished") {
        setDownloadProgress(null);
        setUpdateMessage(t("下载与校验完成，正在安装…"));
      }
    };
    try {
      if (isDesktopUpdate) {
        await installDesktopUpdate(onEvent);
        setUpdateMessage(t("安装完成，正在重新启动…"));
        return;
      }
      const result = await installAndroidUpdate(onEvent);
      if (result.status === "permission_requested") {
        setUpdateNeedsPermission(true);
        setUpdateMessage(t("请允许 Foxnest 安装未知应用，返回后再次点击“继续安装”。"));
      } else {
        setUpdateMessage(t("安装器已打开，请确认安装。"));
      }
    } catch (error) {
      setUpdateError(
        isDesktopUpdate
          ? describeUpdateError(error)
          : error instanceof Error
            ? error.message
            : t("下载或安装失败"),
      );
    } finally {
      setInstallingUpdate(false);
    }
  };

  const formatUpdateSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

  const giveFeedback = () => {
    void openFeedbackIssue().catch(() => {
      // Browser blocked the popup or the system opener failed; let the user
      // fall back to typing the URL manually, shown alongside the button.
    });
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-8 md:py-7">
      <div className="mx-auto max-w-[1600px]">
        <button
          type="button"
          onClick={() => setPage("data")}
          className="mb-7 flex w-full items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition-colors hover:bg-[var(--accent-soft)]"
        >
          <span className="shrink-0 rounded-lg bg-[var(--accent-soft)] p-2.5 text-[var(--accent)]">
            <Database size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="text-sm font-medium">{t("数据主控台")}</span>
              <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-medium text-white">NEW</span>
            </span>
            <span className="mt-0.5 block text-xs text-[var(--muted)]">
              {t("查看数据资产、回顾阅读轨迹，导出备份与归档")}
            </span>
          </span>
          <ArrowRight size={16} className="shrink-0 text-[var(--muted)]" />
        </button>

        {desktopApp && (
          <section className="mb-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--accent)]"><Globe size={18} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-medium">{t("浏览器插件剪藏")}</h2>
                  <Button size="sm" variant={nativeHostInstalled ? "ghost" : "primary"} disabled={nativeHostBusy} onClick={() => void installBrowserClip()}>
                    {nativeHostBusy ? t("安装中…") : nativeHostInstalled ? t("重新安装") : t("安装浏览器剪藏")}
                  </Button>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                  {t("插件通过 Chrome 原生消息直连桌面端，点一下即可剪藏链接、选中文字、截图、PDF 与正文快照，无需令牌、无需常驻服务。安装只需一次。")}
                </p>
                {nativeHostInstalled && !nativeHostResult && (
                  <p className="mt-2 text-[11px] text-[var(--status-success, #16a34a)]">{t("主机已注册。若还未加载插件，可点「重新安装」查看步骤。")}</p>
                )}
                {nativeHostResult && (
                  <div className="mt-3 space-y-2 rounded-md border border-[var(--border)] p-3">
                    <p className="text-xs leading-relaxed">{nativeHostResult.instructions}</p>
                    <div className="flex items-start gap-2">
                      <code className="min-w-0 flex-1 break-all text-[11px] leading-relaxed text-[var(--muted)]">{nativeHostResult.extension_dir}</code>
                      <Button size="sm" variant="ghost" onClick={() => void copyExtensionPath(nativeHostResult.extension_dir)}>
                        <Copy size={12} />{t("复制路径")}
                      </Button>
                    </div>
                  </div>
                )}
                {nativeHostError && <p className="mt-2 text-xs leading-relaxed text-red-600">{nativeHostError}</p>}
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">
                  {t("安装后请完全退出并重新打开 Chrome，插件才会读到新注册的主机。")}
                </p>
              </div>
            </div>
          </section>
        )}

        {updatePlatform?.supported && (
          <section className="mb-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--accent)]"><Download size={18} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-medium">{t("应用更新")}</h2>
                  <span className="text-[11px] text-[var(--muted)]">{t("当前")} {updatePlatform.currentVersion}</span>
                </div>
                <Button
                  size="sm"
                  className="mt-3"
                  disabled={checkingUpdate || installingUpdate}
                  onClick={() => void checkForUpdate()}
                >
                  <RefreshCw size={13} className={checkingUpdate ? "animate-spin" : ""} />
                  {checkingUpdate ? t("检查中…") : t("检查更新")}
                </Button>
                {update && (
                  <div className="mt-3 rounded-md border border-[var(--border)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[13px] font-medium">Foxnest {update.version}</p>
                      {"size" in update && (
                        <span className="text-[11px] text-[var(--muted)]">{formatUpdateSize(update.size)}</span>
                      )}
                    </div>
                    {update.notes && <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[var(--muted)]">{update.notes}</p>}
                    <Button
                      size="sm"
                      variant="primary"
                      className="mt-3"
                      disabled={installingUpdate}
                      onClick={() => void downloadAndInstall()}
                    >
                      <Download size={13} className={installingUpdate ? "animate-pulse" : ""} />
                      {installingUpdate ? t("下载中…") : updateNeedsPermission ? t("继续安装") : t("下载并安装")}
                    </Button>
                  </div>
                )}
                {downloadProgress && (
                  <div className="mt-3">
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-[width]"
                        style={{ width: `${downloadProgress.total > 0 ? Math.min(100, downloadProgress.downloaded / downloadProgress.total * 100) : 0}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--muted)]">
                      {t("已下载")} {(downloadProgress.downloaded / 1024 / 1024).toFixed(1)} MB
                      {downloadProgress.total > 0 ? ` / ${formatUpdateSize(downloadProgress.total)}` : ""}
                    </p>
                  </div>
                )}
                {updateMessage && <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">{updateMessage}</p>}
                {updateError && <p className="mt-2 text-xs leading-relaxed text-red-600">{updateError}</p>}
              </div>
            </div>
          </section>
        )}

        <AccountSettingsEntry onOpenLogin={() => setPage("login")} />

        <section>
          <h2 className="text-sm font-medium">{t("自动刷新")}</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">{t("开启后，软件启动时会刷新一次，并按所选周期自动更新订阅源")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {AUTO_REFRESH_OPTIONS.map((option) => (
              <button
                key={option.value}
                onClick={() => void setAutoRefreshMinutes(option.value)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs",
                  settings.autoRefreshMinutes === option.value
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] hover:border-[var(--accent)]/50",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <section className="mt-7">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium">{t("翻译")}</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">{t("划词优先查询内置词典，未收录时使用已配置的引擎")}</p>
            </div>
            <Toggle
              checked={settings.translationEnabled}
              onChange={(next) => void setTranslationEnabled(next)}
              label={settings.translationEnabled ? t("关闭翻译") : t("开启翻译")}
            />
          </div>
          <div className="mt-4">
            <p className="text-xs text-[var(--muted)]">
              {t("目标语言 · 文章已经是目标语言时会自动跳过翻译")}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {TARGET_LANGUAGES.map((option) => (
                <button
                  key={option.value}
                  onClick={() => void setTranslationTargetLanguage(option.value)}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs transition-colors",
                    settings.translationTargetLanguage === option.value
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] hover:border-[var(--accent)]/50",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            {TRANSLATION_ENGINES.map((option) => (
              <button
                key={option.value}
                onClick={() => void setTranslationEngine(option.value)}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors",
                  settings.translationEngine === option.value
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]/50",
                )}
              >
                <p className="text-[13px] font-medium">{option.label}</p>
                <p className="mt-1 text-[11px] leading-snug text-[var(--muted)]">{option.hint}</p>
              </button>
            ))}
          </div>
          {settings.translationEngine !== "dictionary" && (
            <div className="mt-3 space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <label className="block text-xs text-[var(--muted)]">
                {t("引擎地址")}
                <Input
                  className="mt-1"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder={settings.translationEngine === "ollama" ? "http://127.0.0.1:11434" : "https://api.example.com/v1"}
                />
              </label>
              <label className="block text-xs text-[var(--muted)]">
                {t("模型名称")}
                <Input
                  className="mt-1"
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder={settings.translationEngine === "ollama" ? "qwen3:8b" : "your-model-name"}
                />
              </label>
              {settings.translationEngine === "openai" && (
                <label className="block text-xs text-[var(--muted)]">
                  API Key{hasApiKey ? t("（已保存）") : ""}
                  <Input
                    className="mt-1"
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    onFocus={loadApiKeyState}
                    placeholder={hasApiKey ? t("留空则保留现有密钥") : browserMode ? t("保存在当前浏览器（明文）") : t("可选，保存在系统钥匙串")}
                    autoComplete="off"
                  />
                </label>
              )}
              {translationError && <p className="text-xs text-red-600">{translationError}</p>}
              <div className="flex items-center justify-end gap-2">
                {hasApiKey && settings.translationEngine === "openai" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      void clearTranslationKey().then(() => setHasApiKey(false));
                    }}
                  >
                    {t("清除密钥")}
                  </Button>
                )}
                <Button size="sm" variant="primary" disabled={savingTranslation} onClick={() => void saveTranslationConfig()}>
                  {savingTranslation ? t("保存中…") : t("保存配置")}
                </Button>
              </div>
            </div>
          )}
        </section>

        <section className="mt-7">
          <h2 className="text-sm font-medium">{t("外观")}</h2>
          <div className="mt-3 flex gap-2">
            {(["light", "dark", "system"] as const).map((theme) => (
              <button
                key={theme}
                onClick={() => void setTheme(theme)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs",
                  settings.theme === theme
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] hover:border-[var(--accent)]/50",
                )}
              >
                {theme === "light" ? t("浅色") : theme === "dark" ? t("深色") : t("跟随系统")}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]">{t("界面语言")}</p>
          <div className="mt-2 flex gap-2">
            {(["zh", "en"] as const).map((lang) => (
              <button
                key={lang}
                onClick={() => void setUILanguage(lang)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs",
                  settings.uiLanguage === lang
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] hover:border-[var(--accent)]/50",
                )}
              >
                {lang === "zh" ? "简体中文" : "English"}
              </button>
            ))}
          </div>
        </section>

        {desktopShortcuts && (
          <section className="mt-7">
            <h2 className="text-sm font-medium">{t("键盘快捷键")}</h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              {t("阅读文章时可使用以下快捷键；在输入框、弹窗与沉浸阅读中自动禁用。")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                ["J", t("下一篇")],
                ["K", t("上一篇")],
                ["U", t("返回列表")],
              ].map(([key, label]) => (
                <span
                  key={key}
                  className="flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--muted)]"
                >
                  <kbd className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)]">
                    {key}
                  </kbd>
                  {label}
                </span>
              ))}
            </div>
          </section>
        )}

        {AutomationPanel && <AutomationPanel />}
        {PodcastOfflinePanel && <PodcastOfflinePanel />}

        <section className="mt-7 pb-6">
          <h2 className="text-sm font-medium">{t("反馈与建议")}</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
            {t("遇到问题或有功能建议？会在 GitHub 新建 Issue，并自动带上当前版本和平台信息。你的订阅内容、文章和剪藏不会被发送。")}
          </p>
          <div className="mt-3">
            <Button size="sm" variant="primary" onClick={giveFeedback}>
              <MessageCircle size={13} />
              {t("提交反馈")}
            </Button>
          </div>
          <p className="mt-2 break-all text-[11px] leading-relaxed text-[var(--muted)]">
            {t("如未自动打开，可访问 github.com/boomesy2023/foxnest/issues 手动提交。")}
          </p>
        </section>

        <section className="mt-7 pb-6">
          <h2 className="text-sm font-medium">{t("关于")}</h2>
          <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs leading-relaxed text-[var(--muted)]">
            <p className="font-medium text-[var(--text)]">
              Foxnest v{appVersion} · {detectFeedbackPlatform(navigator.userAgent)}
            </p>
            <p className="mt-1">{t("本地优先的 RSS / 播客阅读器，数据只保存在这台设备上。")}</p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              <button
                type="button"
                className="underline underline-offset-2 hover:text-[var(--text)]"
                onClick={() => void openExternalUrl("https://github.com/boomesy2023/foxnest/blob/main/PRIVACY.md")}
              >
                {t("隐私说明")}
              </button>
              <button
                type="button"
                className="underline underline-offset-2 hover:text-[var(--text)]"
                onClick={() => void openExternalUrl("https://github.com/boomesy2023/foxnest/blob/main/LICENSE")}
              >
                {t("Apache 2.0 协议")}
              </button>
              <button
                type="button"
                className="underline underline-offset-2 hover:text-[var(--text)]"
                onClick={() => void openExternalUrl("https://github.com/boomesy2023/foxnest")}
              >
                {t("项目主页")}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
