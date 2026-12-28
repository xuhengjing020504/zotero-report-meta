import type { ReportCategory, ReportMetadata } from "../types";
import { INSTITUTION_ALIASES } from "../normalizer/dictionaries";
import {
  normalizeDate,
  normalizeInstitution,
  normalizeTicker,
} from "../normalizer/normalizer";
import { RATING_ALIASES } from "../schema/taxonomy";

const GLOBAL_IB_INSTITUTIONS = new Set([
  "Goldman Sachs",
  "Morgan Stanley",
  "J.P. Morgan",
  "Bank of America",
  "Citigroup",
  "UBS",
  "Barclays",
  "HSBC",
  "Nomura",
  "Jefferies",
  "Bernstein",
  "Macquarie",
  "Deutsche Bank",
  "Credit Suisse",
  "BNP Paribas",
  "Daiwa",
  "Mizuho",
]);

const CONSULTING_INSTITUTIONS = new Set([
  "McKinsey & Company",
  "BCG",
  "Bain & Company",
  "Gartner",
  "IDC",
  "Forrester",
  "Frost & Sullivan",
  "艾瑞咨询",
  "头豹研究院",
  "灼识咨询",
  "QuestMobile",
  "易观分析",
  "Roland Berger",
  "Accenture",
  "Deloitte",
  "PwC",
  "EY",
  "KPMG",
]);

const POLICY_INSTITUTIONS = new Set([
  "IMF",
  "World Bank",
  "BIS",
  "OECD",
  "Federal Reserve",
  "ECB",
  "中国人民银行",
  "国家发改委",
  "工信部",
  "财政部",
  "国家统计局",
  "国务院发展研究中心",
  "中国社科院",
  "中金研究院",
  "Brookings Institution",
]);

function isKnownInstitution(token: string): string | undefined {
  const cleaned = token.replace(/[_\s]+/g, " ").trim();
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  if (INSTITUTION_ALIASES[lower]) {
    return INSTITUTION_ALIASES[lower];
  }
  const normalized = normalizeInstitution(cleaned);
  if (normalized !== cleaned) {
    return normalized;
  }
  if (
    /(?:证券|研究所|研究院|咨询|资管)$/.test(cleaned) &&
    cleaned.length <= 16
  ) {
    return cleaned;
  }
  return undefined;
}

function extractPeriod(text: string): string | undefined {
  const qMatch = text.match(/\b(20\d{2})\s*Q([1-4])\b/i);
  if (qMatch) {
    return `${qMatch[1]}Q${qMatch[2]}`;
  }
  const hMatch = text.match(/\b(20\d{2})\s*H([12])\b/i);
  if (hMatch) {
    return `${hMatch[1]}H${hMatch[2]}`;
  }
  const fyMatch = text.match(/\b(20\d{2})\s*FY\b/i) ?? text.match(/\bFY\s*(20\d{2})\b/i);
  if (fyMatch) {
    return `${fyMatch[1]}FY`;
  }
  const cnHalfMatch = text.match(/(20\d{2})\s*年(?:半年度报告|中报|半年报)/);
  if (cnHalfMatch) {
    return `${cnHalfMatch[1]}H1`;
  }
  const cnQ1 = text.match(/(20\d{2})\s*年(?:第一季度报告|一季报)/);
  if (cnQ1) return `${cnQ1[1]}Q1`;
  const cnQ2 = text.match(/(20\d{2})\s*年(?:第二季度报告|二季报)/);
  if (cnQ2) return `${cnQ2[1]}Q2`;
  const cnQ3 = text.match(/(20\d{2})\s*年(?:第三季度报告|三季报)/);
  if (cnQ3) return `${cnQ3[1]}Q3`;
  const cnQ4 = text.match(/(20\d{2})\s*年(?:第四季度报告|四季报)/);
  if (cnQ4) return `${cnQ4[1]}Q4`;
  const cnYearMatch = text.match(/(20\d{2})\s*年(?:年度报告|度报告|报)/);
  if (cnYearMatch) {
    return `${cnYearMatch[1]}FY`;
  }
  return undefined;
}

function extractDateToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return "";
  // Direct full/partial date match
  const direct = normalizeDate(trimmed);
  if (direct) return direct;

  // Embedded date patterns inside longer text
  const embedded = trimmed.match(
    /(?:^|[^\d])((?:19|20)\d{2}[-/.年](?:0?[1-9]|1[0-2])[-/.月](?:0?[1-9]|[12]\d|3[01])日?|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?:[^\d]|$)/,
  );
  if (embedded?.[1]) {
    return normalizeDate(embedded[1]);
  }
  return "";
}

function isLikelyDateCompact(code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const prefix = Number.parseInt(code.slice(0, 4), 10);
  const month = Number.parseInt(code.slice(4, 6), 10);
  return prefix >= 2000 && prefix <= 2039 && month >= 1 && month <= 12;
}

function detectCategoryAndSubtype(
  text: string,
  institution?: string,
): { category?: ReportCategory; subtype?: string } {
  if (/年度报告|年报|\bannual\s+report\b|\b10-K\b/i.test(text)) {
    return { category: "corporate_filing", subtype: "annual_report" };
  }
  if (/半年度报告|半年报|中报|\binterim\s+report\b/i.test(text)) {
    return { category: "corporate_filing", subtype: "interim_report" };
  }
  if (/季度报告|一季报|三季报|\bquarterly\s+report\b|\b10-Q\b/i.test(text)) {
    return { category: "corporate_filing", subtype: "quarterly_report" };
  }
  if (/招股说明书|招股书|\bprospectus\b/i.test(text)) {
    return { category: "corporate_filing", subtype: "prospectus" };
  }
  if (/债券募集说明书|募集说明书/i.test(text)) {
    return { category: "corporate_filing", subtype: "bond_prospectus" };
  }
  if (/可持续发展报告|社会责任报告|\besg\s*report\b/i.test(text)) {
    return { category: "corporate_filing", subtype: "esg_report" };
  }

  if (institution && CONSULTING_INSTITUTIONS.has(institution)) {
    const subtype = /whitepaper|白皮书/i.test(text)
      ? "industry_whitepaper"
      : /survey|调研/i.test(text)
        ? "survey_report"
        : /outlook|展望/i.test(text)
          ? "annual_outlook"
          : "industry_whitepaper";
    return { category: "consulting", subtype };
  }

  if (institution && POLICY_INSTITUTIONS.has(institution)) {
    const subtype = /货币政策/i.test(text)
      ? "monetary_report"
      : /outlook|展望/i.test(text)
        ? "economic_outlook"
        : /working\s*paper|工作论文/i.test(text)
          ? "working_paper"
          : "policy_brief";
    return { category: "policy_thinktank", subtype };
  }

  if (institution && GLOBAL_IB_INSTITUTIONS.has(institution)) {
    const subtype = /primer/i.test(text)
      ? "industry_primer"
      : /macro/i.test(text)
        ? "global_macro"
        : /outlook/i.test(text)
          ? "strategy_outlook"
          : /initiation/i.test(text)
            ? "initiation"
            : "equity_research";
    return { category: "sellside_global", subtype };
  }

  if (institution) {
    const subtype = /深度|deep/i.test(text)
      ? "company_initiation"
      : /点评|业绩|超预期|review/i.test(text)
        ? "earnings_review"
        : /周报|weekly/i.test(text)
          ? "sector_weekly"
          : /宏观|策略/i.test(text)
            ? "macro_strategy"
            : /固收|债券/i.test(text)
              ? "fixed_income"
              : /晨会|晨报|早报/i.test(text)
                ? "morning_note"
                : undefined;
    return { category: "sellside_cn", ...(subtype ? { subtype } : {}) };
  }

  return {};
}

