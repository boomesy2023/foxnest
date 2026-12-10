import { useCallback, useEffect, useState } from "react";
import { Copy, Download, Globe, RefreshCw, Smartphone, Trash2, Upload } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import type { AggregationStrength, TranslationEngine } from "../../types";
import { cn } from "../../lib/cn";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { getTranslationApiKey, isTauri } from "../../lib/db";
import {
  countCleanableArticles,
  getStorageStats,
  type StorageStats,
} from "../articles/retentionRepo";
import { exportBackupJson, pickBackupFile, saveBackupFile } from "./backup";
import {
  getBridgeStatus,
  startBridge,
  stopBridge,
  type BridgeStatus,
} from "../../lib/clipBridge";
import {
  checkAndroidUpdate,
  getUpdatePlatformInfo,
  installAndroidUpdate,
  type AndroidUpdateInfo,
  type UpdatePlatformInfo,
} from "../../lib/updater";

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

const STRENGTHS: Array<{ value: AggregationStrength; label: string; hint: string }> = [
  { value: "conservative", label: "保守", hint: "只聚Title几乎相同的报道，误聚最少" },
  { value: "normal", label: "标准", hint: "语义相近且实体重合即归为同一话题" },
  { value: "aggressive", label: "激进", hint: "放宽相似度，聚合更深入但可能误聚" },
];

