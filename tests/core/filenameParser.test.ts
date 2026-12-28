import { describe, expect, it } from "vitest";
import { parseReportFilename } from "../../src/core/extractors/filenameParser";

describe("filenameParser", () => {
  it("parses bracketed Huibo/personal report filenames", () => {
    const parsed = parseReportFilename("[2026-12-15][中信证券]宁德时代-公司深度报告.pdf");
    expect(parsed.date).toBe("2026-12-15");
    expect(parsed.institution).toBe("中信证券");
    expect(parsed.entity).toBe("宁德时代");
    expect(parsed.category).toBe("sellside_cn");
    expect(parsed.subtype).toBe("company_initiation");
  });

  it("parses Wind / Eastmoney hyphenated filenames with ticker and inline brackets", () => {
    const parsed = parseReportFilename(
      "【20261215】华泰证券-比亚迪(002594.SZ)深度研究.pdf",
    );
    expect(parsed.date).toBe("2026-12-15");
    expect(parsed.institution).toBe("华泰证券");
    expect(parsed.entity).toBe("比亚迪");
    expect(parsed.ticker).toBe("002594.SZ");
    expect(parsed.market).toBe("CN-A");
  });

  it("parses corporate filing filenames with 6-digit codes", () => {
    const parsed = parseReportFilename("300750_宁德时代_2025年年度报告.pdf");
    expect(parsed.ticker).toBe("300750.SZ");
    expect(parsed.market).toBe("CN-A");
    expect(parsed.entity).toBe("宁德时代");
    expect(parsed.category).toBe("corporate_filing");
    expect(parsed.subtype).toBe("annual_report");
    expect(parsed.period).toBe("2025FY");
  });

  it("parses Eastmoney/Wind multi-segment broker filenames", () => {
    const parsed = parseReportFilename(
      "中信证券-宁德时代-300750-20261025-2026Q3业绩点评.pdf",
    );
    expect(parsed.institution).toBe("中信证券");
    expect(parsed.entity).toBe("宁德时代");
    expect(parsed.ticker).toBe("300750.SZ");
    expect(parsed.date).toBe("2026-10-25");
    expect(parsed.period).toBe("2026Q3");
    expect(parsed.subtype).toBe("earnings_review");
  });

  it("parses English global IB filenames", () => {
    const parsed = parseReportFilename(
      "Goldman_Sachs_NVDA_2026-11-20_AI_Infrastructure_Primer.pdf",
    );
    expect(parsed.institution).toBe("Goldman Sachs");
    expect(parsed.ticker).toBe("NVDA.US");
    expect(parsed.market).toBe("US");
    expect(parsed.date).toBe("2026-11-20");
    expect(parsed.category).toBe("sellside_global");
    expect(parsed.subtype).toBe("industry_primer");
  });

  it("parses spaced English IB filenames with rating and inline ticker", () => {
    const parsed = parseReportFilename(
      "2026-12-01 - Morgan Stanley - Apple Inc (AAPL.US) - Overweight.pdf",
    );
    expect(parsed.date).toBe("2026-12-01");
    expect(parsed.institution).toBe("Morgan Stanley");
    expect(parsed.entity).toBe("Apple Inc");
    expect(parsed.ticker).toBe("AAPL.US");
    expect(parsed.market).toBe("US");
    expect(parsed.rating).toBe("Overweight");
  });
});
