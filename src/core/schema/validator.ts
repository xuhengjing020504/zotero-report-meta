import type {
  CategoryTemplate,
  L1Hints,
  RecognitionMethod,
  RecognitionStatus,
  ReportAuthor,
  ReportCategory,
  ReportLanguage,
  ReportMarket,
  ReportMetadata,
  SchemaSuggestion,
  SchemaSuggestionKind,
} from "../types";
import { REPORT_SCHEMA_VERSION } from "../types";
import {
  normalizeAuthors,
  normalizeDate,
  normalizeInstitution,
  normalizeRating,
  normalizeSector,
  normalizeTicker,
} from "../normalizer/normalizer";
import {
  BUILT_IN_CATEGORY_TEMPLATES,
  findCategoryTemplate,
  sanitizeSlug,
} from "./categoryTemplates";
import {
  normalizeSubtype,
  REPORT_CATEGORIES,
  REPORT_MARKETS,
} from "./taxonomy";

const VALID_LANGUAGES: readonly ReportLanguage[] = [
  "zh-CN",
  "zh-TW",
  "en",
  "mixed",
];

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/;
const TRADITIONAL_HINT_RE = /[體國經濟業發產電網資訊會計證券銀開關華東萬億]/;

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asCleanString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/\s+/g, " ").trim();
}

function cleanReportTitle(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\.pdf$/i, "")
    .trim();
}

function buildShortTitleFallback(title: string, maxChars = 30): string {
  if (!title) {
    return "";
  }
  let candidate = title
    .replace(/^(?:\[[^\]]*\]|【[^】]*】)+\s*/g, "")
    .trim();

  // Strip trailing subtitle after em-dash / colon when prefix is meaningful
  const subtitleSplit = candidate.split(/\s*(?:——|—|：|:)\s*/);
  if (subtitleSplit.length > 1 && (subtitleSplit[0]?.length ?? 0) >= 4) {
    candidate = subtitleSplit[0] ?? candidate;
  }

  const chars = Array.from(candidate);
  if (chars.length <= maxChars) {
    return candidate;
  }
  return chars.slice(0, maxChars).join("").trim();
}

function coerceCategory(
  rawCategory: unknown,
  l1Hints: L1Hints,
  institution: string,
  market: ReportMarket | undefined,
  sampleText: string,
  templates: readonly CategoryTemplate[] = BUILT_IN_CATEGORY_TEMPLATES,
  targetCategory?: ReportCategory,
): ReportCategory {
  if (targetCategory && findCategoryTemplate(targetCategory, templates)) {
    return targetCategory;
  }

  if (typeof rawCategory === "string") {
    const trimmed = rawCategory.trim();
    const matched = findCategoryTemplate(trimmed, templates) ?? findCategoryTemplate(sanitizeSlug(trimmed), templates);
    if (matched) {
      return matched.id;
    }
    if ((REPORT_CATEGORIES as readonly string[]).includes(trimmed)) {
      return trimmed as ReportCategory;
    }
  }

  if (l1Hints.filenameHints.category) {
    return l1Hints.filenameHints.category;
  }

  const lowerInst = institution.toLowerCase();
  if (
    /goldman|morgan stanley|j\.?p\.?\s*morgan|citigroup|ubs|barclays|hsbc|nomura|jefferies|bernstein|macquarie|deutsche bank|bank of america|bofa/i.test(
      lowerInst,
    )
  ) {
    return "sellside_global";
  }
  if (
    /mckinsey|bcg|bain|gartner|idc|forrester|frost|deloitte|pwc|ey|kpmg|艾瑞|头豹|灼识|易观|罗兰贝格/i.test(
      lowerInst,
    )
  ) {
    return "consulting";
  }
  if (
    /imf|world bank|bis|oecd|federal reserve|ecb|人民银行|发改委|工信部|财政部|统计局|社科院|发展研究中心|brookings/i.test(
      lowerInst,
    )
  ) {
    return "policy_thinktank";
  }
  if (/年度报告|半年度报告|季度报告|招股说明书|annual report|form 10-k|10-q/i.test(sampleText)) {
    return "corporate_filing";
  }
  if (market === "US" || market === "EU" || market === "JP") {
    return CJK_RE.test(sampleText) ? "sellside_cn" : "sellside_global";
  }
  return CJK_RE.test(sampleText) ? "sellside_cn" : "sellside_global";
}

