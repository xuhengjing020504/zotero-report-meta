import type { CategoryTemplate, ReportCategory, ReportMarket } from "../types";
import { findCategoryTemplate } from "./categoryTemplates";

export const REPORT_CATEGORIES: readonly ReportCategory[] = [
  "sellside_cn",
  "sellside_global",
  "consulting",
  "corporate_filing",
  "policy_thinktank",
] as const;

export const CATEGORY_LABELS_ZH: Record<ReportCategory, string> = {
  sellside_cn: "国内卖方研报",
  sellside_global: "海外投行研报",
  consulting: "咨询与行业研究",
  corporate_filing: "公司公告与财报",
  policy_thinktank: "政策与智库报告",
};

export const CATEGORY_TAG_PREFIX: Record<ReportCategory, string> = {
  sellside_cn: "研报/国内卖方",
  sellside_global: "研报/海外投行",
  consulting: "研报/咨询研究",
  corporate_filing: "研报/公司公告",
  policy_thinktank: "研报/政策智库",
};

export const CATEGORY_SUBTYPES: Record<ReportCategory, readonly string[]> = {
  sellside_cn: [
    "company_initiation",
    "company_update",
    "earnings_review",
    "sector_deep_dive",
    "sector_weekly",
    "macro_strategy",
    "fixed_income",
    "quant_strategy",
    "morning_note",
  ],
  sellside_global: [
    "equity_research",
    "initiation",
    "earnings_note",
    "industry_primer",
    "global_macro",
    "fx_rates",
    "credit_research",
    "strategy_outlook",
  ],
  consulting: [
    "industry_whitepaper",
    "market_sizing",
    "survey_report",
    "benchmark_study",
    "annual_outlook",
    "case_study",
  ],
  corporate_filing: [
    "annual_report",
    "interim_report",
    "quarterly_report",
    "prospectus",
    "earnings_release",
    "investor_deck",
    "bond_prospectus",
    "esg_report",
    "material_announcement",
  ],
  policy_thinktank: [
    "policy_brief",
    "monetary_report",
    "regulatory_consultation",
    "working_paper",
    "economic_outlook",
    "statistical_bulletin",
    "whitepaper",
  ],
};

export const REPORT_MARKETS: readonly ReportMarket[] = [
  "CN-A",
  "HK",
  "US",
  "GLOBAL",
  "EU",
  "JP",
  "OTHER",
] as const;

export const CANONICAL_RATINGS: readonly string[] = [
  "Strong Buy",
  "Buy",
  "Outperform",
  "Overweight",
  "Neutral",
  "Hold",
  "Underperform",
  "Underweight",
  "Sell",
  "强烈推荐",
  "买入",
  "增持",
  "推荐",
  "中性",
  "持有",
  "减持",
  "卖出",
] as const;

export const RATING_ALIASES: Record<string, string> = {
  // English ratings
  "strong buy": "Strong Buy",
  "strong-buy": "Strong Buy",
  "conviction buy": "Strong Buy",
  "top pick": "Strong Buy",
  buy: "Buy",
  "buy rating": "Buy",
  outperform: "Outperform",
  "sector outperform": "Outperform",
  "market outperform": "Outperform",
  overweight: "Overweight",
  "o/w": "Overweight",
  ow: "Overweight",
  accumulate: "Overweight",
  add: "Overweight",
  neutral: "Neutral",
  "equal-weight": "Neutral",
  "equal weight": "Neutral",
  "e/w": "Neutral",
  ew: "Neutral",
  "market perform": "Neutral",
  "sector perform": "Neutral",
  "in-line": "Neutral",
  hold: "Hold",
  underperform: "Underperform",
  "sector underperform": "Underperform",
  "market underperform": "Underperform",
  underweight: "Underweight",
  "u/w": "Underweight",
  uw: "Underweight",
  reduce: "Underweight",
  sell: "Sell",
  "strong sell": "Sell",

  // Chinese ratings
  强烈推荐: "强烈推荐",
  强推: "强烈推荐",
  强买: "强烈推荐",
  "强烈推荐-a": "强烈推荐",
  "强烈推荐-b": "强烈推荐",
  买入: "买入",
  首次买入: "买入",
  维持买入: "买入",
  增持: "增持",
  审慎增持: "增持",
  谨慎增持: "增持",
  谨慎推荐: "增持",
  推荐: "推荐",
  "推荐-a": "推荐",
  "推荐-b": "推荐",
  优于大市: "增持",
  跑赢行业: "增持",
  跑赢大市: "增持",
  领先大市: "增持",
  中性: "中性",
  同步大市: "中性",
  平配: "中性",
  观望: "中性",
  持有: "持有",
  减持: "减持",
  跑输行业: "减持",
  跑输大市: "减持",
  落后大市: "减持",
  卖出: "卖出",
  回避: "卖出",
};

