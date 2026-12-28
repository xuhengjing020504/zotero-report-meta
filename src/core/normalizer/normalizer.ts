import type {
  CategoryTemplate,
  ReportAuthor,
  ReportMarket,
  ReportMetadata,
} from "../types";
import {
  getCategoryTagPrefix,
  normalizeSubtype,
  RATING_ALIASES,
} from "../schema/taxonomy";
import { INSTITUTION_ALIASES, SECTOR_ALIASES } from "./dictionaries";

// Re-export nothing extraneous; keep types clean for verbatimModuleSyntax
export const MANAGED_TAG_PREFIXES: readonly string[] = [
  "研报/",
  "机构/",
  "行业/",
  "标的/",
  "研报识别/",
] as const;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const STATUS_TAG_LABELS: Record<ReportMetadata["status"], string> = {
  ok: "研报识别/已完成",
  needs_review: "研报识别/待复核",
  failed: "研报识别/失败",
  locked: "研报识别/已锁定",
};

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isValidCalendarDate(year: number, month: number, day?: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day === undefined) return true;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function parseAliasJson(json: string): Record<string, string> {
  if (!json || typeof json !== "string") {
    return {};
  }
  const trimmed = json.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") {
        const key = k.trim().toLowerCase();
        const val = v.trim();
        if (key && val) {
          result[key] = val;
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

function lookupAlias(
  raw: string,
  builtIn: Record<string, string>,
  customAliases: Record<string, string>,
): string | undefined {
  const lower = raw.toLowerCase();
  return customAliases[lower] ?? builtIn[lower];
}

export function normalizeInstitution(raw: string, customJson?: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "";
  }

  const customAliases = customJson ? parseAliasJson(customJson) : {};
  const direct = lookupAlias(cleaned, INSTITUTION_ALIASES, customAliases);
  if (direct) {
    return direct;
  }

  // Try stripping common corporate/research department suffixes
  const stripped = cleaned
    .replace(/(?:股份有限公司|有限责任公司|有限公司)$/u, "")
    .replace(/(?:研究发展中心|发展研究中心|证券研究所|证券研究部|研究所|研究部|研究院)$/u, "")
    .replace(/,?\s*(?:Co\.,?\s*Ltd\.?|Inc\.?|Corp\.?|LLC|LLP|Limited)$/i, "")
    .replace(/\s+(?:Global\s+)?(?:Investment\s+)?Research$/i, "")
    .trim();

  if (stripped && stripped !== cleaned) {
    const strippedMatch = lookupAlias(stripped, INSTITUTION_ALIASES, customAliases);
    if (strippedMatch) {
      return strippedMatch;
    }
    // Also try removing trailing "证券" only if matched in alias table (e.g. "中信证券研究部" -> "中信证券")
    const withSec = lookupAlias(`${stripped}证券`, INSTITUTION_ALIASES, customAliases);
    if (withSec) {
      return withSec;
    }
  }

  return cleaned;
}

export function normalizeSector(raw: string, customJson?: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "";
  }

  const customAliases = customJson ? parseAliasJson(customJson) : {};
  const direct = lookupAlias(cleaned, SECTOR_ALIASES, customAliases);
  if (direct) {
    return direct;
  }

  // Strip trailing "行业" / "板块" / "Sector" / "Industry" and retry
  const stripped = cleaned
    .replace(/(?:行业|板块)$/u, "")
    .replace(/\s+(?:Sector|Industry)$/i, "")
    .trim();
  if (stripped && stripped !== cleaned) {
    const strippedMatch = lookupAlias(stripped, SECTOR_ALIASES, customAliases);
    if (strippedMatch) {
      return strippedMatch;
    }
  }

  return cleaned;
}