function coerceLanguage(rawLanguage: unknown, sampleText: string): ReportLanguage {
  if (typeof rawLanguage === "string") {
    const trimmed = rawLanguage.trim();
    if ((VALID_LANGUAGES as readonly string[]).includes(trimmed)) {
      return trimmed as ReportLanguage;
    }
    const lower = trimmed.toLowerCase();
    if (lower === "zh" || lower === "zh_cn" || lower === "zh-hans" || lower === "chinese") {
      return "zh-CN";
    }
    if (lower === "zh_tw" || lower === "zh-hant" || lower === "zh-hk") {
      return "zh-TW";
    }
    if (lower === "english" || lower.startsWith("en-")) {
      return "en";
    }
  }

  const hasCjk = CJK_RE.test(sampleText);
  const hasLatin = LATIN_WORD_RE.test(sampleText);
  if (hasCjk && !hasLatin) {
    return TRADITIONAL_HINT_RE.test(sampleText) ? "zh-TW" : "zh-CN";
  }
  if (hasCjk && hasLatin) {
    const cjkCount = (sampleText.match(/[\u4e00-\u9fff]/g) ?? []).length;
    const latinCount = (sampleText.match(/[A-Za-z]/g) ?? []).length;
    if (cjkCount > 0 && latinCount > cjkCount * 2) {
      return "mixed";
    }
    return TRADITIONAL_HINT_RE.test(sampleText) ? "zh-TW" : "zh-CN";
  }
  return "en";
}

function coerceAuthors(rawAuthors: unknown): ReportAuthor[] {
  const collected: ReportAuthor[] = [];

  if (typeof rawAuthors === "string") {
    const parts = rawAuthors
      .split(/[,，;；、]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      collected.push({ name: part });
    }
    return normalizeAuthors(collected);
  }

  if (!Array.isArray(rawAuthors)) {
    return [];
  }

  for (const item of rawAuthors) {
    if (typeof item === "string") {
      const name = asCleanString(item);
      if (name) {
        collected.push({ name });
      }
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const rawName = asCleanString(rec.name);
      const firstName = asCleanString(rec.firstName);
      const lastName = asCleanString(rec.lastName);
      const certNo = asCleanString(rec.certNo).toUpperCase();
      const name =
        rawName ||
        [firstName, lastName].filter(Boolean).join(" ").trim();
      if (name) {
        const entry: ReportAuthor = { name };
        if (typeof rec.isChinese === "boolean") {
          entry.isChinese = rec.isChinese;
        }
        if (firstName) entry.firstName = firstName;
        if (lastName) entry.lastName = lastName;
        if (/^S\d{13}$/.test(certNo)) entry.certNo = certNo;
        collected.push(entry);
      }
    }
  }

  return normalizeAuthors(collected);
}

function coerceCerts(
  rawCerts: unknown,
  authors: ReportAuthor[],
  fallbackCerts: string[],
): string[] | undefined {
  const set = new Set<string>();
  const addCert = (val: string) => {
    const matches = val.toUpperCase().match(/S\d{13}/g);
    if (matches) {
      for (const m of matches) set.add(m);
    }
  };

  if (Array.isArray(rawCerts)) {
    for (const item of rawCerts) {
      if (typeof item === "string") addCert(item);
    }
  } else if (typeof rawCerts === "string") {
    addCert(rawCerts);
  }

  for (const author of authors) {
    if (author.certNo) addCert(author.certNo);
  }

  if (set.size === 0) {
    for (const c of fallbackCerts) {
      addCert(c);
    }
  }

  return set.size > 0 ? Array.from(set) : undefined;
}

