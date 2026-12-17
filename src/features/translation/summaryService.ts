import { getTranslationApiKey, postJson } from "../../lib/db";
import type { Settings, TranslationEngine } from "../../types";
import { splitForTranslation } from "./translationService";

export type SummaryStyle = "tldr" | "bullets" | "structured";

export const SUMMARY_STYLES: SummaryStyle[] = ["tldr", "bullets", "structured"];

export const SUMMARY_STYLE_LABELS: Record<SummaryStyle, string> = {
  tldr: "一句话",
  bullets: "要点",
  structured: "结构化",
};

/** Above this length a single call is split into map-reduce chunks. */
export const MAP_REDUCE_THRESHOLD = 6000;

const STYLE_INSTRUCTIONS: Record<SummaryStyle, string> = {
  tldr: "用一句话概括这段文字的核心内容，不超过 60 字。只输出摘要本身，不要加标题或解释。",
  bullets: "把这段文字总结为 3 到 5 条要点，每条一行、以「- 」开头。只输出要点，不要加开头语或结尾语。",
  structured: "把这段文字总结为「背景、核心观点、结论」三部分，每部分一行、以对应标签加冒号开头。只输出这三行。",
};

const MAP_INSTRUCTION = "提取这段文字的关键事实与观点，用简洁的要点列出，保留数字与专有名词。只输出要点。";
const REDUCE_INSTRUCTION = "根据提供的多个片段要点，";
const REDUCE_TAIL = " 不要重复内容，不要添加片段中没有的信息。";

export function summarySystemPrompt(style: SummaryStyle): string {
  return `你是阅读摘要助手。${STYLE_INSTRUCTIONS[style]} 使用与原文相同的语言。`;
}

export function mapSystemPrompt(): string {
  return `你是阅读摘要助手。${MAP_INSTRUCTION}`;
}

export function reduceSystemPrompt(style: SummaryStyle): string {
  return `你是阅读摘要助手。${REDUCE_INSTRUCTION}${STYLE_INSTRUCTIONS[style]}${REDUCE_TAIL}`;
}

/** Wrap reduce-stage partial summaries into labeled sections for the final call. */
export function buildReduceInput(partials: string[]): string {
  return partials
    .map((part, index) => `【片段 ${index + 1}】\n${part.trim()}`)
    .join("\n\n");
}

/** Decide whether a text needs the map-reduce path based on its trimmed length. */
export function needsMapReduce(text: string, threshold = MAP_REDUCE_THRESHOLD): boolean {
  return text.trim().length > threshold;
}

function engineUrl(settings: Settings): string {
  const base = settings.translationBaseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new Error("请先填写 AI 引擎地址");
  if (settings.translationEngine === "ollama") return `${base}/api/chat`;
  return `${base}/chat/completions`;
}

function responseText(payload: unknown, engine: TranslationEngine): string {
  if (!payload || typeof payload !== "object") throw new Error("AI 引擎返回了无效数据");
  const data = payload as {
    choices?: Array<{ message?: { content?: unknown } }>;
    message?: { content?: unknown };
  };
  const content = engine === "ollama"
    ? data.message?.content
    : data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("AI 引擎没有返回摘要内容");
  }
  return content.trim();
}

async function requestSummary(
  userText: string,
  systemPrompt: string,
  settings: Settings,
): Promise<string> {
  const engine = settings.translationEngine;
  if (engine === "dictionary") throw new Error("AI 摘要需要先在设置中配置 AI 引擎");
  const model = settings.translationModel.trim();
  if (!model) throw new Error("请先填写 AI 引擎的模型名称");

  const headers: Record<string, string> = {};
  if (engine === "openai") {
    const key = await getTranslationApiKey();
    if (key) headers.Authorization = `Bearer ${key}`;
  }
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userText },
  ];
  const body = engine === "ollama"
    ? { model, messages, stream: false, options: { temperature: 0.3 } }
    : { model, messages, temperature: 0.3, stream: false };

  const response = await postJson(engineUrl(settings), body, headers, 120);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`摘要请求失败（HTTP ${response.status}）`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(response.body);
  } catch {
    throw new Error("AI 引擎返回了无法解析的数据");
  }
  return responseText(payload, engine);
}

/**
 * Summarize an article using the configured AI engine. Short texts use a single
 * call; long texts are chunked into per-section summaries (map) then merged (reduce).
 */
export async function summarizeArticle(
  text: string,
  style: SummaryStyle,
  settings: Settings,
  onProgress?: (completed: number, total: number) => void,
): Promise<string> {
  const cleaned = text.trim();
  if (!cleaned) throw new Error("没有可摘要的正文");

  if (!needsMapReduce(cleaned)) {
    return requestSummary(cleaned, summarySystemPrompt(style), settings);
  }

  const chunks = splitForTranslation(cleaned, MAP_REDUCE_THRESHOLD);
  if (chunks.length <= 1) {
    return requestSummary(cleaned, summarySystemPrompt(style), settings);
  }

  const partials: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const part = await requestSummary(chunks[index], mapSystemPrompt(), settings);
    partials.push(part);
    onProgress?.(index + 1, chunks.length + 1);
  }
  const merged = await requestSummary(
    buildReduceInput(partials),
    reduceSystemPrompt(style),
    settings,
  );
  onProgress?.(chunks.length + 1, chunks.length + 1);
  return merged;
}
