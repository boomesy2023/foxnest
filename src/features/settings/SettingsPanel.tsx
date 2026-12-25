import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Copy, Database, Download, Globe, MessageCircle, RefreshCw, Smartphone } from "lucide-react";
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
import { version as appVersion } from "../../../package.json";
import { AccountSettingsEntry } from "../account/accountSlot";
import { isDesktopShortcutsEnabled } from "../reader/useReadingShortcuts";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const AUTO_REFRESH_OPTIONS = [
  { value: 0, label: "关闭" },
  { value: 15, label: "15 分钟" },
  { value: 30, label: "30 分钟" },
  { value: 60, label: "60 分钟" },
];

const TRANSLATION_ENGINES: Array<{ value: TranslationEngine; label: string; hint: string }> = [
  { value: "dictionary", label: "离线词典", hint: "内置 3 万词条，不联网" },
  { value: "openai", label: "OpenAI 兼容", hint: "自定义接口与模型" },
  { value: "ollama", label: "Ollama", hint: "本地模型服务" },
];

export function SettingsPanel() {
  const desktopShortcuts = isDesktopShortcutsEnabled();
  const settings = useAppStore((s) => s.settings);
  const setPage = useAppStore((s) => s.setPage);
  const setTheme = useAppStore((s) => s.setTheme);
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
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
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
  const [apkRelease, setApkRelease] = useState<{ version: string; url: string; size: number } | null>(null);
  const [nativeHostInstalled, setNativeHostInstalled] = useState(false);
  const [nativeHostBusy, setNativeHostBusy] = useState(false);
  const [nativeHostResult, setNativeHostResult] = useState<NativeHostInstallResult | null>(null);
  const [nativeHostError, setNativeHostError] = useState("");

  useEffect(() => {
    if (!browserMode) return;
    let cancelled = false;
    void fetch("/updates/android-arm64.json", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ version?: string; url?: string; size?: number }>) : null))
      .then((data) => {
        if (!cancelled && data?.version && data.url) {
          // Download from this same origin: the APK ships in /downloads of the
          // published site and is served with the session cookie. The manifest
          // still carries the absolute CDN URL for the Android in-app updater.
          const fileName = data.url.split("/").pop() || "";
          const downloadUrl = fileName ? `/downloads/${fileName}` : data.url;
          setApkRelease({ version: data.version, url: downloadUrl, size: data.size ?? 0 });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [browserMode]);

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
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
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
      setNativeHostError(error instanceof Error ? error.message : "安装失败");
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
      setTranslationError(error instanceof Error ? error.message : "翻译配置保存失败");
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
      if (!nextUpdate) setUpdateMessage("当前已是最新版本");
    } catch (error) {
      setUpdateError(
        isDesktopUpdate
          ? describeUpdateError(error)
          : error instanceof Error
            ? error.message
            : "检查更新失败",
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
        setUpdateMessage("下载与校验完成，正在安装…");
      }
    };
    try {
      if (isDesktopUpdate) {
        await installDesktopUpdate(onEvent);
        setUpdateMessage("安装完成，正在重新启动…");
        return;
      }
      const result = await installAndroidUpdate(onEvent);
      if (result.status === "permission_requested") {
        setUpdateNeedsPermission(true);
        setUpdateMessage("请允许 Foxnest 安装未知应用，返回后再次点击“继续安装”。");
      } else {
        setUpdateMessage("安装器已打开，请确认安装。");
      }
    } catch (error) {
      setUpdateError(
        isDesktopUpdate
          ? describeUpdateError(error)
          : error instanceof Error
            ? error.message
            : "下载或安装失败",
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
              <span className="text-sm font-medium">数据主控台</span>
              <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-medium text-white">NEW</span>
            </span>
            <span className="mt-0.5 block text-xs text-[var(--muted)]">
              查看数据资产、回顾阅读轨迹，导出备份与归档
            </span>
          </span>
          <ArrowRight size={16} className="shrink-0 text-[var(--muted)]" />
        </button>

        {browserMode && (
          <section className="mb-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--accent)]"><Smartphone size={18} /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-medium">安装到主屏幕</h2>
                {installPrompt ? (
                  <>
                    <p className="mt-1 text-xs text-[var(--muted)]">安装后可像普通应用一样打开，并支持离线阅读。</p>
                    <Button
                      size="sm"
                      variant="primary"
                      className="mt-3"
                      onClick={() => {
                        void installPrompt.prompt();
                        void installPrompt.userChoice.finally(() => setInstallPrompt(null));
                      }}
                    >
                      安装 Foxnest
                    </Button>
                  </>
                ) : (
                  <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                    iPhone / iPad：用 Safari 打开后，点“分享”并选择“添加到主屏幕”。Android：在浏览器菜单中选择“安装应用”或“添加到主屏幕”。
                  </p>
                )}
              </div>
            </div>
          </section>
        )}

        {!isTauri() && (
          <section className="mb-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--accent)]"><Smartphone size={18} /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-medium">Android 客户端</h2>
                <p className="mt-1 text-xs text-[var(--muted)]">直接下载安装包，无需通过电脑连接手机。</p>
                {apkRelease ? (
                  <a
                    href={apkRelease.url}
                    download={apkRelease.url.split("/").pop()}
                    className="mt-3 inline-flex items-center gap-2 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                  >
                    下载 Android APK v{apkRelease.version}（arm64，{(apkRelease.size / 1048576).toFixed(1)} MB）
                  </a>
                ) : (
                  <p className="mt-3 text-xs text-[var(--muted)]">正在获取最新版本信息…</p>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">
                  仅支持 Android 8.0+、arm64。首次安装时需在系统设置中允许浏览器或文件管理器“安装未知应用”。
                </p>
              </div>
            </div>
          </section>
        )}

        {desktopApp && (
          <section className="mb-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--accent)]"><Globe size={18} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-medium">浏览器插件剪藏</h2>
                  <Button size="sm" variant={nativeHostInstalled ? "ghost" : "primary"} disabled={nativeHostBusy} onClick={() => void installBrowserClip()}>
                    {nativeHostBusy ? "安装中…" : nativeHostInstalled ? "重新安装" : "安装浏览器剪藏"}
                  </Button>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                  插件通过 Chrome 原生消息直连桌面端，点一下即可剪藏链接、选中文字、截图、PDF 与正文快照，无需令牌、无需常驻服务。安装只需一次。
                </p>
                {nativeHostInstalled && !nativeHostResult && (
                  <p className="mt-2 text-[11px] text-[var(--status-success, #16a34a)]">主机已注册。若还未加载插件，可点「重新安装」查看步骤。</p>
                )}
                {nativeHostResult && (
                  <div className="mt-3 space-y-2 rounded-md border border-[var(--border)] p-3">
                    <p className="text-xs leading-relaxed">{nativeHostResult.instructions}</p>
                    <div className="flex items-start gap-2">
                      <code className="min-w-0 flex-1 break-all text-[11px] leading-relaxed text-[var(--muted)]">{nativeHostResult.extension_dir}</code>
                      <Button size="sm" variant="ghost" onClick={() => void copyExtensionPath(nativeHostResult.extension_dir)}>
                        <Copy size={12} />复制路径
                      </Button>
                    </div>
                  </div>
                )}
                {nativeHostError && <p className="mt-2 text-xs leading-relaxed text-red-600">{nativeHostError}</p>}
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">
                  安装后请完全退出并重新打开 Chrome，插件才会读到新注册的主机。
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
                  <h2 className="text-sm font-medium">应用更新</h2>
                  <span className="text-[11px] text-[var(--muted)]">当前 {updatePlatform.currentVersion}</span>
                </div>
                <Button
                  size="sm"
                  className="mt-3"
                  disabled={checkingUpdate || installingUpdate}
                  onClick={() => void checkForUpdate()}
                >
                  <RefreshCw size={13} className={checkingUpdate ? "animate-spin" : ""} />
                  {checkingUpdate ? "检查中…" : "检查更新"}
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
                      {installingUpdate ? "下载中…" : updateNeedsPermission ? "继续安装" : "下载并安装"}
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
                      已下载 {(downloadProgress.downloaded / 1024 / 1024).toFixed(1)} MB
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
          <h2 className="text-sm font-medium">自动刷新</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">开启后，软件启动时会刷新一次，并按所选周期自动更新订阅源</p>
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
              <h2 className="text-sm font-medium">翻译</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">划词优先查询内置词典，未收录时使用已配置的引擎</p>
            </div>
            <Toggle
              checked={settings.translationEnabled}
              onChange={(next) => void setTranslationEnabled(next)}
              label={settings.translationEnabled ? "关闭翻译" : "开启翻译"}
            />
          </div>
          <div className="mt-4">
            <p className="text-xs text-[var(--muted)]">
              目标语言 · 文章已经是目标语言时会自动跳过翻译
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
                引擎地址
                <Input
                  className="mt-1"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder={settings.translationEngine === "ollama" ? "http://127.0.0.1:11434" : "https://api.example.com/v1"}
                />
              </label>
              <label className="block text-xs text-[var(--muted)]">
                模型名称
                <Input
                  className="mt-1"
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder={settings.translationEngine === "ollama" ? "qwen3:8b" : "your-model-name"}
                />
              </label>
              {settings.translationEngine === "openai" && (
                <label className="block text-xs text-[var(--muted)]">
                  API Key{hasApiKey ? "（已保存）" : ""}
                  <Input
                    className="mt-1"
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    onFocus={loadApiKeyState}
                    placeholder={hasApiKey ? "留空则保留现有密钥" : browserMode ? "保存在当前浏览器（明文）" : "可选，保存在系统钥匙串"}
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
                    清除密钥
                  </Button>
                )}
                <Button size="sm" variant="primary" disabled={savingTranslation} onClick={() => void saveTranslationConfig()}>
                  {savingTranslation ? "保存中…" : "保存配置"}
                </Button>
              </div>
            </div>
          )}
        </section>

        <section className="mt-7">
          <h2 className="text-sm font-medium">外观</h2>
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
                {theme === "light" ? "浅色" : theme === "dark" ? "深色" : "跟随系统"}
              </button>
            ))}
          </div>
        </section>

        {desktopShortcuts && (
          <section className="mt-7">
            <h2 className="text-sm font-medium">键盘快捷键</h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              阅读文章时可使用以下快捷键；在输入框、弹窗与沉浸阅读中自动禁用。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                ["J", "下一篇"],
                ["K", "上一篇"],
                ["U", "返回列表"],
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

        <section className="mt-7 pb-6">
          <h2 className="text-sm font-medium">反馈与建议</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
            遇到问题或有功能建议？会在 GitHub 新建 Issue，并自动带上当前版本和平台信息。你的订阅内容、文章和剪藏不会被发送。
          </p>
          <div className="mt-3">
            <Button size="sm" variant="primary" onClick={giveFeedback}>
              <MessageCircle size={13} />
              提交反馈
            </Button>
          </div>
          <p className="mt-2 break-all text-[11px] leading-relaxed text-[var(--muted)]">
            如未自动打开，可访问 github.com/boomesy2023/foxnest/issues 手动提交。
          </p>
        </section>

        <section className="mt-7 pb-6">
          <h2 className="text-sm font-medium">关于</h2>
          <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs leading-relaxed text-[var(--muted)]">
            <p className="font-medium text-[var(--text)]">
              Foxnest v{appVersion} · {detectFeedbackPlatform(navigator.userAgent)}
            </p>
            <p className="mt-1">本地优先的 RSS / 播客阅读器，数据只保存在这台设备上。</p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              <button
                type="button"
                className="underline underline-offset-2 hover:text-[var(--text)]"
                onClick={() => void openExternalUrl("https://github.com/boomesy2023/foxnest/blob/main/PRIVACY.md")}
              >
                隐私说明
              </button>
              <button
                type="button"
                className="underline underline-offset-2 hover:text-[var(--text)]"
                onClick={() => void openExternalUrl("https://github.com/boomesy2023/foxnest/blob/main/LICENSE")}
              >
                Apache 2.0 协议
              </button>
              <button
                type="button"
                className="underline underline-offset-2 hover:text-[var(--text)]"
                onClick={() => void openExternalUrl("https://github.com/boomesy2023/foxnest")}
              >
                项目主页
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
