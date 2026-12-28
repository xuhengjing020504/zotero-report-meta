import { describe, expect, it } from "vitest";
import { analyzeTextHeuristics } from "../../src/core/extractors/textHeuristics";

describe("textHeuristics", () => {
  it("flags academic papers with DOI or arXiv as isLikelyAcademic", () => {
    const doiText = `
      Attention Is All You Need
      Abstract: The dominant sequence transduction models are based on complex recurrent neural networks.
      Keywords: Transformers, Self-Attention, NLP
      DOI: 10.48550/arXiv.1706.03762
      arXiv:1706.03762
      References: [1] Vaswani et al.
    `;

    const hints = analyzeTextHeuristics({
      filename: "1706.03762.pdf",
      textSnippet: doiText,
      pageCount: 15,
    });

    expect(hints.detectedAcademicIds).toContain("10.48550/arXiv.1706.03762");
    expect(hints.detectedAcademicIds.some((id) => /arXiv:1706\.03762/i.test(id))).toBe(true);
    expect(hints.isLikelyAcademic).toBe(true);
    expect(hints.textQuality.isSparseOrScanned).toBe(false);
  });

  it("never suppresses real research reports even if ISBN or academic-like words appear", () => {
    const reportText = `
      中信证券 证券研究报告
      2026年12月15日
      宁德时代 (300750.SZ) 深度跟踪报告
      投资评级：买入（维持）
      证券分析师：张三 执业证书编号：S1010520010001
      摘要：全球动力电池与储能需求持续高增，公司技术优势与盈利韧性凸显。
      引用参考文献 ISBN: 978-7-111-12345-6
      风险提示：原材料价格波动风险、海外政策变化风险。
    `;

    const hints = analyzeTextHeuristics({
      filename: "[2026-12-15][中信证券]宁德时代-深度跟踪.pdf",
      textSnippet: reportText,
      pageCount: 28,
    });

    expect(hints.isLikelyAcademic).toBe(false);
    expect(hints.detectedInstitutions).toContain("中信证券");
    expect(hints.detectedTickers).toContain("300750.SZ");
    expect(hints.detectedCertNos).toContain("S1010520010001");
    expect(hints.detectedDates).toContain("2026-12-15");
    expect(hints.detectedRatings).toContain("买入");
    expect(hints.pageCount).toBe(28);
  });

  it("detects sparse/scanned text when charCount < 200", () => {
    const hints = analyzeTextHeuristics({
      filename: "scanned_report.pdf",
      textSnippet: "  中信证券\n\n  2026  ",
      pageCount: 12,
    });

    expect(hints.textQuality.charCount).toBeLessThan(200);
    expect(hints.textQuality.isSparseOrScanned).toBe(true);
  });

  it("detects garbled CID / replacement text when garbledRatio > 0.25", () => {
    const garbled = "(cid:12)(cid:45)(cid:88)(cid:91)(cid:102)(cid:203)".repeat(12) + "abc";
    const hints = analyzeTextHeuristics({
      filename: "garbled.pdf",
      textSnippet: garbled,
    });

    expect(hints.textQuality.garbledRatio).toBeGreaterThan(0.25);
    expect(hints.textQuality.isSparseOrScanned).toBe(true);
  });

  it("detects custom institution aliases in text", () => {
    const hints = analyzeTextHeuristics({
      filename: "boutique_report.pdf",
      textSnippet:
        "AlphaQuant Macro Research Note\nEquity Research\nDate: 15 Dec 2026\nRating: Overweight\nPrice Target: $150\n" +
        "Detailed macro analysis ".repeat(20),
      customInstitutionAliasesJson: '{"alphaquant macro": "AlphaQuant Research"}',
    });

    expect(hints.detectedInstitutions).toContain("AlphaQuant Research");
    expect(hints.detectedDates).toContain("2026-12-15");
    expect(hints.detectedRatings).toContain("Overweight");
    expect(hints.isLikelyAcademic).toBe(false);
  });
});