function invokeErrorText(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

const TRANSLATION_ENGINES: Array<{ value: TranslationEngine; label: string; hint: string }> = [
  { value: "dictionary", label: "离线词典", hint: "内置 3 万词条，不联网" },
  { value: "openai", label: "OpenAI 兼容", hint: "自定义接口与模型" },
  { value: "ollama", label: "Ollama", hint: "本地模型服务" },
];

const RETENTION_OPTIONS = [
  { value: 0, label: "关闭" },
  { value: 30, label: "30 天" },
  { value: 90, label: "90 天" },
  { value: 180, label: "180 天" },
  { value: 365, label: "365 天" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-[var(--muted)]">{label}</dt>
      <dd className="mt-0.5 text-[13px] tabular-nums">{value}</dd>
    </div>
  );
}

export function SettingsPanel() {
  const settings = useAppStore((s) => s.settings);
  const setStrength = useAppStore((s) => s.setStrength);
  const setTimeWindow = useAppStore((s) => s.setTimeWindow);
  const setTheme = useAppStore((s) => s.setTheme);
  const setConvertTraditional = useAppStore((s) => s.setConvertTraditional);
  const setAutoRefreshMinutes = useAppStore((s) => s.setAutoRefreshMinutes);
  const setTranslationEnabled = useAppStore((s) => s.setTranslationEnabled);
  const setTranslationEngine = useAppStore((s) => s.setTranslationEngine);
  const updateTranslationConfig = useAppStore((s) => s.updateTranslationConfig);
  const saveTranslationKey = useAppStore((s) => s.saveTranslationKey);
  const clearTranslationKey = useAppStore((s) => s.clearTranslationKey);
  const setRetentionDays = useAppStore((s) => s.setRetentionDays);
  const cleanupArticlesNow = useAppStore((s) => s.cleanupArticlesNow);
  const importBackup = useAppStore((s) => s.importBackup);
  const busy = useAppStore((s) => s.busy);
  const [baseUrl, setBaseUrl] = useState(settings.translationBaseUrl);
  const [model, setModel] = useState(settings.translationModel);
  const [apiKey, setApiKey] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [savingTranslation, setSavingTranslation] = useState(false);
  const [translationError, setTranslationError] = useState("");
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [updatePlatform, setUpdatePlatform] = useState<UpdatePlatformInfo | null>(null);
  const [update, setUpdate] = useState<AndroidUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState("");
  const [updateError, setUpdateError] = useState("");
  const [updateNeedsPermission, setUpdateNeedsPermission] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{ downloaded: number; total: number } | null>(null);
  const browserMode = !isTauri();
  const mobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const bridgeAvailable = !browserMode && !mobileDevice;
  const [apkRelease, setApkRelease] = useState<{ version: string; url: string; size: number } | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeError, setBridgeError] = useState("");
  const [bridgeCopied, setBridgeCopied] = useState(false);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [statsError, setStatsError] = useState("");
  const [cleanable, setCleanable] = useState<number | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [backupError, setBackupError] = useState("");
  const retentionDays = settings.retentionDays;

  useEffect(() => {
    if (!browserMode) return;
    let cancelled = false;
    void fetch("/updates/android-arm64.json", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ version?: string; url?: string; size?: number }>) : null))
      .then((data) => {
        if (!cancelled && data?.version && data.url) {
          setApkRelease({ version: data.version, url: data.url, size: data.size ?? 0 });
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
    if (!bridgeAvailable) return;
    let cancelled = false;
    void getBridgeStatus()
      .then((status) => {
        if (!cancelled) setBridgeStatus(status);
      })
      .catch((error) => {
        if (!cancelled) setBridgeError(invokeErrorText(error, "读取桥接状态失败"));
      });
    return () => {
      cancelled = true;
    };
  }, [bridgeAvailable]);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
  }, []);

  useEffect(() => {
    setBaseUrl(settings.translationBaseUrl);
    setModel(settings.translationModel);
  }, [settings.translationBaseUrl, settings.translationModel]);

  useEffect(() => {
    let cancelled = false;
    void getTranslationApiKey()
      .then((key) => {
        if (!cancelled) setHasApiKey(Boolean(key));
      })
      .catch(() => {
        if (!cancelled) setHasApiKey(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadStorage = useCallback(async () => {
    try {
      const [nextStats, nextCleanable] = await Promise.all([
        getStorageStats(),
        countCleanableArticles(retentionDays),
      ]);
      setStats(nextStats);
      setCleanable(nextCleanable);
      setStatsError("");
    } catch (error) {
      setStatsError(invokeErrorText(error, "读取存储统计失败"));
    }
  }, [retentionDays]);

  useEffect(() => {
    setConfirmCleanup(false);
    void loadStorage();
  }, [loadStorage]);

  const runCleanup = async () => {
    setCleaning(true);
    try {
      await cleanupArticlesNow();
    } finally {
      setCleaning(false);
      setConfirmCleanup(false);
      await loadStorage();
    }
  };

  const exportBackup = async () => {
    setExporting(true);
    setBackupError("");
    try {
      await saveBackupFile(await exportBackupJson());
    } catch (error) {
      setBackupError(invokeErrorText(error, "导出备份失败"));
    } finally {
      setExporting(false);
    }
  };

  const restoreBackupFile = async () => {
    setBackupError("");
    const file = await pickBackupFile();
    if (!file) return;
    setImporting(true);
    try {
      await importBackup(file.text);
      await loadStorage();
    } finally {
      setImporting(false);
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

  const checkForUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError("");
    setUpdateMessage("");
    setUpdateNeedsPermission(false);
    try {
      const nextUpdate = await checkAndroidUpdate();
      setUpdate(nextUpdate);
      if (!nextUpdate) setUpdateMessage("当前已是最新版本");
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : "检查更新失败");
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
    try {
      const result = await installAndroidUpdate((event) => {
        if (event.event === "progress") {
          setDownloadProgress({ downloaded: event.data.downloaded, total: event.data.contentLength });
        }
        if (event.event === "finished") {
          setDownloadProgress(null);
          setUpdateMessage("下载与校验完成，正在打开安装器…");
        }
      });
      if (result.status === "permission_requested") {
        setUpdateNeedsPermission(true);
        setUpdateMessage("请允许 Foxnest 安装未知应用，返回后再次点击“继续安装”。");
      } else {
        setUpdateMessage("安装器已打开，请确认安装。");
      }
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : "下载或安装失败");
    } finally {
      setInstallingUpdate(false);
    }
  };

  const formatUpdateSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

  const toggleBridge = async () => {
    setBridgeBusy(true);
    setBridgeError("");
    try {
      setBridgeStatus(bridgeStatus?.enabled ? await stopBridge() : await startBridge());
    } catch (error) {
      setBridgeError(invokeErrorText(error, "桥接状态切换失败"));
    } finally {
      setBridgeBusy(false);
    }
  };

  const copyBridgeToken = async () => {
    if (!bridgeStatus?.token) return;
    try {
      await navigator.clipboard.writeText(bridgeStatus.token);
      setBridgeCopied(true);
      window.setTimeout(() => setBridgeCopied(false), 1500);
    } catch {
      setBridgeError("复制失败，请手动选择令牌");
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-8 md:py-7">
      <div className="mx-auto max-w-2xl">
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

        {bridgeAvailable && (
          <section className="mb-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--accent)]"><Globe size={18} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-medium">浏览器剪藏桥接</h2>
                  <Button
                    size="sm"
                    variant={bridgeStatus?.enabled ? "ghost" : "primary"}
                    disabled={bridgeBusy}
                    onClick={() => void toggleBridge()}
                  >
                    {bridgeBusy ? "处理中…" : bridgeStatus?.enabled ? "停止桥接" : "开启桥接"}
                  </Button>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                  开启后，Chrome 插件可以把当前页面、选中文字、图片或视频地址发送到 Foxnest。服务只监听本机
                  <code className="mx-1 text-[11px]">127.0.0.1:{bridgeStatus?.port ?? 27831}</code>
                  ，不会暴露到局域网。
                </p>
                {bridgeStatus?.token && (
                  <div className="mt-3 rounded-md border border-[var(--border)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--muted)]">插件连接令牌</span>
                      <Button size="sm" variant="ghost" onClick={() => void copyBridgeToken()}>
                        <Copy size={12} />
                        {bridgeCopied ? "已复制" : "复制"}
                      </Button>
                    </div>
                    <code className="mt-2 block break-all text-[11px] leading-relaxed text-[var(--muted)]">
                      {bridgeStatus.token}
                    </code>
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">
                      在 Chrome 插件弹窗中填入接口地址和令牌，即可开始剪藏。
                    </p>
                  </div>
                )}
                {bridgeError && <p className="mt-2 text-xs leading-relaxed text-red-600">{bridgeError}</p>}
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
                      <span className="text-[11px] text-[var(--muted)]">{formatUpdateSize(update.size)}</span>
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

        <section>
          <h2 className="text-sm font-medium">聚合强度</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">决定两篇文章被归为同一话题的严格程度</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {STRENGTHS.map((option) => (
              <button
                key={option.value}
                disabled={busy}
                onClick={() => void setStrength(option.value)}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors disabled:opacity-50",
                  settings.aggregationStrength === option.value
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]/50",
                )}
              >
                <p className="text-[13px] font-medium">{option.label}</p>
                <p className="mt-1 text-[11px] leading-snug text-[var(--muted)]">{option.hint}</p>
              </button>
            ))}
          </div>
          <div className="mt-3 rounded-md bg-[var(--surface)] px-3 py-2 text-[11px] text-[var(--muted)]">
            当前相似度阈值 {settings.similarityThreshold} · 实体重合阈值 {settings.entityOverlapThreshold}
          </div>
        </section>

        <section className="mt-7">
          <h2 className="text-sm font-medium">时间窗</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">超过此时间跨度的报道不会被归入同一话题</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[12, 24, 48, 72, 168].map((hours) => (
              <button
                key={hours}
                disabled={busy}
                onClick={() => void setTimeWindow(hours)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs disabled:opacity-50",
                  settings.timeWindowHours === hours
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] hover:border-[var(--accent)]/50",
                )}
              >
                {hours} 小时
              </button>
            ))}
          </div>
        </section>

        <section className="mt-7">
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
            <button
              onClick={() => void setTranslationEnabled(!settings.translationEnabled)}
              className={cn(
                "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                settings.translationEnabled ? "bg-[var(--accent)]" : "bg-[var(--border)]",
              )}
              aria-label={settings.translationEnabled ? "关闭翻译" : "开启翻译"}
            >
              <span
                className={cn(
                  "absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
                  settings.translationEnabled ? "translate-x-[18px]" : "translate-x-0.5",
                )}
              />
            </button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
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

        <section className="mt-7">
          <h2 className="text-sm font-medium">文字显示</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">仅影响显示，订阅源的原始内容保持不变</p>
          <button
            onClick={() => void setConvertTraditional(!settings.convertTraditional)}
            className="mt-3 flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left transition-colors hover:border-[var(--accent)]/50"
          >
            <span>
              <span className="block text-[13px] font-medium">繁体转简体</span>
              <span className="mt-0.5 block text-[11px] text-[var(--muted)]">自动把繁体中文文章转为简体显示</span>
            </span>
            <span
              className={cn(
                "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                settings.convertTraditional ? "bg-[var(--accent)]" : "bg-[var(--border)]",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
                  settings.convertTraditional ? "translate-x-[18px]" : "translate-x-0.5",
                )}
              />
            </span>
          </button>
        </section>

        <section className="mt-7 pb-6">
          <h2 className="text-sm font-medium">存储与清理</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
            只会清理「已读、未收藏、无笔记、不在手动话题中」的文章，清理后无法恢复，建议先导出备份。
          </p>

          <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            {stats ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                <StatItem label="文章" value={`${stats.articleCount} 篇`} />
                <StatItem label="未读" value={`${stats.unreadCount} 篇`} />
                <StatItem label="已收藏" value={`${stats.starredCount} 篇`} />
                <StatItem label="笔记" value={`${stats.noteCount} 条`} />
                <StatItem label="剪藏" value={`${stats.clippingCount} 条`} />
                <StatItem label="手动话题" value={`${stats.manualTopicCount} 个`} />
                <StatItem label="正文占用（估算）" value={formatBytes(stats.contentBytes)} />
                <StatItem
                  label="最早文章"
                  value={stats.oldestPublishedAt > 0
                    ? new Date(stats.oldestPublishedAt).toLocaleDateString("zh-CN")
                    : "—"}
                />
              </dl>
            ) : (
              <p className="text-xs text-[var(--muted)]">{statsError || "正在统计…"}</p>
            )}
            {statsError && stats && <p className="mt-2 text-xs text-red-600">{statsError}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void loadStorage()}>
                <RefreshCw size={13} />
                刷新统计
              </Button>
              <Button size="sm" disabled={exporting} onClick={() => void exportBackup()}>
                <Download size={13} />
                {exporting ? "导出中…" : "导出备份"}
              </Button>
              <Button size="sm" disabled={importing || busy} onClick={() => void restoreBackupFile()}>
                <Upload size={13} />
                {importing ? "导入中…" : "导入备份"}
              </Button>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">
              导入会合并同 ID 的数据并覆盖设置项，不会删除现有内容；订阅源令牌、翻译密钥和剪藏附件需要重新填写或重新添加。
            </p>
            {backupError && <p className="mt-2 text-xs text-red-600">{backupError}</p>}
          </div>

          <p className="mt-4 text-xs text-[var(--muted)]">自动清理保留期（启动时执行一次）</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {RETENTION_OPTIONS.map((option) => (
              <button
                key={option.value}
                onClick={() => void setRetentionDays(option.value)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs",
                  retentionDays === option.value
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] hover:border-[var(--accent)]/50",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-xs leading-relaxed text-[var(--muted)]">
              {retentionDays > 0
                ? `当前策略可清理 ${cleanable ?? "…"} 篇超过 ${retentionDays} 天的文章`
                : `不限时间，可清理 ${cleanable ?? "…"} 篇符合条件的文章`}
            </p>
            {confirmCleanup ? (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  disabled={cleaning || busy}
                  onClick={() => void runCleanup()}
                >
                  <Trash2 size={13} />
                  {cleaning ? "清理中…" : `确认清理 ${cleanable ?? 0} 篇`}
                </Button>
                <Button size="sm" variant="ghost" disabled={cleaning} onClick={() => setConfirmCleanup(false)}>
                  取消
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
                disabled={!cleanable || busy}
                onClick={() => setConfirmCleanup(true)}
              >
                <Trash2 size={13} />
                立即清理
              </Button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