const SUBTYPE_SYNONYMS: Record<string, Record<string, string>> = {
  sellside_cn: {
    深度报告: "company_initiation",
    公司深度: "company_initiation",
    首次覆盖: "company_initiation",
    公司点评: "company_update",
    动态点评: "company_update",
    公司跟踪: "company_update",
    业绩点评: "earnings_review",
    季报点评: "earnings_review",
    中报点评: "earnings_review",
    年报点评: "earnings_review",
    财报点评: "earnings_review",
    行业深度: "sector_deep_dive",
    行业研究: "sector_deep_dive",
    行业专题: "sector_deep_dive",
    行业周报: "sector_weekly",
    周报: "sector_weekly",
    宏观策略: "macro_strategy",
    宏观研究: "macro_strategy",
    策略研究: "macro_strategy",
    固定收益: "fixed_income",
    债券研究: "fixed_income",
    固收: "fixed_income",
    量化研究: "quant_strategy",
    金融工程: "quant_strategy",
    晨会纪要: "morning_note",
    晨报: "morning_note",
    早报: "morning_note",
  },
  sellside_global: {
    initiation_of_coverage: "initiation",
    first_coverage: "initiation",
    results_review: "earnings_note",
    earnings_review: "earnings_note",
    macro: "global_macro",
    rates: "fx_rates",
    fx: "fx_rates",
    fixed_income: "credit_research",
    credit: "credit_research",
    outlook: "strategy_outlook",
  },
  consulting: {
    行业白皮书: "industry_whitepaper",
    白皮书: "industry_whitepaper",
    市场规模: "market_sizing",
    调研报告: "survey_report",
    问卷调研: "survey_report",
    对标研究: "benchmark_study",
    年度展望: "annual_outlook",
    案例研究: "case_study",
  },
  corporate_filing: {
    年报: "annual_report",
    年度报告: "annual_report",
    中报: "interim_report",
    半年度报告: "interim_report",
    半年报: "interim_report",
    季报: "quarterly_report",
    第一季度报告: "quarterly_report",
    第三季度报告: "quarterly_report",
    一季报: "quarterly_report",
    三季报: "quarterly_report",
    招股书: "prospectus",
    招股说明书: "prospectus",
    业绩公告: "earnings_release",
    业绩演示: "investor_deck",
    路演材料: "investor_deck",
    债券募集说明书: "bond_prospectus",
    募集说明书: "bond_prospectus",
    可持续发展报告: "esg_report",
    社会责任报告: "esg_report",
    esg报告: "esg_report",
    重大事项公告: "material_announcement",
  },
  policy_thinktank: {
    政策简报: "policy_brief",
    货币政策执行报告: "monetary_report",
    货币政策报告: "monetary_report",
    征求意见稿: "regulatory_consultation",
    工作论文: "working_paper",
    经济展望: "economic_outlook",
    统计公报: "statistical_bulletin",
    白皮书: "whitepaper",
  },
};

