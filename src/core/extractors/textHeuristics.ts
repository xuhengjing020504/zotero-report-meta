import type { L1Hints } from "../types";
import { INSTITUTION_ALIASES } from "../normalizer/dictionaries";
import {
  normalizeDate,
  normalizeInstitution,
  normalizeRating,
  normalizeTicker,
  parseAliasJson,
} from "../normalizer/normalizer";
import { parseReportFilename } from "./filenameParser";

const DOI_RE = /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/g;
const ARXIV_RE = /\barXiv\s*:\s*\d{4}\.\d{4,5}(?:v\d+)?/gi;
const PMID_RE = /\bPMID\s*:\s*\d{6,10}\b/gi;
const ISBN_RE = /\bISBN(?:-1[03])?\s*:\s*(?:97[89][- ]?)?[\d-]{9,17}[\dXx]\b/gi;

const STRONG_ACADEMIC_CUES: readonly RegExp[] = [
  /\bAbstract\b/i,
  /\bKeywords\b/i,
  /\bIntroduction\b/i,
  /\bMethodology\b/i,
  /\bReferences\b/i,
  /\bBibliography\b/i,
  /\bAcknowledgements\b/i,
  /\bCorresponding\s+Author\b/i,
  /\bUniversity\b/i,
  /\bDepartment\s+of\b/i,
  /\b(?:IEEE|Springer|Elsevier|ACM|arXiv)\b/i,
  /摘要/,
  /关键词/,
  /引言/,
  /参考文献/,
  /基金项目/,
  /中图分类号/,
  /文献标识码/,
  /学报/,
  /学位论文/,
  /博士论文/,
  /硕士论文/,
];

const STRONG_REPORT_CUES: readonly RegExp[] = [
  /证券研究报告/,
  /执业证书编号/,
  /证券分析师/,
  /投资评级/,
  /风险提示/,
  /公司深度/,
  /行业深度/,
  /业绩点评/,
  /晨会纪要/,
  /年度报告/,
  /半年度报告/,
  /季度报告/,
  /招股说明书/,
  /债券募集说明书/,
  /\bEquity\s+Research\b/i,
  /\bGlobal\s+Investment\s+Research\b/i,
  /\bPrice\s+Target\b/i,
  /\bTarget\s+Price\b/i,
  /\bImportant\s+Disclosures\b/i,
  /\bAnalyst\s+Certification\b/i,
  /\b(?:Overweight|Underweight|Outperform|Underperform)\b/i,
  /\bS\d{13}\b/,
];

const TICKER_SCAN_RE =
  /\b(?:\d{6}\.(?:SH|SZ|SS|BJ)|\d{4,5}\.HK|[A-Z]{1,5}\.(?:US|O|OQ|N)|(?:SH|SZ|BJ|HK)\d{4,6}|(?:NASDAQ|NYSE|HKEX|SSE|SZSE)\s*[:：]\s*[A-Z0-9]{1,6})\b/gi;

const CERT_NO_RE = /\bS\d{13}\b/g;

const DATE_SCAN_RE =
  /(?:(?:19|20)\d{2}[-/.年](?:0?[1-9]|1[0-2])[-/.月](?:0?[1-9]|[12]\d|3[01])日?|\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*,?\s+(?:19|20)\d{2}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+(?:19|20)\d{2}\b)/gi;

const RATING_SCAN_RE =
  /(?:投资评级|公司评级|行业评级|最新评级|评级|Rating)\s*[:：]\s*([^\r\n，,；;。]{1,24})/gi;

function analyzeTextQuality(textSnippet: string): L1Hints["textQuality"] {
  const trimmed = textSnippet.trim();
  const charCount = trimmed.length;

  let nonWhitespaceCount = 0;
  let nonAsciiCount = 0;
  let garbledCount = 0;

  for (let i = 0; i < textSnippet.length; i += 1) {
    const code = textSnippet.charCodeAt(i);
    if (code === 32 || code === 9 || code === 10 || code === 13) {
      continue;
    }
    nonWhitespaceCount += 1;
    if (code > 127) {
      nonAsciiCount += 1;
    }
    const isControl = code < 32;
    const isReplacement = code === 0xfffd;
    const isPrivateUse = code >= 0xe000 && code <= 0xf8ff;
    if (isControl || isReplacement || isPrivateUse) {
      garbledCount += 1;
    }
  }

  // Account for `(cid:123)` PDF font decoding failures
  const cidMatches = textSnippet.match(/\(?cid:\d+\)?/gi);
  if (cidMatches) {
    for (const m of cidMatches) {
      garbledCount += m.length;
    }
  }

  const nonAsciiRatio =
    nonWhitespaceCount > 0 ? Number((nonAsciiCount / nonWhitespaceCount).toFixed(4)) : 0;
  const garbledRatio =
    nonWhitespaceCount > 0
      ? Math.min(1, Number((garbledCount / nonWhitespaceCount).toFixed(4)))
      : 0;
  const isSparseOrScanned = charCount < 200 || garbledRatio > 0.25;

  return {
    charCount,
    nonAsciiRatio,
    garbledRatio,
    isSparseOrScanned,
  };
}

function collectMatches(text: string, regex: RegExp): string[] {
  const matches = text.match(regex);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.trim()).filter(Boolean)));
}

