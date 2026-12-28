import type { ReportMetadata } from "../types";

const FIELD_KEYS = [
  "title", "shortTitle", "institution", "date", "seriesTitle", "reportNumber",
  "category", "subtype", "entity", "ticker", "market", "sector", "rating", "period",
] as const;

export type NamingFields = Pick<ReportMetadata, typeof FIELD_KEYS[number] | "customFields">;

const TOKEN_KEYS = new Set<string>([...FIELD_KEYS, "subject", "year", "month", "day", "monthDay"]);

export function isNamingToken(key: string): boolean {
  return TOKEN_KEYS.has(key) || /^field_[a-zA-Z0-9_]+$/.test(key);
}

export function namingTokens(meta: NamingFields): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const key of FIELD_KEYS) tokens.set(key, meta[key]?.trim() ?? "");
  for (const [key, value] of Object.entries(meta.customFields ?? {})) {
    tokens.set(`field_${key}`, value.trim());
  }
  const [, year, month, day] = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(meta.date) ?? [];
  tokens.set("year", year ?? "");
  tokens.set("month", month ?? "");
  tokens.set("day", day ?? "");
  tokens.set("monthDay", month && day ? `${month}-${day}` : "");
  tokens.set("subject", meta.entity || meta.sector || meta.shortTitle || meta.title);
  return tokens;
}