function coercePages(rawPages: unknown, fallbackPages?: number): number | undefined {
  if (typeof rawPages === "number" && Number.isFinite(rawPages) && rawPages > 0) {
    return Math.trunc(rawPages);
  }
  if (typeof rawPages === "string") {
    const parsed = Number.parseInt(rawPages.trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  if (typeof fallbackPages === "number" && Number.isFinite(fallbackPages) && fallbackPages > 0) {
    return Math.trunc(fallbackPages);
  }
  return undefined;
}

function coerceConfidence(rawConfidence: unknown, hasAnyRawData: boolean): number {
  let num: number | undefined;
  if (typeof rawConfidence === "number" && Number.isFinite(rawConfidence)) {
    num = rawConfidence;
  } else if (typeof rawConfidence === "string") {
    const parsed = Number.parseFloat(rawConfidence.trim());
    if (Number.isFinite(parsed)) {
      num = parsed;
    }
  }
  if (num === undefined) {
    return hasAnyRawData ? 0.5 : 0.25;
  }
  return Math.max(0, Math.min(1, Number(num.toFixed(4))));
}

function coerceMarket(rawMarket: unknown): ReportMarket | undefined {
  if (typeof rawMarket !== "string") {
    return undefined;
  }
  const upper = rawMarket.trim().toUpperCase();
  if ((REPORT_MARKETS as readonly string[]).includes(upper)) {
    return upper as ReportMarket;
  }
  if (upper === "CN" || upper === "A" || upper === "A-SHARE" || upper === "CHINA") {
    return "CN-A";
  }
  if (upper === "HONG KONG" || upper === "HKEX") {
    return "HK";
  }
  if (upper === "USA" || upper === "NASDAQ" || upper === "NYSE") {
    return "US";
  }
  return undefined;
}

const VALID_SUGGESTION_KINDS = new Set<SchemaSuggestionKind>([
  "new_category",
  "new_field",
  "new_subtype",
  "new_alias",
]);

function coerceSchemaSuggestions(rawSuggestions: unknown): SchemaSuggestion[] | undefined {
  if (!Array.isArray(rawSuggestions)) {
    return undefined;
  }
  const out: SchemaSuggestion[] = [];
  for (const item of rawSuggestions) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawKind = asCleanString(rec.kind) as SchemaSuggestionKind;
    if (!VALID_SUGGESTION_KINDS.has(rawKind)) continue;
    const key = asCleanString(rec.key);
    const rationale = asCleanString(rec.rationale);
    if (!key || !rationale) continue;
    const categoryId = asCleanString(rec.categoryId) || undefined;
    const label = asCleanString(rec.label) || undefined;
    const sampleValue = asCleanString(rec.sampleValue) || undefined;
    out.push({
      kind: rawKind,
      ...(categoryId ? { categoryId } : {}),
      key,
      ...(label ? { label } : {}),
      ...(sampleValue ? { sampleValue } : {}),
      rationale,
    });
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out : undefined;
}

function coerceCustomFields(
  rec: Record<string, unknown>,
  template: CategoryTemplate | undefined,
): Record<string, string> | undefined {
  const rawCustomObj = asRecord(rec.customFields);
  const result: Record<string, string> = {};

  if (template) {
    for (const field of template.fields) {
      if (!field.isCustom) continue;
      const fromNested = asCleanString(rawCustomObj[field.key]);
      const fromRoot = asCleanString(rec[field.key]);
      const value = fromNested || fromRoot;
      if (value) {
        result[field.key] = value;
      }
    }
  }

  for (const [rawKey, rawVal] of Object.entries(rawCustomObj)) {
    const slug = sanitizeSlug(rawKey);
    const val = asCleanString(rawVal);
    if (slug && val && !result[slug]) {
      result[slug] = val;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

export function validateRawExtraction(
  raw: unknown,
  l1Hints: L1Hints,
  options?: {
    confidenceThreshold?: number;
    method?: RecognitionMethod;
    autoNormalize?: boolean;
    customInstitutionAliasesJson?: string;
    customSectorAliasesJson?: string;
    templates?: readonly CategoryTemplate[];
    targetCategory?: ReportCategory;
  },
): ReportMetadata {
  const rec = asRecord(raw);
  const autoNormalize = options?.autoNormalize ?? true;
  const threshold = options?.confidenceThreshold ?? 0.7;
  const method: RecognitionMethod = options?.method ?? "text-llm";
  const templates = options?.templates && options.templates.length > 0
    ? options.templates
    : BUILT_IN_CATEGORY_TEMPLATES;
  const hasAnyRawData = Object.keys(rec).length > 0;

  const rawTitle =
    asCleanString(rec.title) ||
    asCleanString(l1Hints.filenameHints.title);
  const title = cleanReportTitle(rawTitle);

  const rawShortTitle =
    asCleanString(rec.shortTitle) ||
    asCleanString(l1Hints.filenameHints.shortTitle);
  const shortTitle = rawShortTitle
    ? Array.from(cleanReportTitle(rawShortTitle)).slice(0, 30).join("").trim()
    : buildShortTitleFallback(title, 30);

  const rawInstitution =
    asCleanString(rec.institution) ||
    asCleanString(l1Hints.filenameHints.institution) ||
    (l1Hints.detectedInstitutions[0] ?? "");
  const institution = autoNormalize
    ? normalizeInstitution(rawInstitution, options?.customInstitutionAliasesJson)
    : rawInstitution;

  const rawDate =
    asCleanString(rec.date) ||
    asCleanString(l1Hints.filenameHints.date) ||
    (l1Hints.detectedDates[0] ?? "");
  const date = normalizeDate(rawDate);

  const rawTicker =
    asCleanString(rec.ticker) ||
    asCleanString(l1Hints.filenameHints.ticker) ||
    (l1Hints.detectedTickers[0] ?? "");
  const tickerNorm = rawTicker ? normalizeTicker(rawTicker) : { ticker: "" };

  const rawMarket =
    coerceMarket(rec.market) ??
    tickerNorm.market ??
    l1Hints.filenameHints.market;

  const rawSector =
    asCleanString(rec.sector) ||
    asCleanString(l1Hints.filenameHints.sector);
  const sector = rawSector
    ? autoNormalize
      ? normalizeSector(rawSector, options?.customSectorAliasesJson)
      : rawSector
    : undefined;

  const rawRating =
    asCleanString(rec.rating) ||
    asCleanString(l1Hints.filenameHints.rating) ||
    (l1Hints.detectedRatings[0] ?? "");
  const rating = rawRating
    ? autoNormalize
      ? normalizeRating(rawRating)
      : rawRating
    : undefined;

  const sampleText = `${title} ${asCleanString(rec.abstractNote)} ${l1Hints.textSnippet.slice(0, 600)}`;
  const category = coerceCategory(
    rec.category,
    l1Hints,
    institution,
    rawMarket,
    sampleText,
    templates,
    options?.targetCategory,
  );
  const resolvedTemplate = findCategoryTemplate(category, templates);
  const subtype = normalizeSubtype(category, asCleanString(rec.subtype), templates);
  const customFields = coerceCustomFields(rec, resolvedTemplate);
  const schemaSuggestions = coerceSchemaSuggestions(rec.schemaSuggestions);
  const authors = coerceAuthors(rec.authors);
  const analystsCerts = coerceCerts(
    rec.analystsCerts,
    authors,
    l1Hints.detectedCertNos,
  );
  const language = coerceLanguage(rec.language, sampleText);
  const abstractNote = asCleanString(rec.abstractNote);
  const entity =
    asCleanString(rec.entity) ||
    asCleanString(l1Hints.filenameHints.entity) ||
    undefined;
  const seriesTitle = asCleanString(rec.seriesTitle) || undefined;
  const reportNumber = asCleanString(rec.reportNumber) || undefined;
  const place = asCleanString(rec.place) || undefined;
  const pages = coercePages(rec.pages, l1Hints.pageCount);
  const targetPrice = asCleanString(rec.targetPrice) || undefined;
  const period =
    asCleanString(rec.period) ||
    asCleanString(l1Hints.filenameHints.period) ||
    undefined;
  const confidence = coerceConfidence(rec.confidence, hasAnyRawData);

  const diagnostics: string[] = [];
  if (confidence < threshold) {
    diagnostics.push(`confidence ${confidence.toFixed(2)} < threshold ${threshold.toFixed(2)}`);
  }
  if (!title) {
    diagnostics.push("missing title");
  }
  const requiresInstitutionAndDate =
    resolvedTemplate?.requiresInstitutionAndDate ??
    (category === "sellside_cn" ||
      category === "sellside_global" ||
      category === "corporate_filing");
  if (requiresInstitutionAndDate && !institution) {
    diagnostics.push("missing institution");
  }
  if (requiresInstitutionAndDate && !date) {
    diagnostics.push("missing date");
  }
  if (resolvedTemplate) {
    for (const field of resolvedTemplate.fields) {
      if (!field.required) continue;
      if (field.isCustom) {
        if (!customFields?.[field.key]) {
          diagnostics.push(`missing required custom field: ${field.key}`);
        }
      } else {
        const builtInVal =
          field.key === "entity" ? entity
          : field.key === "ticker" ? tickerNorm.ticker
          : field.key === "market" ? rawMarket
          : field.key === "sector" ? sector
          : field.key === "rating" ? rating
          : field.key === "targetPrice" ? targetPrice
          : field.key === "period" ? period
          : field.key === "analystsCerts" ? (analystsCerts?.length ? "ok" : "")
          : "";
        if (!builtInVal) {
          diagnostics.push(`missing required field: ${field.key}`);
        }
      }
    }
  }

  const status: RecognitionStatus =
    diagnostics.length > 0 ? "needs_review" : "ok";

  const metadata: ReportMetadata = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    category,
    subtype,
    title,
    shortTitle,
    authors,
    institution,
    date,
    language,
    abstractNote,
    confidence,
    method,
    status,
  };

  if (seriesTitle) metadata.seriesTitle = seriesTitle;
  if (reportNumber) metadata.reportNumber = reportNumber;
  if (place) metadata.place = place;
  if (pages !== undefined) metadata.pages = pages;
  if (entity) metadata.entity = entity;
  if (tickerNorm.ticker) metadata.ticker = tickerNorm.ticker;
  if (rawMarket) metadata.market = rawMarket;
  if (sector) metadata.sector = sector;
  if (rating) metadata.rating = rating;
  if (targetPrice) metadata.targetPrice = targetPrice;
  if (period) metadata.period = period;
  if (analystsCerts) metadata.analystsCerts = analystsCerts;
  if (customFields) metadata.customFields = customFields;
  if (schemaSuggestions) metadata.schemaSuggestions = schemaSuggestions;
  if (diagnostics.length > 0) metadata.diagnostics = diagnostics;

  return metadata;
}

export function shouldTriggerVlmFallback(
  meta: ReportMetadata,
  l1Hints: L1Hints,
  threshold: number,
  templates?: readonly CategoryTemplate[],
): { trigger: boolean; reason?: string } {
  if (l1Hints.textQuality.isSparseOrScanned) {
    return {
      trigger: true,
      reason: "Extracted PDF text is sparse or scanned",
    };
  }
  if (l1Hints.textQuality.garbledRatio > 0.25) {
    return {
      trigger: true,
      reason: "Extracted PDF text has high garbled ratio",
    };
  }
  if (meta.confidence < threshold) {
    return {
      trigger: true,
      reason: `Confidence ${meta.confidence.toFixed(2)} is below threshold ${threshold.toFixed(2)}`,
    };
  }

  const tpl = findCategoryTemplate(meta.category, templates);
  const requiresInstitutionAndDate =
    tpl?.requiresInstitutionAndDate ??
    (meta.category === "sellside_cn" ||
      meta.category === "sellside_global" ||
      meta.category === "corporate_filing");
  if (
    !meta.title ||
    (requiresInstitutionAndDate && (!meta.institution || !meta.date))
  ) {
    return {
      trigger: true,
      reason: "Missing critical metadata fields (title, institution, or date)",
    };
  }

  return { trigger: false };
}