function detectInstitutionsInText(
  filename: string,
  textSnippet: string,
  filenameInst?: string,
  customJson?: string,
): string[] {
  const found = new Set<string>();
  if (filenameInst) {
    found.add(filenameInst);
  }

  const headerSample = `${filename}\n${textSnippet.slice(0, 2500)}`;
  const lowerSample = headerSample.toLowerCase();

  // Check custom aliases first
  if (customJson) {
    const custom = parseAliasJson(customJson);
    for (const [alias, canonical] of Object.entries(custom)) {
      if (alias.length >= 2 && lowerSample.includes(alias)) {
        found.add(canonical);
      }
    }
  }

  // Scan built-in aliases (skip very short <=2 ASCII codes unless word-bounded to avoid false positives)
  for (const [alias, canonical] of Object.entries(INSTITUTION_ALIASES)) {
    const isAsciiOnly = /^[a-z0-9.\s&-]+$/i.test(alias);
    if (isAsciiOnly && alias.length <= 3) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`, "i").test(headerSample)) {
        found.add(normalizeInstitution(canonical, customJson));
      }
    } else if (alias.length >= 2 && lowerSample.includes(alias)) {
      found.add(normalizeInstitution(canonical, customJson));
    }
  }

  return Array.from(found);
}

export function analyzeTextHeuristics(input: {
  filename: string;
  textSnippet: string;
  pageCount?: number;
  customInstitutionAliasesJson?: string;
}): L1Hints {
  const filenameHints = parseReportFilename(input.filename);
  const text = input.textSnippet ?? "";
  const combined = `${input.filename}\n${text}`;
  const textQuality = analyzeTextQuality(text);

  // Academic identifiers
  const dois = collectMatches(combined, DOI_RE);
  const arxivs = collectMatches(combined, ARXIV_RE);
  const pmids = collectMatches(combined, PMID_RE);
  const isbns = collectMatches(combined, ISBN_RE);
  const detectedAcademicIds = [...dois, ...arxivs, ...pmids, ...isbns];

  // Cert numbers & tickers & dates & ratings
  const detectedCertNos = collectMatches(text, CERT_NO_RE).map((c) => c.toUpperCase());

  const tickerSet = new Set<string>();
  if (filenameHints.ticker) {
    tickerSet.add(filenameHints.ticker);
  }
  for (const rawTicker of collectMatches(text.slice(0, 3000), TICKER_SCAN_RE)) {
    const norm = normalizeTicker(rawTicker);
    if (norm.ticker) tickerSet.add(norm.ticker);
  }

  const dateSet = new Set<string>();
  if (filenameHints.date) {
    dateSet.add(filenameHints.date);
  }
  for (const rawDate of collectMatches(text.slice(0, 2500), DATE_SCAN_RE)) {
    const norm = normalizeDate(rawDate);
    if (norm) dateSet.add(norm);
  }

  const ratingSet = new Set<string>();
  if (filenameHints.rating) {
    ratingSet.add(filenameHints.rating);
  }
  for (const match of text.slice(0, 2500).matchAll(RATING_SCAN_RE)) {
    const candidate = match[1]?.trim();
    if (candidate) {
      ratingSet.add(normalizeRating(candidate));
    }
  }

  const detectedInstitutions = detectInstitutionsInText(
    input.filename,
    text,
    filenameHints.institution,
    input.customInstitutionAliasesJson,
  );

  // Academic vs Report decision
  let reportCueCount = 0;
  for (const re of STRONG_REPORT_CUES) {
    if (re.test(combined)) {
      reportCueCount += 1;
    }
  }
  if (detectedCertNos.length > 0) {
    reportCueCount += 1;
  }
  if (detectedInstitutions.length > 0 && (tickerSet.size > 0 || ratingSet.size > 0)) {
    reportCueCount += 1;
  }

  let academicCueCount = 0;
  for (const re of STRONG_ACADEMIC_CUES) {
    if (re.test(combined)) {
      academicCueCount += 1;
    }
  }

  const hasStrongResearchReportMarker =
    /证券研究报告|执业证书编号|投资评级|Equity\s+Research|Important\s+Disclosures|年度报告|半年度报告|季度报告|招股说明书/i.test(
      combined,
    ) || detectedCertNos.length > 0;

  const hasStrongAcademicId = dois.length > 0 || arxivs.length > 0 || pmids.length > 0;
  const hasIsbnAcademic = isbns.length > 0 && academicCueCount >= 1;

  let isLikelyAcademic = false;
  if (hasStrongResearchReportMarker || reportCueCount >= 2) {
    isLikelyAcademic = false;
  } else if (hasStrongAcademicId || hasIsbnAcademic) {
    isLikelyAcademic = true;
  } else if (academicCueCount >= 3 && reportCueCount === 0) {
    isLikelyAcademic = true;
  }

  const hints: L1Hints = {
    filenameHints,
    textSnippet: text,
    detectedAcademicIds,
    isLikelyAcademic,
    textQuality,
    detectedTickers: Array.from(tickerSet),
    detectedCertNos,
    detectedDates: Array.from(dateSet),
    detectedInstitutions,
    detectedRatings: Array.from(ratingSet),
  };

  if (input.pageCount !== undefined) {
    hints.pageCount = input.pageCount;
  }

  return hints;
}
