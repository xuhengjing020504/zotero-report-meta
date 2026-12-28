import { describe, expect, it } from "vitest";
import {
  buildReportTags,
  MANAGED_TAG_PREFIXES,
  normalizeAuthors,
  normalizeDate,
  normalizeInstitution,
  normalizeMetadata,
  normalizeRating,
  normalizeSector,
  normalizeTicker,
  parseAliasJson,
} from "../../src/core/normalizer/normalizer";
import {
  getCategoryLabelZh,
  getCategoryTagPrefix,
  normalizeSubtype,
  REPORT_METADATA_JSON_SCHEMA,
} from "../../src/core/schema/taxonomy";
import {
  shouldTriggerVlmFallback,
  validateRawExtraction,
} from "../../src/core/schema/validator";
import type { L1Hints, ReportMetadata } from "../../src/core/types";

function makeL1Hints(overrides: Partial<L1Hints> = {}): L1Hints {
  return {
    filenameHints: {},
    textSnippet: "",
    detectedAcademicIds: [],
    isLikelyAcademic: false,
    textQuality: {
      charCount: 1500,
      nonAsciiRatio: 0.6,
      garbledRatio: 0,
      isSparseOrScanned: false,
    },
    detectedTickers: [],
    detectedCertNos: [],
    detectedDates: [],
    detectedInstitutions: [],
    detectedRatings: [],
    ...overrides,
  };
}

