import { isNamingToken, namingTokens, type NamingFields } from "./namingFields";
import { normalizeDate, normalizeInstitution } from "./normalizer";

interface TitleRule {
  match: Record<string, string>;
  template: string;
  shortTemplate?: string;
}

export const DEFAULT_TITLE_RULES_JSON = JSON.stringify([
  {
    match: { titleCore: "晨报" },
    template: "{institution}晨报 {monthDay}",
    shortTemplate: "晨报 {monthDay}",
  },
], null, 2);

const PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/g;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateTemplate(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  const remainder = value.replace(PLACEHOLDER, (token, key: string) => isNamingToken(key) ? "" : token);
  return !/[{}]/.test(remainder);
}

export function parseTitleRules(raw: string): { rules: TitleRule[]; error?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim() || "[]");
  } catch (error) {
    return { rules: [], error: error instanceof Error ? error.message : String(error) };
  }
  if (!Array.isArray(parsed)) return { rules: [], error: "Expected a JSON array." };
  for (const [index, rule] of parsed.entries()) {
    const invalid = (field: string) => ({ rules: [], error: `#${index + 1} · ${field}` });
    if (!isObject(rule)) return invalid("Expected an object.");
    const unknown = Object.keys(rule).find(key => !["match", "template", "shortTemplate"].includes(key));
    if (unknown !== undefined) return invalid(unknown);
    if (!isObject(rule.match) || !Object.keys(rule.match).length) return invalid("match");
    for (const [key, value] of Object.entries(rule.match)) {
      if ((!isNamingToken(key) && key !== "titleCore" && key !== "titleContains")
          || typeof value !== "string" || !value.trim()) {
        return invalid(`match.${key}`);
      }
    }
    if (!validateTemplate(rule.template)) return invalid("template");
    if (rule.shortTemplate !== undefined && !validateTemplate(rule.shortTemplate)) {
      return invalid("shortTemplate");
    }
  }
  return { rules: parsed as TitleRule[] };
}

// Only strip a known institution and a date matching the issue. Keep topic text intact.
function matchesTitleCore(
  { title, institution, date }: NamingFields,
  expected: string,
  institutionAliases?: string,
): boolean {
  const stem = title.trim().replace(
    /[\s（(【[-]*((?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2})日?[\s）)】\]]*$/u,
    (suffix, raw: string) => {
      const parts = raw.replace(/[年月]/g, "-").split(/[-./]/);
      const full = parts.length === 2 ? [date.slice(0, 4), ...parts] : parts;
      return date && normalizeDate(full.join("-")) === date ? "" : suffix;
    },
  ).trim();
  if (stem === expected) return true;
  if (!institution || !stem.endsWith(expected)) return false;
  const prefix = stem.slice(0, -expected.length).replace(/^[【[]|[\s:：】\]-]+$/gu, "").trim();
  return prefix === institution || normalizeInstitution(prefix, institutionAliases) === institution;
}

function render(
  template: string,
  tokens: Map<string, string>,
  field: "title" | "shortTitle",
): string | undefined {
  let complete = true;
  const parts = template.split(`{${field}}`).map(part => part.replace(PLACEHOLDER, (_, key: string) => {
    const value = tokens.get(key);
    if (!value) complete = false;
    return value ?? "";
  }).replace(/\s+/g, " "));
  const current = tokens.get(field);
  if (!complete || (parts.length > 1 && !current)) return;
  // Local reapplication reads the last formatted title. Do not add its affixes again.
  if (current && parts.length === 2) {
    if (current.startsWith(parts[0]!.trimStart())) parts[0] = "";
    if (current.endsWith(parts[1]!.trimEnd())) parts[1] = "";
  }
  return parts.join(current).trim() || undefined;
}

export function applyTitleRules<T extends NamingFields>(
  meta: T,
  rules: readonly TitleRule[],
  institutionAliases?: string,
  lockedFields: readonly string[] = [],
): T {
  if (!meta.title || !rules.length) return meta;
  const tokens = namingTokens(meta);
  for (const rule of rules) {
    const matches = Object.entries(rule.match).every(([key, value]) => {
      if (key === "titleContains") return meta.title.includes(value.trim());
      if (key === "titleCore") return matchesTitleCore(meta, value.trim(), institutionAliases);
      return tokens.get(key) === value.trim();
    });
    if (!matches) continue;
    const title = lockedFields.includes("title") ? meta.title : render(rule.template, tokens, "title");
    if (title === undefined) continue;
    if (!rule.shortTemplate || lockedFields.includes("shortTitle")) return { ...meta, title };
    const shortTitle = render(rule.shortTemplate, tokens, "shortTitle");
    if (!shortTitle) continue;
    return { ...meta, title, shortTitle: Array.from(shortTitle).slice(0, 30).join("") };
  }
  return meta;
}
