import { isNamingToken, namingTokens, type NamingFields } from "./namingFields";
import { normalizeDate, normalizeInstitution } from "./normalizer";

interface TitleRule {
  match: Record<string, string>;
  aliases?: string[];
  seriesTitle?: string;
  template: string;
  shortTemplate?: string;
}

export const DEFAULT_TITLE_RULES_JSON = JSON.stringify(["晨报", "周报", "月报"].map(seriesTitle => {
  const issue = seriesTitle === "月报" ? "{year}-{month}" : "{monthDay}";
  return {
    match: { titleCore: seriesTitle },
    seriesTitle,
    template: `{institution}${seriesTitle} ${issue}`,
    shortTemplate: `${seriesTitle} ${issue}`,
  };
}), null, 2);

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
    const unknown = Object.keys(rule).find(key =>
      !["match", "template", "shortTemplate", "seriesTitle", "aliases"].includes(key));
    if (unknown !== undefined) return invalid(unknown);
    if (!isObject(rule.match) || !Object.keys(rule.match).length) return invalid("match");
    for (const [key, value] of Object.entries(rule.match)) {
      if ((!isNamingToken(key) && key !== "titleCore" && key !== "titleContains")
          || typeof value !== "string" || !value.trim()) {
        return invalid(`match.${key}`);
      }
    }
    if (rule.aliases !== undefined && (!rule.match.titleCore || !Array.isArray(rule.aliases)
      || rule.aliases.some(value => typeof value !== "string" || !value.trim()))) return invalid("aliases");
    if (rule.seriesTitle !== undefined && (typeof rule.seriesTitle !== "string"
      || !rule.seriesTitle.trim() || /[{}\r\n]/.test(rule.seriesTitle))) return invalid("seriesTitle");
    if (!validateTemplate(rule.template)) return invalid("template");
    if (rule.shortTemplate !== undefined && !validateTemplate(rule.shortTemplate)) {
      return invalid("shortTemplate");
    }
  }
  return { rules: parsed as TitleRule[] };
}

// Strip at most one date. A different issue date or a topic must survive intact.
const ISSUE = String.raw`(?:\d{8}|(?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2}日?|\d{4}[-./年]\d{1,2}月?)`;
const START_DATE = new RegExp(`^[（(【\\[]?(${ISSUE})[）)】\\]]?[\\s:：-]*`, "u");
const END_DATE = new RegExp(`[\\s:：-]*[（(【\\[]?(${ISSUE})[）)】\\]]?$`, "u");

function stripIssue(title: string, date: string, monthly: boolean): string {
  if (!date) return title;
  const match = START_DATE.exec(title) ?? END_DATE.exec(title);
  if (!match) return title;
  const raw = match[1]!;
  const monthDay = /^(\d{1,2})[-./月](\d{1,2})日?$/.exec(raw);
  const issue = normalizeDate(monthDay ? `${date.slice(0, 4)}-${monthDay[1]}-${monthDay[2]}` : raw);
  if (!issue || (issue.length === 7 ? !monthly || issue !== date.slice(0, 7) : issue !== date)) return title;
  return (title.slice(0, match.index) + title.slice(match.index + match[0].length)).trim();
}

function matchesTitleCore(
  { title, institution, date }: NamingFields,
  expected: string,
  institutionAliases?: string,
): boolean {
  const stem = stripIssue(title.trim(), date, expected.endsWith("月报"));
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
  extractedTitle?: string,
): T {
  // A manually protected title is still used in output templates. Identify the
  // series and issue from the original evidence when recognition provides it.
  const evidence = extractedTitle && lockedFields.includes("title")
    ? { ...meta, title: extractedTitle } : meta;
  if (!evidence.title || !rules.length) return meta;
  const tokens = namingTokens(meta);
  for (const rule of rules) {
    const matches = Object.entries(rule.match).every(([key, value]) => {
      if (key === "title") return evidence.title.trim() === value.trim();
      if (key === "titleContains") return evidence.title.includes(value.trim());
      if (key === "titleCore") return [value, ...(rule.aliases ?? [])].some(name =>
        matchesTitleCore(evidence, name.trim(), institutionAliases));
      return tokens.get(key) === value.trim();
    });
    if (!matches) continue;
    const series = rule.seriesTitle && !lockedFields.includes("seriesTitle")
      ? { ...meta, seriesTitle: rule.seriesTitle.trim() } : meta;
    const values = series === meta ? tokens : namingTokens(series);
    const title = lockedFields.includes("title") ? meta.title : render(rule.template, values, "title");
    if (title === undefined) continue;
    if (!rule.shortTemplate || lockedFields.includes("shortTitle")) return { ...series, title };
    const shortTitle = render(rule.shortTemplate, values, "shortTitle");
    if (!shortTitle) continue;
    return { ...series, title, shortTitle: Array.from(shortTitle).slice(0, 30).join("") };
  }
  return meta;
}
