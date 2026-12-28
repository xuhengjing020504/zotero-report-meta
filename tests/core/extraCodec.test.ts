import { describe, expect, it } from "vitest";
import {
  isLockedInExtra,
  mergeExtraReportFields,
  parseExtraReportFields,
  reportMetadataToExtraFields,
} from "../../src/core/schema/extraCodec";
import type { ExtraReportFields, ReportMetadata } from "../../src/core/types";

describe("extraCodec", () => {
  it("parses Report-* lines and ignores unrelated lines", () => {
    const extra = [
      "Citation Key: catl2025q3",
      "DOI: 10.1000/unrelated",
      "Report-Schema: 1",
      "Report-Category: sellside_cn",
      "Report-Subtype: earnings_review",
      "Report-Entity: 宁德时代",
      "Report-Ticker: 300750.SZ",
      "Report-Market: CN-A",
      "Report-Sector: 电力设备与新能源",
      "Report-Rating: 买入",
      "Report-Target-Price: 280.00 CNY",
      "Report-Period: 2025Q3",
      "Report-Analysts-Certs: S1010521010001, S1010522050003",
      "Report-Confidence: 0.94",
      "Report-Method: text-llm",
      "Report-Status: ok",
      "Report-File-Hash: abcdef123456",
    ].join("\n");

    const parsed = parseExtraReportFields(extra);
    expect(parsed).toEqual({
      schemaVersion: 1,
      category: "sellside_cn",
      subtype: "earnings_review",
      entity: "宁德时代",
      ticker: "300750.SZ",
      market: "CN-A",
      sector: "电力设备与新能源",
      rating: "买入",
      targetPrice: "280.00 CNY",
      period: "2025Q3",
      analystsCerts: ["S1010521010001", "S1010522050003"],
      confidence: 0.94,
      method: "text-llm",
      status: "ok",
      fileHash: "abcdef123456",
    });
    expect(isLockedInExtra(extra)).toBe(false);
  });

  it("preserves non-Report-* lines verbatim in original order and omits empty values", () => {
    const existing = [
      "Citation Key: ms2026ai",
      "Report-Category: sellside_cn",
      "Report-Rating: 买入",
      "User Note: keep this exact line",
      "Report-Status: needs_review",
      "tex.archive: internal",
    ].join("\n");

    const nextFields: ExtraReportFields = {
      schemaVersion: 1,
      category: "sellside_global",
      subtype: "industry_primer",
      entity: "NVIDIA",
      ticker: "NVDA.US",
      market: "US",
      rating: "",
      targetPrice: undefined,
      analystsCerts: [],
      confidence: 0.915,
      method: "vlm-pdf",
      status: "locked",
    };

    const merged = mergeExtraReportFields(existing, nextFields);
    const lines = merged.split("\n");

    expect(lines.slice(0, 3)).toEqual([
      "Citation Key: ms2026ai",
      "User Note: keep this exact line",
      "tex.archive: internal",
    ]);
    expect(merged).toContain("Report-Category: sellside_global");
    expect(merged).toContain("Report-Confidence: 0.92");
    expect(merged).toContain("Report-Status: locked");
    expect(merged).not.toContain("Report-Rating:");
    expect(merged).not.toContain("Report-Target-Price:");
    expect(merged).not.toContain("Report-Analysts-Certs:");
    expect(isLockedInExtra(merged)).toBe(true);
  });

  it("preserves CRLF line endings cleanly", () => {
    const existing = "Citation Key: test\r\nReport-Status: ok\r\nCustom: value";
    const merged = mergeExtraReportFields(existing, {
      schemaVersion: 1,
      category: "consulting",
      status: "ok",
    });

    expect(merged.includes("\r\n")).toBe(true);
    expect(merged).toBe(
      "Citation Key: test\r\nCustom: value\r\nReport-Schema: 1\r\nReport-Category: consulting\r\nReport-Status: ok",
    );
  });

  it("converts ReportMetadata into ExtraReportFields", () => {
    const meta: ReportMetadata = {
      schemaVersion: 1,
      category: "corporate_filing",
      subtype: "annual_report",
      title: "2025年年度报告",
      shortTitle: "2025年报",
      authors: [],
      institution: "宁德时代",
      date: "2026-03-20",
      language: "zh-CN",
      abstractNote: "年度业绩稳步增长。",
      entity: "宁德时代",
      ticker: "300750.SZ",
      market: "CN-A",
      period: "2025FY",
      confidence: 0.96,
      method: "text-llm",
      status: "ok",
      fileHash: "deadbeef",
    };

    const fields = reportMetadataToExtraFields(meta);
    const serialized = mergeExtraReportFields("", fields);
    const roundTrip = parseExtraReportFields(serialized);
    expect(roundTrip.category).toBe("corporate_filing");
    expect(roundTrip.period).toBe("2025FY");
    expect(roundTrip.fileHash).toBe("deadbeef");
  });

  it("supports custom category slugs and Report-Field-* round-trips while preserving user lines", () => {
    const existing = "Citation Key: expert2026\nReport-Field-stale: old";
    const merged = mergeExtraReportFields(existing, {
      schemaVersion: 1,
      category: "expert_call",
      subtype: "expert_interview",
      status: "ok",
      customFields: {
        speaker: "张工（某晶圆厂总监）",
        channel: "专家网络电话会",
      },
    });

    expect(merged).toContain("Citation Key: expert2026");
    expect(merged).toContain("Report-Category: expert_call");
    expect(merged).toContain("Report-Field-channel: 专家网络电话会");
    expect(merged).toContain("Report-Field-speaker: 张工（某晶圆厂总监）");
    expect(merged).not.toContain("Report-Field-stale");

    const parsed = parseExtraReportFields(merged);
    expect(parsed.category).toBe("expert_call");
    expect(parsed.customFields).toEqual({
      channel: "专家网络电话会",
      speaker: "张工（某晶圆厂总监）",
    });
  });
});
