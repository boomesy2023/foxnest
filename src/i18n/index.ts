import { en } from "./en";
import { zh } from "./zh";

export type UILanguage = "zh" | "en";
export type MessageKey = keyof typeof zh;

let language: UILanguage = "zh";

/** First-run default: Chinese browsers get zh, everything else gets en. */
export function detectDefaultUILanguage(): UILanguage {
  if (typeof navigator === "undefined") return "zh";
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function setUILanguage(next: UILanguage): void {
  language = next;
  if (typeof document !== "undefined") {
    document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
  }
}

export function getUILanguage(): UILanguage {
  return language;
}

/** Look up a UI string by its Chinese source text, with optional {var} interpolation. */
export function t(key: MessageKey, vars?: Record<string, string | number | undefined>): string {
  const template = (language === "en" ? en[key] || zh[key] : zh[key]) as string;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars[name] === undefined ? `{${name}}` : String(vars[name]),
  );
}