export function normalizeDate(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "";
  }

  // 1. ISO / slash / dot YYYY-MM-DD (also handles trailing ISO timestamp)
  const ymdMatch = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (ymdMatch) {
    const y = Number.parseInt(ymdMatch[1] ?? "", 10);
    const m = Number.parseInt(ymdMatch[2] ?? "", 10);
    const d = Number.parseInt(ymdMatch[3] ?? "", 10);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // 2. Chinese full date: 2026年12月15日
  const cnFull = cleaned.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
  if (cnFull) {
    const y = Number.parseInt(cnFull[1] ?? "", 10);
    const m = Number.parseInt(cnFull[2] ?? "", 10);
    const d = Number.parseInt(cnFull[3] ?? "", 10);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // 3. Compact 8-digit YYYYMMDD
  const compactYmd = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactYmd) {
    const y = Number.parseInt(compactYmd[1] ?? "", 10);
    const m = Number.parseInt(compactYmd[2] ?? "", 10);
    const d = Number.parseInt(compactYmd[3] ?? "", 10);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // 4. English DD Mon YYYY (e.g., "15 Dec 2026", "15 December, 2026")
  const dmyEn = cleaned.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/);
  if (dmyEn) {
    const d = Number.parseInt(dmyEn[1] ?? "", 10);
    const m = MONTH_MAP[(dmyEn[2] ?? "").toLowerCase()];
    const y = Number.parseInt(dmyEn[3] ?? "", 10);
    if (m !== undefined && isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // 5. English Mon DD, YYYY (e.g., "Dec 15, 2026", "December 15 2026")
  const mdyEn = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (mdyEn) {
    const m = MONTH_MAP[(mdyEn[1] ?? "").toLowerCase()];
    const d = Number.parseInt(mdyEn[2] ?? "", 10);
    const y = Number.parseInt(mdyEn[3] ?? "", 10);
    if (m !== undefined && isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // 6. Partial YYYY-MM / YYYY/MM / YYYY年MM月 / YYYYMM / Mon YYYY
  const ymSep = cleaned.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (ymSep) {
    const y = Number.parseInt(ymSep[1] ?? "", 10);
    const m = Number.parseInt(ymSep[2] ?? "", 10);
    if (isValidCalendarDate(y, m)) {
      return `${y}-${pad2(m)}`;
    }
  }

  const ymCn = cleaned.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月?$/);
  if (ymCn) {
    const y = Number.parseInt(ymCn[1] ?? "", 10);
    const m = Number.parseInt(ymCn[2] ?? "", 10);
    if (isValidCalendarDate(y, m)) {
      return `${y}-${pad2(m)}`;
    }
  }

  const ymCompact = cleaned.match(/^(\d{4})(\d{2})$/);
  if (ymCompact) {
    const y = Number.parseInt(ymCompact[1] ?? "", 10);
    const m = Number.parseInt(ymCompact[2] ?? "", 10);
    if (isValidCalendarDate(y, m)) {
      return `${y}-${pad2(m)}`;
    }
  }

  const ymEn = cleaned.match(/^([A-Za-z]+),?\s+(\d{4})$/);
  if (ymEn) {
    const m = MONTH_MAP[(ymEn[1] ?? "").toLowerCase()];
    const y = Number.parseInt(ymEn[2] ?? "", 10);
    if (m !== undefined && isValidCalendarDate(y, m)) {
      return `${y}-${pad2(m)}`;
    }
  }

  // 7. Year only
  const yearOnly = cleaned.match(/^(\d{4})\s*年?$/);
  if (yearOnly) {
    const y = Number.parseInt(yearOnly[1] ?? "", 10);
    if (y >= 1900 && y <= 2100) {
      return String(y);
    }
  }

  return "";
}

function inferMarketFromCnDigits(code: string): string {
  if (code.startsWith("6") || code.startsWith("9")) {
    return `${code}.SH`;
  }
  if (
    code.startsWith("0") ||
    code.startsWith("2") ||
    code.startsWith("3")
  ) {
    return `${code}.SZ`;
  }
  if (code.startsWith("8") || code.startsWith("4") || code.startsWith("92")) {
    return `${code}.BJ`;
  }
  return code;
}

export function normalizeTicker(raw: string): {
  ticker: string;
  market?: ReportMarket;
} {
  const cleaned = raw.replace(/\s+/g, " ").trim().toUpperCase();
  if (!cleaned) {
    return { ticker: "" };
  }

  // Exchange prefix patterns: "NASDAQ: NVDA", "NYSE: BABA", "HKEX: 00700", "SSE: 600519", "SZSE: 300750"
  const prefixExchange = cleaned.match(
    /^(NASDAQ|NYSE|AMEX|US|HKEX|HK|SSE|SH|SZSE|SZ|BSE|BJ)\s*[:：]\s*([A-Z0-9.-]+)$/,
  );
  if (prefixExchange) {
    const ex = prefixExchange[1] ?? "";
    const sym = prefixExchange[2] ?? "";
    if (ex === "NASDAQ" || ex === "NYSE" || ex === "AMEX" || ex === "US") {
      return { ticker: sym.includes(".") ? sym : `${sym}.US`, market: "US" };
    }
    if (ex === "HKEX" || ex === "HK") {
      const padded = /^\d{1,3}$/.test(sym) ? sym.padStart(4, "0") : sym;
      return { ticker: padded.includes(".") ? padded : `${padded}.HK`, market: "HK" };
    }
    if (ex === "SSE" || ex === "SH") {
      return { ticker: `${sym}.SH`, market: "CN-A" };
    }
    if (ex === "SZSE" || ex === "SZ") {
      return { ticker: `${sym}.SZ`, market: "CN-A" };
    }
    if (ex === "BSE" || ex === "BJ") {
      return { ticker: `${sym}.BJ`, market: "CN-A" };
    }
  }

  // Prefix code without colon: SH600519 / SZ300750 / BJ830799 / HK00700
  const prefixCompact = cleaned.match(/^(SH|SZ|BJ|HK)(\d{4,6})$/);
  if (prefixCompact) {
    const ex = prefixCompact[1] ?? "";
    const code = prefixCompact[2] ?? "";
    if (ex === "HK") {
      return { ticker: `${code}.HK`, market: "HK" };
    }
    return { ticker: `${code}.${ex}`, market: "CN-A" };
  }

  // Space-separated suffix: "NVDA US", "00700 HK"
  const spaceSuffix = cleaned.match(/^([A-Z0-9]{1,6})\s+(US|HK|SH|SZ|BJ|JP|T)$/);
  if (spaceSuffix) {
    const sym = spaceSuffix[1] ?? "";
    const ex = spaceSuffix[2] ?? "";
    if (ex === "US") return { ticker: `${sym}.US`, market: "US" };
    if (ex === "HK") {
      const padded = /^\d{1,3}$/.test(sym) ? sym.padStart(4, "0") : sym;
      return { ticker: `${padded}.HK`, market: "HK" };
    }
    if (ex === "JP" || ex === "T") return { ticker: `${sym}.T`, market: "JP" };
    return { ticker: `${sym}.${ex}`, market: "CN-A" };
  }

  // Dot suffix: 300750.SZ, 600519.SS, 00700.HK, NVDA.US, AAPL.O, AAPL.OQ, TSM.N, 7203.T, ASML.AS
  const dotSuffix = cleaned.match(/^([A-Z0-9-]+)\.([A-Z]{1,6})$/);
  if (dotSuffix) {
    const sym = dotSuffix[1] ?? "";
    const suffix = dotSuffix[2] ?? "";
    if (suffix === "SH" || suffix === "SS") {
      return { ticker: `${sym}.SH`, market: "CN-A" };
    }
    if (suffix === "SZ" || suffix === "BJ") {
      return { ticker: `${sym}.${suffix}`, market: "CN-A" };
    }
    if (suffix === "HK") {
      const padded = /^\d{1,3}$/.test(sym) ? sym.padStart(4, "0") : sym;
      return { ticker: `${padded}.HK`, market: "HK" };
    }
    if (
      suffix === "US" ||
      suffix === "O" ||
      suffix === "OQ" ||
      suffix === "N" ||
      suffix === "NYSE" ||
      suffix === "NASDAQ"
    ) {
      return { ticker: `${sym}.US`, market: "US" };
    }
    if (suffix === "T" || suffix === "JP") {
      return { ticker: `${sym}.T`, market: "JP" };
    }
    if (
      suffix === "L" ||
      suffix === "DE" ||
      suffix === "PA" ||
      suffix === "AS" ||
      suffix === "SW" ||
      suffix === "MI" ||
      suffix === "MC" ||
      suffix === "EU"
    ) {
      return { ticker: `${sym}.${suffix}`, market: "EU" };
    }
    return { ticker: `${sym}.${suffix}` };
  }

  // Bare 6-digit A-share code
  if (/^\d{6}$/.test(cleaned)) {
    const inferred = inferMarketFromCnDigits(cleaned);
    if (inferred !== cleaned) {
      return { ticker: inferred, market: "CN-A" };
    }
    return { ticker: cleaned, market: "CN-A" };
  }

  // Bare 5-digit HK stock code (e.g. "00700")
  if (/^0\d{4}$/.test(cleaned)) {
    return { ticker: `${cleaned}.HK`, market: "HK" };
  }

  // Bare US ticker (1-5 uppercase letters)
  if (/^[A-Z]{1,5}$/.test(cleaned)) {
    return { ticker: `${cleaned}.US`, market: "US" };
  }

  return { ticker: cleaned };
}

export function normalizeRating(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "";
  }

  const lower = cleaned.toLowerCase();
  if (RATING_ALIASES[lower]) {
    return RATING_ALIASES[lower];
  }

  // Strip parenthetical modifiers like "买入（维持）", "Buy (Reiterate)", "增持(首次)"
  const withoutParens = cleaned
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/^(?:首次覆盖|维持|重申|上调至|下调至|调高至|调低至)\s*[:：]?\s*/u, "")
    .replace(/\s*(?:首次|维持|重申|不变)$/u, "")
    .trim();

  if (withoutParens) {
    const strippedLower = withoutParens.toLowerCase();
    if (RATING_ALIASES[strippedLower]) {
      return RATING_ALIASES[strippedLower];
    }
    return withoutParens;
  }

  return cleaned;
}

export function normalizeAuthors(authors: ReportAuthor[]): ReportAuthor[] {
  const seen = new Set<string>();
  const normalized: ReportAuthor[] = [];

  for (const author of authors) {
    const rawName = (author.name ?? "").replace(/\s+/g, " ").trim();
    const cleanedName = rawName
      .replace(/^(?:分析师|研究员|作者)\s*[:：]?\s*/u, "")
      .replace(/\s*[（(]?(?:执业证书编号|证书编号)?\s*S\d{13}[）)]?/gi, "")
      .trim();

    if (!cleanedName) {
      continue;
    }

    const dedupKey = cleanedName.toLowerCase();
    if (seen.has(dedupKey)) {
      continue;
    }
    seen.add(dedupKey);

    const hasCjk = CJK_CHAR_RE.test(cleanedName);
    const certNo = author.certNo?.trim().toUpperCase();

    if (hasCjk) {
      const entry: ReportAuthor = {
        name: cleanedName,
        isChinese: true,
      };
      if (certNo) {
        entry.certNo = certNo;
      }
      normalized.push(entry);
      continue;
    }

    let firstName = author.firstName?.trim();
    let lastName = author.lastName?.trim();

    if (!firstName && !lastName) {
      if (cleanedName.includes(",")) {
        const parts = cleanedName.split(",").map((p) => p.trim()).filter(Boolean);
        lastName = parts[0] ?? cleanedName;
        firstName = parts.slice(1).join(" ");
      } else {
        const parts = cleanedName.split(/\s+/).filter(Boolean);
        if (parts.length > 1) {
          lastName = parts[parts.length - 1] ?? cleanedName;
          firstName = parts.slice(0, -1).join(" ");
        } else {
          lastName = cleanedName;
          firstName = "";
        }
      }
    }

    const entry: ReportAuthor = {
      name: cleanedName,
      isChinese: false,
      firstName: firstName ?? "",
      lastName: lastName ?? cleanedName,
    };
    if (certNo) {
      entry.certNo = certNo;
    }
    normalized.push(entry);
  }

  return normalized;
}

export function normalizeMetadata(
  meta: ReportMetadata,
  options?: {
    customInstitutionAliasesJson?: string;
    customSectorAliasesJson?: string;
    templates?: readonly CategoryTemplate[];
  },
): ReportMetadata {
  const normalizedInstitution = meta.institution
    ? normalizeInstitution(meta.institution, options?.customInstitutionAliasesJson)
    : "";
  const normalizedSector = meta.sector
    ? normalizeSector(meta.sector, options?.customSectorAliasesJson)
    : undefined;
  const normalizedDate = meta.date ? normalizeDate(meta.date) || meta.date.trim() : "";
  const tickerResult = meta.ticker
    ? normalizeTicker(meta.ticker)
    : { ticker: "" };
  const normalizedRating = meta.rating ? normalizeRating(meta.rating) : undefined;
  const normalizedAuthors = normalizeAuthors(meta.authors ?? []);
  const normalizedSubtype = normalizeSubtype(meta.category, meta.subtype, options?.templates);

  const certSet = new Set<string>();
  for (const cert of meta.analystsCerts ?? []) {
    const c = cert.trim().toUpperCase();
    if (c) certSet.add(c);
  }
  for (const author of normalizedAuthors) {
    if (author.certNo) certSet.add(author.certNo);
  }

  const next: ReportMetadata = {
    ...meta,
    subtype: normalizedSubtype,
    title: meta.title.replace(/\s+/g, " ").trim(),
    shortTitle: meta.shortTitle.replace(/\s+/g, " ").trim(),
    authors: normalizedAuthors,
    institution: normalizedInstitution,
    date: normalizedDate,
    abstractNote: meta.abstractNote.trim(),
  };

  if (normalizedSector) {
    next.sector = normalizedSector;
  } else {
    delete next.sector;
  }

  if (tickerResult.ticker) {
    next.ticker = tickerResult.ticker;
  } else {
    delete next.ticker;
  }

  const resolvedMarket = meta.market ?? tickerResult.market;
  if (resolvedMarket) {
    next.market = resolvedMarket;
  }

  if (normalizedRating) {
    next.rating = normalizedRating;
  } else {
    delete next.rating;
  }

  if (certSet.size > 0) {
    next.analystsCerts = Array.from(certSet);
  }

  return next;
}

function sanitizeTagSegment(segment: string): string {
  return segment.replace(/[/\r\n\t]+/g, "-").replace(/\s+/g, " ").trim();
}

export function buildReportTags(
  meta: Pick<ReportMetadata, "category" | "subtype" | "market" | "rating" | "institution" |
    "sector" | "entity" | "ticker" | "status">,
  templates?: readonly CategoryTemplate[],
): {
  managedTags: string[];
  statusTags: string[];
} {
  const managedSet = new Set<string>();
  const categoryPrefix = getCategoryTagPrefix(meta.category, templates);
  managedSet.add(categoryPrefix);

  if (meta.subtype) {
    managedSet.add(`${categoryPrefix}/${sanitizeTagSegment(meta.subtype)}`);
  }
  if (meta.market) {
    managedSet.add(`研报/市场/${sanitizeTagSegment(meta.market)}`);
  }
  if (meta.rating) {
    managedSet.add(`研报/评级/${sanitizeTagSegment(meta.rating)}`);
  }
  if (meta.institution) {
    managedSet.add(`机构/${sanitizeTagSegment(meta.institution)}`);
  }
  if (meta.sector) {
    managedSet.add(`行业/${sanitizeTagSegment(meta.sector)}`);
  }
  if (meta.entity || meta.ticker) {
    const label = meta.entity
      ? sanitizeTagSegment(meta.entity)
      : sanitizeTagSegment(meta.ticker ?? "");
    if (label) {
      managedSet.add(`标的/${label}`);
    }
  }

  const statusTag = STATUS_TAG_LABELS[meta.status] ?? "研报识别/待复核";

  return {
    managedTags: Array.from(managedSet),
    statusTags: [statusTag],
  };
}
