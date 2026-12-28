import { describe, expect, it } from "vitest";
import { formatReportFilename } from "../../src/core/normalizer/renameTemplate";
import type { ReportMetadata } from "../../src/core/types";

function makeMeta(overrides: Partial<ReportMetadata> = {}): ReportMetadata {
  return {
    schemaVersion: 1,
    category: "sellside_cn",
    subtype: "earnings_review",
    title: "宁德时代2025年三季报业绩点评",
    shortTitle: "Q3业绩点评",
    authors: [],
    institution: "中信证券",
    date: "2025-10-25",
    language: "zh-CN",
    abstractNote: "摘要",
    entity: "宁德时代",
    ticker: "300750.SZ",
    market: "CN-A",
    sector: "电力设备与新能源",
    rating: "买入",
    period: "2025Q3",
    confidence: 0.95,
    method: "text-llm",
    status: "ok",
    ...overrides,
  };
}

describe("renameTemplate", () => {
  it("formats default template cleanly", () => {
    const filename = formatReportFilename(makeMeta());
    expect(filename).toBe("[2025-10-25][中信证券]宁德时代-Q3业绩点评.pdf");
  });

  it("supports all tokens including year and subject", () => {
    const filename = formatReportFilename(
      makeMeta({ entity: undefined, sector: "半导体" }),
      {
        template: "{year}_{institution}_{category}_{subtype}_{subject}_{ticker}_{rating}_{period}",
      },
    );
    expect(filename).toBe(
      "2025_中信证券_sellside_cn_earnings_review_半导体_300750.SZ_买入_2025Q3.pdf",
    );
  });

  it("sanitizes forbidden path characters and collapses empty brackets/separators", () => {
    const filename = formatReportFilename(
      makeMeta({
        institution: "Goldman/Sachs:Asia",
        entity: "",
        shortTitle: 'AI*Chips? <2026> "Outlook" | Part--1',
      }),
      {
        template: "[{date}][{institution}][{entity}]--{shortTitle}",
      },
    );

    expect(filename).not.toMatch(/[\\/:*?"<>|]/);
    expect(filename).not.toContain("[]");
    expect(filename).not.toContain("--");
    expect(filename.endsWith(".pdf")).toBe(true);
  });

  it("truncates safely to maxLength before extension", () => {
    const longTitle = "超长研报标题".repeat(30);
    const filename = formatReportFilename(
      makeMeta({ shortTitle: longTitle, title: longTitle }),
      { maxLength: 40 },
    );

    const stem = filename.slice(0, -4);
    expect(Array.from(stem).length).toBeLessThanOrEqual(40);
    expect(filename.endsWith(".pdf")).toBe(true);
  });

  it("supports {field_<key>} custom field placeholders", () => {
    const filename = formatReportFilename(
      makeMeta({
        category: "expert_call",
        institution: "GLG",
        entity: "台积电",
        shortTitle: "CoWoS产能访谈",
        customFields: {
          speaker: "王总监",
          channel: "专家电话会",
        },
      }),
      {
        template: "[{date}][{institution}]{entity}-{field_speaker}-{shortTitle}",
      },
    );
    expect(filename).toBe("[2025-10-25][GLG]台积电-王总监-CoWoS产能访谈.pdf");
  });

  it("falls back to untitled-report when all fields are empty", () => {
    const filename = formatReportFilename(
      makeMeta({
        date: "",
        institution: "",
        entity: "",
        shortTitle: "",
        title: "",
      }),
    );
    expect(filename).toBe("untitled-report.pdf");
  });
});
