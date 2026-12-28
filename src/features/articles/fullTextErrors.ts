import { t } from "../../i18n";
/** Pure error classification for full-text fetching, shared by store and reader. */

export type FullTextErrorCode =
  | "no-link"
  | "web-unsupported"
  | "timeout"
  | "anti-bot"
  | "http-error"
  | "network"
  | "empty"
  | "too-large"
  | "unknown";

export interface FullTextErrorInfo {
  code: FullTextErrorCode;
  message: string;
  hint: string;
  retryable: boolean;
}

const CHALLENGE_PATTERNS = [
  /<title>[^<]*(just a moment|attention required|checking your browser|access denied|verify you are human)/i,
  /(cf-browser-verification|challenge-platform|turnstile|_cf_chl_opt)/i,
  // Volcengine WAF (e.g. 36kr) returns HTTP 200 with a JS verification challenge.
  /__waf_verification_challenge/i,
  /正在进行安全检测/i,
];

/** Detect Cloudflare / Volcengine WAF challenge HTML returned with HTTP 200. */
export function detectAntiBotPage(html: string): boolean {
  const head = html.slice(0, 8192);
  const tail = html.slice(-4096);
  return CHALLENGE_PATTERNS.some((pattern) => pattern.test(head) || pattern.test(tail));
}

/** Turn raw fetch errors and HTTP statuses into actionable Chinese guidance. */
export function classifyFullTextError(input: unknown, status?: number): FullTextErrorInfo {
  if (input && typeof input === "object" && "code" in input && "message" in input) {
    return input as FullTextErrorInfo;
  }
  const raw = input instanceof Error ? input.message : String(input ?? "");
  const antiBotHint = t("站点要求人机验证，自动抓取被拦截。若弹出验证窗口，完成验证后会自动继续；也可点「查看原文」直接在浏览器阅读。");

  if (status === 403 || status === 429 || status === 503 || CHALLENGE_PATTERNS.some((p) => p.test(raw))) {
    return { code: "anti-bot", message: t("站点拦截了自动抓取"), hint: antiBotHint, retryable: true };
  }
  if (/timed?\s*out|timeout/i.test(raw)) {
    return {
      code: "timeout",
      message: t("抓取超时（120 秒）"),
      hint: t("站点响应较慢，可稍后重试，或直接打开原文阅读。"),
      retryable: true,
    };
  }
  if (/exceeds \d+ bytes|too large/i.test(raw)) {
    return {
      code: "too-large",
      message: t("原文页面超过抓取上限"),
      hint: t("页面体积过大，请直接打开原文阅读。"),
      retryable: false,
    };
  }
  if (/failed to resolve|dns|connection|network|error sending request|connect/i.test(raw)) {
    return {
      code: "network",
      message: t("无法连接到原文站点"),
      hint: t("请检查网络或代理后重试，也可直接打开原文。"),
      retryable: true,
    };
  }
  if (status !== undefined && status >= 400) {
    const message = `HTTP ${status}`;
    const hint =
      status === 404 || status === 410
        ? t("原文可能已删除或链接失效，可打开原文确认。")
        : status >= 500
          ? t("源站暂时不可用，可稍后重试。")
          : t("源站拒绝了抓取请求，可打开原文阅读。");
    return { code: "http-error", message, hint, retryable: status >= 500 };
  }
  return {
    code: "unknown",
    message: raw || t("全文抓取失败"),
    hint: t("可重试一次，或直接打开原文阅读。"),
    retryable: true,
  };
}