function cleanTitleRemainder(raw: string): string {
  return raw
    .replace(/^[\s\-_|：:]+|[\s\-_|：:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseReportFilename(filename: string): Partial<ReportMetadata> {
  const baseWithExt = filename.split(/[/\\]/).pop() ?? filename;
  const stem = baseWithExt.replace(/\.pdf$/i, "").trim();
  if (!stem) {
    return {};
  }

  const result: Partial<ReportMetadata> = {};
  let working = stem;

  // 1. Extract bracketed segments: [...] or 【...】
  const bracketMatches: string[] = [];
  working = working.replace(/\[([^\]]+)\]|【([^】]+)】/g, (_full, a?: string, b?: string) => {
    const inner = (a ?? b ?? "").trim();
    if (inner) {
      bracketMatches.push(inner);
    }
    return " ";
  });

  for (const token of bracketMatches) {
    if (!result.date) {
      const d = extractDateToken(token);
      if (d) {
        result.date = d;
        continue;
      }
    }
    if (!result.institution) {
      const inst = isKnownInstitution(token);
      if (inst) {
        result.institution = inst;
        continue;
      }
    }
    if (!result.ticker) {
      const explicitTicker = token.match(/^([A-Z0-9]{1,6}\.(?:SH|SZ|BJ|HK|US|T|O|N)|(?:SH|SZ|BJ|HK)\d{4,6})$/i);
      if (explicitTicker) {
        const norm = normalizeTicker(token);
        if (norm.ticker) {
          result.ticker = norm.ticker;
          if (norm.market) result.market = norm.market;
          continue;
        }
      }
    }
    const lowerToken = token.toLowerCase();
    if (!result.rating && RATING_ALIASES[lowerToken]) {
      result.rating = RATING_ALIASES[lowerToken];
    }
  }

  // 2. Check inline entity(ticker) patterns like "比亚迪(002594.SZ)" or "Apple Inc (AAPL.US)"
  const inlineEntityTicker = working.match(
    /([^\s\-_|()（）]+(?:\s+Inc\.?)?)\s*[（(]([A-Z0-9]{1,6}\.(?:SH|SZ|BJ|HK|US|T|O|N)|(?:SH|SZ|BJ|HK)\d{4,6}|\d{6})[）)]/i,
  );
  if (inlineEntityTicker) {
    const ent = inlineEntityTicker[1]?.trim();
    const rawTick = inlineEntityTicker[2]?.trim() ?? "";
    if (rawTick && !isLikelyDateCompact(rawTick)) {
      const norm = normalizeTicker(rawTick);
      if (norm.ticker) {
        result.ticker = result.ticker ?? norm.ticker;
        if (norm.market) result.market = result.market ?? norm.market;
        if (ent && !isKnownInstitution(ent)) {
          result.entity = ent;
        }
      }
    }
  }

  // 3. Split remaining text on common delimiters (` - `, `-`, `_`, `：`)
  // Preserve multi-word English tokens when separated by `_` or ` - `
  const hasSpacesAndHyphens = /\s+-\s+/.test(working);
  const rawSegments = hasSpacesAndHyphens
    ? working.split(/\s+-\s+|\s*[|：:]\s*/)
    : working.split(/[-_|：:]+/);

  const segments = rawSegments
    .flatMap((seg) => (seg.includes("_") && !hasSpacesAndHyphens ? seg.split(/_+/) : [seg]))
    .map((s) => s.trim())
    .filter(Boolean);

  // Check multi-token English institution at start when underscore-separated (e.g., Goldman_Sachs_NVDA_2026-11-20_...)
  const consumedIndices = new Set<number>();
  if (!result.institution && segments.length >= 2) {
    const twoWord = `${segments[0] ?? ""} ${segments[1] ?? ""}`;
    const twoInst = isKnownInstitution(twoWord);
    if (twoInst) {
      result.institution = twoInst;
      consumedIndices.add(0);
      consumedIndices.add(1);
    } else if (segments.length >= 3) {
      const threeWord = `${segments[0] ?? ""} ${segments[1] ?? ""} ${segments[2] ?? ""}`;
      const threeInst = isKnownInstitution(threeWord);
      if (threeInst) {
        result.institution = threeInst;
        consumedIndices.add(0);
        consumedIndices.add(1);
        consumedIndices.add(2);
      }
    }
  }

  const remainingSegments: string[] = [];

  for (let i = 0; i < segments.length; i += 1) {
    if (consumedIndices.has(i)) continue;
    const seg = segments[i] ?? "";

    // Date segment (YYYY-MM-DD when split on `-` won't happen if we check raw working first, so handle YYYYMMDD / 2026-11-20)
    if (!result.date) {
      const maybeDate = extractDateToken(seg);
      if (maybeDate && maybeDate.length >= 7) {
        result.date = maybeDate;
        continue;
      }
    }

    if (!result.institution) {
      const inst = isKnownInstitution(seg);
      if (inst) {
        result.institution = inst;
        continue;
      }
    }

    // Check explicit ticker segment or bare 6-digit CN stock code segment
    if (!result.ticker) {
      const explicitMatch = seg.match(
        /^([A-Z0-9]{1,6}\.(?:SH|SZ|BJ|HK|US|T|O|N)|(?:SH|SZ|BJ|HK)\d{4,6})$/i,
      );
      const isBare6 = /^\d{6}$/.test(seg) && !isLikelyDateCompact(seg);
      const isUsShort =
        /^[A-Z]{2,5}$/.test(seg) &&
        !["AI", "EV", "IT", "US", "UK", "EU", "HK", "CN", "Q1", "Q2", "Q3", "Q4", "FY"].includes(seg) &&
        i > 0;
      if (explicitMatch || isBare6 || isUsShort) {
        const norm = normalizeTicker(seg);
        if (norm.ticker) {
          result.ticker = norm.ticker;
          if (norm.market) result.market = norm.market;
          continue;
        }
      }
    }

    if (!result.rating) {
      const lowerSeg = seg.toLowerCase();
      if (RATING_ALIASES[lowerSeg]) {
        result.rating = RATING_ALIASES[lowerSeg];
        continue;
      }
    }

    remainingSegments.push(seg);
  }

  // Handle hyphenated YYYY-MM-DD inside `working` that might have been split by `-`
  if (!result.date) {
    const fullIso = stem.match(/(?:^|[^\d])((?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01]))(?:[^\d]|$)/);
    if (fullIso?.[1]) {
      const d = normalizeDate(fullIso[1]);
      if (d) {
        result.date = d;
      }
    }
  }

  // Infer entity from leading short segment when we have institution/ticker and >= 2 remaining segments
  if (!result.entity && remainingSegments.length >= 2) {
    const first = remainingSegments[0] ?? "";
    const cleanedFirst = first.replace(/[（(][^）)]*[）)]/g, "").trim();
    if (
      cleanedFirst.length >= 2 &&
      cleanedFirst.length <= 20 &&
      !/^\d+$/.test(cleanedFirst) &&
      !extractDateToken(cleanedFirst)
    ) {
      result.entity = cleanedFirst;
    }
  }

  // Extract period
  const period = extractPeriod(stem);
  if (period) {
    result.period = period;
  }

  // Infer category and subtype
  const catInfo = detectCategoryAndSubtype(stem, result.institution);
  if (catInfo.category) result.category = catInfo.category;
  if (catInfo.subtype) result.subtype = catInfo.subtype;

  // Build title & shortTitle
  // Remove ISO date tokens that got fragmented when split on '-'
  const titleCandidate = cleanTitleRemainder(
    remainingSegments
      .filter((seg) => !/^(?:19|20)\d{2}$/.test(seg) && !/^(?:0?[1-9]|1[0-2])$/.test(seg) && !/^(?:0?[1-9]|[12]\d|3[01])$/.test(seg))
      .join(hasSpacesAndHyphens ? " - " : "-"),
  );
  const finalTitle = titleCandidate || cleanTitleRemainder(stem);
  if (finalTitle) {
    result.title = finalTitle;
    const chars = Array.from(finalTitle);
    result.shortTitle = chars.length <= 30 ? finalTitle : chars.slice(0, 30).join("").trim();
  }

  return result;
}
