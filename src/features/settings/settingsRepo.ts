import { getDb } from "../../lib/db";
import { DEFAULT_SETTINGS, isShareCardStyle, type ReadingTone, type Settings } from "../../types";
import { normalizeTargetLanguage } from "../translation/languageDetect";
import { detectDefaultUILanguage } from "../../i18n";

interface SettingRow {
  key: string;
  value: string;
}

export async function loadSettings(): Promise<Settings> {
  const db = await getDb();
  const rows = await db.select<SettingRow[]>("SELECT key, value FROM settings");
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const num = (key: string, fallback: number) => {
    const raw = map.get(key);
    if (raw === undefined) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const translationEngine = (map.get("translationEngine") ??
    DEFAULT_SETTINGS.translationEngine) as Settings["translationEngine"];
  const readingTone = (map.get("readingTone") ?? DEFAULT_SETTINGS.readingTone) as ReadingTone;
  const uiLanguage = map.get("uiLanguage");

  return {
    theme: (map.get("theme") ?? DEFAULT_SETTINGS.theme) as Settings["theme"],
    uiLanguage: uiLanguage === "zh" || uiLanguage === "en" ? uiLanguage : detectDefaultUILanguage(),
    autoRefreshMinutes: num("autoRefreshMinutes", DEFAULT_SETTINGS.autoRefreshMinutes),
    translationEnabled: map.get("translationEnabled") !== "false",
    translationEngine: ["dictionary", "openai", "ollama"].includes(translationEngine)
      ? translationEngine
      : DEFAULT_SETTINGS.translationEngine,
    translationTargetLanguage: normalizeTargetLanguage(map.get("translationTargetLanguage")),
    translationBaseUrl: map.get("translationBaseUrl") ?? DEFAULT_SETTINGS.translationBaseUrl,
    translationModel: map.get("translationModel") ?? DEFAULT_SETTINGS.translationModel,
    shareCardStyle: isShareCardStyle(map.get("shareCardStyle"))
      ? (map.get("shareCardStyle") as Settings["shareCardStyle"])
      : DEFAULT_SETTINGS.shareCardStyle,
    retentionDays: num("retentionDays", DEFAULT_SETTINGS.retentionDays),
    readingFontSize: num("readingFontSize", DEFAULT_SETTINGS.readingFontSize),
    readingLineHeight: num("readingLineHeight", DEFAULT_SETTINGS.readingLineHeight),
    readingWidth: num("readingWidth", DEFAULT_SETTINGS.readingWidth),
    readingTone: ["default", "sepia", "warm", "night"].includes(readingTone)
      ? readingTone
      : DEFAULT_SETTINGS.readingTone,
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  const db = await getDb();
  const pairs = Object.entries(settings).map(([key, value]) => [key, String(value)]);
  for (const [key, value] of pairs) {
    await db.execute(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value],
    );
  }
}

/** Read a raw settings key (used for internal migration markers). */
export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select<{ value: string }[]>(
    "SELECT value FROM settings WHERE key = ?",
    [key],
  );
  return rows[0]?.value ?? null;
}

/** Write a raw settings key (used for internal migration markers). */
export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}