/**
 * Valid JSON Schema object compatible with both OpenAI `json_schema`
 * and Gemini `responseSchema` (after Gemini-specific keyword stripping).
 */
export const REPORT_METADATA_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    category: {
      type: "string",
      enum: [...REPORT_CATEGORIES],
      description: "Top-level report classification.",
    },
    subtype: {
      type: "string",
      description: "Canonical lowercase snake_case subtype for the category.",
    },
    title: {
      type: "string",
      description: "Full cleaned report title without redundant prefix noise.",
    },
    shortTitle: {
      type: "string",
      description: "Concise core title suitable for display and file naming (<= 30 chars preferred).",
    },
    authors: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          isChinese: { type: "boolean" },
          firstName: { type: "string" },
          lastName: { type: "string" },
          certNo: { type: "string" },
        },
        required: ["name"],
      },
    },
    institution: {
      type: "string",
      description: "Issuing broker, investment bank, consulting firm, company, or policy body.",
    },
    date: {
      type: "string",
      description: "Publication date in ISO YYYY-MM-DD, YYYY-MM, or YYYY format.",
    },
    seriesTitle: { type: "string" },
    reportNumber: { type: "string" },
    place: { type: "string" },
    pages: { type: "integer" },
    language: {
      type: "string",
      enum: ["zh-CN", "zh-TW", "en", "mixed"],
    },
    abstractNote: {
      type: "string",
      description: "150-300 character core thesis or executive summary.",
    },
    entity: { type: "string" },
    ticker: { type: "string" },
    market: {
      type: "string",
      enum: [...REPORT_MARKETS],
    },
    sector: { type: "string" },
    rating: { type: "string" },
    targetPrice: { type: "string" },
    period: { type: "string" },
    analystsCerts: {
      type: "array",
      items: { type: "string" },
    },
    confidence: {
      type: "number",
      description: "Extraction confidence score between 0 and 1.",
    },
  },
  required: [
    "category",
    "subtype",
    "title",
    "shortTitle",
    "authors",
    "institution",
    "date",
    "language",
    "abstractNote",
    "confidence",
  ],
};

export function getCategoryLabelZh(
  category: ReportCategory,
  templates?: readonly CategoryTemplate[],
): string {
  const fromTpl = findCategoryTemplate(category, templates)?.label;
  if (fromTpl) return fromTpl;
  return (CATEGORY_LABELS_ZH as Record<string, string>)[category] ?? category;
}

export function getCategoryTagPrefix(
  category: ReportCategory,
  templates?: readonly CategoryTemplate[],
): string {
  const fromTpl = findCategoryTemplate(category, templates)?.tagPrefix;
  if (fromTpl) return fromTpl;
  return (CATEGORY_TAG_PREFIX as Record<string, string>)[category] ?? `研报/${category}`;
}

export function normalizeSubtype(
  category: ReportCategory,
  rawSubtype: string,
  templates?: readonly CategoryTemplate[],
): string {
  const tpl = findCategoryTemplate(category, templates);
  const allowed = tpl?.subtypes ?? (CATEGORY_SUBTYPES as Record<string, readonly string[]>)[category] ?? [];
  const fallback = allowed[0] ?? "general";
  const trimmed = rawSubtype.trim();
  if (!trimmed) {
    return fallback;
  }

  const lower = trimmed.toLowerCase();
  const categorySynonyms = SUBTYPE_SYNONYMS[category];
  if (categorySynonyms) {
    const directSynonym = categorySynonyms[trimmed] ?? categorySynonyms[lower];
    if (directSynonym) {
      return directSynonym;
    }
  }

  const snake = lower
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!snake) {
    return fallback;
  }

  if (allowed.includes(snake)) {
    return snake;
  }

  if (categorySynonyms && categorySynonyms[snake]) {
    return categorySynonyms[snake];
  }

  return snake;
}