describe("normalizer & taxonomy & validator", () => {
  it("parses custom alias JSON safely without throwing", () => {
    expect(parseAliasJson("not json {")).toEqual({});
    expect(parseAliasJson("[]")).toEqual({});
    expect(parseAliasJson('{"  CICC_Custom ": "中金定制", "bad": 123}')).toEqual({
      cicc_custom: "中金定制",
    });
  });

  it("normalizes institutions with built-in and custom override precedence", () => {
    expect(normalizeInstitution("中信证券股份有限公司")).toBe("中信证券");
    expect(normalizeInstitution("CITIC Securities")).toBe("中信证券");
    expect(normalizeInstitution("Morgan Stanley & Co.")).toBe("Morgan Stanley");
    expect(normalizeInstitution("国泰君安证券研究所")).toBe("国泰海通");
    expect(normalizeInstitution("中国人民银行")).toBe("中国人民银行");

    const custom = '{"中信证券": "CITIC Custom", "my boutique": "My Research"}';
    expect(normalizeInstitution("中信证券", custom)).toBe("CITIC Custom");
    expect(normalizeInstitution("My Boutique", custom)).toBe("My Research");
  });

  it("normalizes sectors with built-in and custom overrides", () => {
    expect(normalizeSector("电新")).toBe("电力设备与新能源");
    expect(normalizeSector("新能源车与锂电")).toBe("电力设备与新能源");
    expect(normalizeSector("Semi")).toBe("Semiconductors");
    expect(normalizeSector("Chips")).toBe("Semiconductors");
    expect(normalizeSector("新能源", '{"新能源": "碳中和新能源"}')).toBe("碳中和新能源");
  });

  it("normalizes diverse date formats into ISO strings", () => {
    expect(normalizeDate("2026年12月15日")).toBe("2026-12-15");
    expect(normalizeDate("15 Dec 2026")).toBe("2026-12-15");
    expect(normalizeDate("Dec 5, 2026")).toBe("2026-12-05");
    expect(normalizeDate("20261215")).toBe("2026-12-15");
    expect(normalizeDate("2026/12/15")).toBe("2026-12-15");
    expect(normalizeDate("2026年8月")).toBe("2026-08");
    expect(normalizeDate("2026")).toBe("2026");
    expect(normalizeDate("2026-02-30")).toBe("");
    expect(normalizeDate("not-a-date")).toBe("");
  });

  it("normalizes tickers and infers markets", () => {
    expect(normalizeTicker("300750.sz")).toEqual({ ticker: "300750.SZ", market: "CN-A" });
    expect(normalizeTicker("SH600519")).toEqual({ ticker: "600519.SH", market: "CN-A" });
    expect(normalizeTicker("00700.HK")).toEqual({ ticker: "00700.HK", market: "HK" });
    expect(normalizeTicker("700.HK")).toEqual({ ticker: "0700.HK", market: "HK" });
    expect(normalizeTicker("NASDAQ: NVDA")).toEqual({ ticker: "NVDA.US", market: "US" });
    expect(normalizeTicker("7203.T")).toEqual({ ticker: "7203.T", market: "JP" });
  });

  it("normalizes ratings while preserving directionality", () => {
    expect(normalizeRating("买入（维持）")).toBe("买入");
    expect(normalizeRating("强烈推荐-A")).toBe("强烈推荐");
    expect(normalizeRating("BUY")).toBe("Buy");
    expect(normalizeRating("O/W")).toBe("Overweight");
    expect(normalizeRating("Equal-Weight")).toBe("Neutral");
  });

  it("normalizes Chinese and Western authors properly", () => {
    const authors = normalizeAuthors([
      { name: "分析师：张三 (S1010520010001)", certNo: "s1010520010001" },
      { name: "John Smith" },
      { name: "Doe, Jane" },
      { name: "张三" },
    ]);
    expect(authors).toEqual([
      { name: "张三", isChinese: true, certNo: "S1010520010001" },
      { name: "John Smith", isChinese: false, firstName: "John", lastName: "Smith" },
      { name: "Doe, Jane", isChinese: false, firstName: "Jane", lastName: "Doe" },
    ]);
  });

  it("builds managed and status tags within MANAGED_TAG_PREFIXES", () => {
    const meta: ReportMetadata = {
      schemaVersion: 1,
      category: "sellside_cn",
      subtype: "earnings_review",
      title: "宁德时代Q3点评",
      shortTitle: "宁德时代Q3点评",
      authors: [],
      institution: "中信证券",
      date: "2026-10-25",
      language: "zh-CN",
      abstractNote: "业绩超预期。",
      entity: "宁德时代",
      ticker: "300750.SZ",
      market: "CN-A",
      sector: "电力设备与新能源",
      rating: "买入",
      confidence: 0.93,
      method: "text-llm",
      status: "ok",
    };

    const { managedTags, statusTags } = buildReportTags(meta);
    expect(managedTags).toContain("研报/国内卖方");
    expect(managedTags).toContain("机构/中信证券");
    expect(managedTags).toContain("行业/电力设备与新能源");
    expect(managedTags).toContain("标的/宁德时代");
    expect(statusTags).toEqual(["研报识别/已完成"]);

    for (const tag of [...managedTags, ...statusTags]) {
      expect(MANAGED_TAG_PREFIXES.some((prefix) => tag.startsWith(prefix))).toBe(true);
    }
  });

  it("builds managed and status tags for custom category templates", () => {
    const customTpl = {
      id: "expert_call",
      label: "专家访谈/调研纪要",
      tagPrefix: "研报/专家纪要",
      description: "Expert call notes",
      subtypes: ["expert_interview"],
      fields: [],
    };
    const meta: ReportMetadata = {
      schemaVersion: 1,
      category: "expert_call",
      subtype: "expert_interview",
      title: "先进封装专家访谈纪要",
      shortTitle: "先进封装纪要",
      authors: [],
      institution: "凯盛融英",
      date: "2026-04-01",
      language: "zh-CN",
      abstractNote: "纪要要点",
      sector: "半导体",
      confidence: 0.9,
      method: "text-llm",
      status: "ok",
      customFields: { speaker: "李总监" },
    };
    const { managedTags } = buildReportTags(meta, [customTpl]);
    expect(managedTags).toContain("研报/专家纪要");
    expect(managedTags).toContain("研报/专家纪要/expert_interview");
    expect(managedTags).toContain("机构/凯盛融英");
    expect(managedTags).toContain("行业/半导体");
  });

  it("validates taxonomy helpers and schema compatibility", () => {
    expect(getCategoryLabelZh("sellside_cn")).toBe("国内卖方研报");
    expect(getCategoryTagPrefix("consulting")).toBe("研报/咨询研究");
    expect(normalizeSubtype("sellside_cn", "业绩点评")).toBe("earnings_review");
    expect(normalizeSubtype("sellside_global", "Custom Deep Dive")).toBe("custom_deep_dive");
    expect(REPORT_METADATA_JSON_SCHEMA.type).toBe("object");
  });

  it("validates raw extraction and evaluates VLM fallback", () => {
    const hints = makeL1Hints({
      detectedCertNos: ["S1010520010001"],
      filenameHints: { date: "2026-12-15" },
    });

    const validated = validateRawExtraction(
      {
        category: "sellside_cn",
        subtype: "公司深度",
        title: "宁德时代深度研究报告：全球动力电池龙头再启航——技术迭代与海外扩张全面加速",
        authors: ["李明"],
        institution: "CITIC Securities",
        ticker: "300750",
        sector: "电新",
        rating: "买入（维持）",
        pages: "36",
        confidence: 0.88,
      },
      hints,
      { confidenceThreshold: 0.7 },
    );

    expect(validated.institution).toBe("中信证券");
    expect(validated.date).toBe("2026-12-15");
    expect(validated.ticker).toBe("300750.SZ");
    expect(validated.market).toBe("CN-A");
    expect(validated.sector).toBe("电力设备与新能源");
    expect(validated.rating).toBe("买入");
    expect(validated.pages).toBe(36);
    expect(Array.from(validated.shortTitle).length).toBeLessThanOrEqual(30);
    expect(validated.status).toBe("ok");
    expect(shouldTriggerVlmFallback(validated, hints, 0.7).trigger).toBe(false);

    const lowConf = validateRawExtraction(
      { category: "sellside_cn", title: "测试", confidence: 0.45 },
      makeL1Hints(),
      { confidenceThreshold: 0.7 },
    );
    expect(lowConf.status).toBe("needs_review");
    expect(shouldTriggerVlmFallback(lowConf, hints, 0.7).trigger).toBe(true);
  });

  it("normalizes full metadata object cleanly", () => {
    const normalized = normalizeMetadata({
      schemaVersion: 1,
      category: "sellside_global",
      subtype: "Industry Primer",
      title: "  AI Hardware   Primer ",
      shortTitle: "AI Hardware",
      authors: [{ name: "Jane Doe" }],
      institution: "Morgan Stanley & Co.",
      date: "15 Dec 2026",
      language: "en",
      abstractNote: "Summary.",
      ticker: "NASDAQ: NVDA",
      sector: "Semi",
      rating: "O/W",
      confidence: 0.9,
      method: "text-llm",
      status: "ok",
    });

    expect(normalized.institution).toBe("Morgan Stanley");
    expect(normalized.date).toBe("2026-12-15");
    expect(normalized.ticker).toBe("NVDA.US");
    expect(normalized.market).toBe("US");
    expect(normalized.sector).toBe("Semiconductors");
    expect(normalized.rating).toBe("Overweight");
    expect(normalized.subtype).toBe("industry_primer");
  });
});
