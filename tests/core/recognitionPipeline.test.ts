import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { ProviderHttpError } from "../../src/core/llm/openaiProvider";
import { PRESET_CUSTOM_TEMPLATES } from "../../src/core/schema/categoryTemplates";
import { RecognitionPipeline } from "../../src/core/pipeline/recognitionPipeline";
import type { FetchLike, PipelineEvent, PluginSettings, RecognitionInput } from "../../src/core/types";

function makeSettings(overrides?: Partial<PluginSettings>): PluginSettings {
  return {
    autoEnabled: true,
    settleDelayMs: 3000,
    excludedCollectionKeys: "COL_EXCLUDED",
    forcedCollectionKeys: "COL_FORCED",
    recognitionMode: "text-first-vlm-fallback",
    confidenceThreshold: 0.72,
    textProviderType: "openai-compatible",
    textBaseUrl: "https://api.example.com/v1",
    textModel: "gpt-4o-mini",
    textApiKey: "sk-text",
    vlmSameAsText: false,
    vlmProviderType: "gemini",
    vlmBaseUrl: "",
    vlmModel: "gemini-2.5-flash",
    vlmApiKey: "gm-vlm",
    autoExtractAbstract: true,
    autoNormalizeEntities: true,
    autoTaggingEnabled: true,
    titleRulesJson: "[]",
    renameMode: "template",
    renameTemplate: "[{date}][{institution}]{entity}-{shortTitle}",
    renameMaxLength: 120,
    maxConcurrency: 2,
    requestIntervalMs: 500,
    customInstitutionAliasesJson: "{}",
    customSectorAliasesJson: "{}",
    customCategoryTemplatesJson: "[]",
    memoryEnabled: true,
    reuseUnchanged: true,
    memoryAutoMirrorEnabled: true,
    memoryCustomExportDir: "",
    memoryInjectTopK: 6,
    ...overrides,
  };
}

async function createSamplePdfBytes(pages = 3): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    doc.addPage([200, 300]);
  }
  return doc.save();
}

const LONG_REPORT_TEXT = [
  "证券研究报告 深度研究 2026-03-15",
  "中信证券股份有限公司 电力设备与新能源行业",
  "宁德时代（300750.SZ）深度报告：全球动力电池龙头盈利韧性凸显",
  "投资评级：买入 目标价：280.00元",
  "分析师：张三 执业证书编号：S1010521010001",
  "核心观点：2025年公司全球动力电池市占率保持领先，海外储能出货快速放量，单位盈利能力维持高位，具备长期配置价值。",
  "风险提示：原材料价格波动、海外政策变化及下游需求不及预期。",
].join("\n");

const ACADEMIC_TEXT = [
  "Abstract: We study transformer attention mechanisms across multi-modal benchmarks.",
  "arXiv:2401.12345v2 doi:10.1145/1234567.8901234",
  "Keywords: deep learning, neural networks, ablation study.",
  "1. Introduction. References [1] Vaswani et al. (2017) Attention is All You Need.",
  "We evaluate accuracy on ImageNet and GLUE with statistical significance tests and cross-validation across 5 seeds.",
].join("\n");

describe("RecognitionPipeline", () => {
  it("skips items in excluded collections and locked items", async () => {
    const fetchMock = vi.fn<FetchLike>();
    const pipeline = new RecognitionPipeline({ fetchImpl: fetchMock });
    const settings = makeSettings();

    const excludedRes = await pipeline.recognize(
      {
        itemKey: "ITEM1",
        filename: "report.pdf",
        collectionKeys: ["COL_EXCLUDED"],
        extractedText: LONG_REPORT_TEXT,
      },
      settings,
    );
    expect(excludedRes.outcome).toBe("skipped_excluded");

    const lockedRes = await pipeline.recognize(
      {
        itemKey: "ITEM2",
        filename: "report.pdf",
        existingExtra: "Citation Key: abc\nReport-Status: locked",
        extractedText: LONG_REPORT_TEXT,
      },
      settings,
    );
    expect(lockedRes.outcome).toBe("skipped_locked");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips likely academic papers unless forceReport or in forced collection", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  schemaVersion: 1,
                  category: "consulting",
                  subtype: "industry_whitepaper",
                  title: "Forced Technical Paper",
                  shortTitle: "Forced Paper",
                  authors: [{ name: "Alice Smith", isChinese: false }],
                  institution: "MIT",
                  date: "2024-01-15",
                  language: "en",
                  abstractNote: "Summary of forced document.",
                  confidence: 0.9,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const pipeline = new RecognitionPipeline({ fetchImpl: fetchMock });
    const settings = makeSettings();

    const skipped = await pipeline.recognize(
      {
        itemKey: "ACAD1",
        filename: "paper.pdf",
        extractedText: ACADEMIC_TEXT,
      },
      settings,
    );
    expect(skipped.outcome).toBe("skipped_academic");
    expect(fetchMock).not.toHaveBeenCalled();

    const forcedByFlag = await pipeline.recognize(
      {
        itemKey: "ACAD1",
        filename: "paper.pdf",
        extractedText: ACADEMIC_TEXT,
        forceReport: true,
      },
      settings,
    );
    expect(forcedByFlag.outcome).toBe("recognized");
    expect(forcedByFlag.metadata?.title).toBe("Forced Technical Paper");

    const forcedByCollection = await pipeline.recognize(
      {
        itemKey: "ACAD2",
        filename: "paper.pdf",
        extractedText: ACADEMIC_TEXT,
        collectionKeys: ["COL_FORCED"],
      },
      settings,
    );
    expect(forcedByCollection.outcome).toBe("recognized");
  });

  it("succeeds on text-first mode without triggering VLM when confidence is high", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  schemaVersion: 1,
                  category: "sellside_cn",
                  subtype: "company_initiation",
                  title: "宁德时代深度报告：全球动力电池龙头盈利韧性凸显",
                  shortTitle: "全球动力电池龙头深度",
                  authors: [{ name: "张三", isChinese: true, certNo: "S1010521010001" }],
                  institution: "中信证券股份有限公司",
                  date: "2026年03月15日",
                  language: "zh-CN",
                  abstractNote: "2025年公司全球动力电池市占率保持领先，海外储能出货快速放量，具备长期配置价值。",
                  entity: "宁德时代",
                  ticker: "300750.SZ",
                  market: "CN-A",
                  sector: "电力设备与新能源",
                  rating: "买入",
                  targetPrice: "280.00 CNY",
                  analystsCerts: ["S1010521010001"],
                  confidence: 0.94,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const events: PipelineEvent[] = [];
    const pipeline = new RecognitionPipeline({ fetchImpl: fetchMock });
    const res = await pipeline.recognize(
      {
        itemKey: "REP1",
        filename: "20260315-中信证券-宁德时代.pdf",
        extractedText: LONG_REPORT_TEXT,
        pageCount: 32,
        fileHash: "abc123",
      },
      makeSettings(),
      { onEvent: (ev) => events.push(ev) },
    );

    expect(res.outcome).toBe("recognized");
    expect(res.metadata?.method).toBe("text-llm");
    expect(res.metadata?.status).toBe("ok");
    expect(res.metadata?.pages).toBe(32);
    expect(res.metadata?.fileHash).toBe("abc123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === "vlm-fallback")).toBe(false);
  });

  it("triggers VLM directly on sparse/scanned text using PDF slice for Gemini", async () => {
    const pdfBytes = await createSamplePdfBytes(4);
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      expect(String(url)).toContain(":generateContent");
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      schemaVersion: 1,
                      category: "consulting",
                      subtype: "industry_whitepaper",
                      title: "2026 中国 AI 产业白皮书",
                      shortTitle: "中国AI产业白皮书",
                      authors: [{ name: "艾瑞研究团队", isChinese: true }],
                      institution: "艾瑞咨询",
                      date: "2026-02-01",
                      language: "zh-CN",
                      abstractNote: "本白皮书系统梳理中国AI产业生态、大模型落地路径与商业化趋势。",
                      confidence: 0.91,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const events: PipelineEvent[] = [];
    const pipeline = new RecognitionPipeline({ fetchImpl: fetchMock });
    const res = await pipeline.recognize(
      {
        itemKey: "SCAN1",
        filename: "scanned_whitepaper.pdf",
        extractedText: "   ",
        pdfBytes,
      },
      makeSettings(),
      { onEvent: (ev) => events.push(ev) },
    );

    expect(res.outcome).toBe("recognized");
    expect(res.metadata?.method).toBe("vlm-pdf");
    expect(res.metadata?.pages).toBe(4);
    expect(events.some((e) => e.type === "vlm-fallback")).toBe(true);
  });

  it("falls back to VLM when text LLM returns low confidence and prefers better VLM result", async () => {
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    schemaVersion: 1,
                    category: "sellside_cn",
                    subtype: "sector_deep_dive",
                    title: "Uncertain Title",
                    shortTitle: "Uncertain",
                    authors: [],
                    institution: "",
                    date: "",
                    language: "zh-CN",
                    abstractNote: "",
                    confidence: 0.35,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      schemaVersion: 1,
                      category: "sellside_cn",
                      subtype: "sector_deep_dive",
                      title: "半导体设备国产替代深度跟踪",
                      shortTitle: "半导体设备国产替代",
                      authors: [{ name: "李四", isChinese: true }],
                      institution: "华泰证券",
                      date: "2026-04-01",
                      language: "zh-CN",
                      abstractNote: "梳理国内晶圆厂扩产节奏及核心设备厂商订单能见度。",
                      sector: "半导体",
                      confidence: 0.92,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const renderPages = vi.fn<NonNullable<RecognitionInput["renderPages"]>>(async () => [
      { pageNumber: 1, mimeType: "image/jpeg", base64Data: "AQID" },
    ]);

    const pipeline = new RecognitionPipeline({ fetchImpl: fetchMock });
    const res = await pipeline.recognize(
      {
        itemKey: "LOW1",
        filename: "semi.pdf",
        extractedText: LONG_REPORT_TEXT,
        renderPages,
      },
      makeSettings({ autoExtractAbstract: false }),
    );

    expect(res.outcome).toBe("recognized");
    expect(res.metadata?.method).toBe("vlm-image");
    expect(res.metadata?.institution).toBe("华泰证券");
    expect(res.metadata?.abstractNote).toBe("");
    expect(renderPages).toHaveBeenCalledWith(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns outcome=failed cleanly on missing provider or HTTP failure, and propagates AbortError", async () => {
    const pipeline = new RecognitionPipeline({
      fetchImpl: vi.fn<FetchLike>(async () => new Response("Internal error", { status: 500 })),
    });

    const noProviderRes = await pipeline.recognize(
      {
        itemKey: "FAIL1",
        filename: "broken.pdf",
        extractedText: LONG_REPORT_TEXT,
      },
      makeSettings({ textModel: "", vlmModel: "" }),
    );
    expect(noProviderRes.outcome).toBe("failed");
    expect(noProviderRes.metadata?.status).toBe("failed");
    expect(noProviderRes.error).toMatch(/No text LLM provider|No text or VLM provider/i);

    const httpFailRes = await pipeline.recognize(
      {
        itemKey: "FAIL2",
        filename: "broken2.pdf",
        extractedText: LONG_REPORT_TEXT,
      },
      makeSettings({ recognitionMode: "text-only" }),
    );
    expect(httpFailRes.outcome).toBe("failed");
    expect(httpFailRes.error).toContain("500");

    const ac = new AbortController();
    ac.abort(new DOMException("Cancelled by user", "AbortError"));
    await expect(
      pipeline.recognize(
        { itemKey: "ABORT1", filename: "aborted.pdf", extractedText: LONG_REPORT_TEXT },
        makeSettings(),
        { signal: ac.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("propagates HTTP 429 ProviderHttpError for queue-level Retry-After backoff (including VLM fallback)", async () => {
    const text429Pipeline = new RecognitionPipeline({
      fetchImpl: vi.fn<FetchLike>(async () =>
        new Response(JSON.stringify({ error: { message: "Rate limited" } }), {
          status: 429,
          headers: { "Retry-After": "4" },
        }),
      ),
    });

    await expect(
      text429Pipeline.recognize(
        { itemKey: "RL1", filename: "rate.pdf", extractedText: LONG_REPORT_TEXT },
        makeSettings({ recognitionMode: "text-only" }),
      ),
    ).rejects.toMatchObject({ name: "ProviderHttpError", status: 429, retryAfterMs: 4000 });

    const vlm429Pipeline = new RecognitionPipeline({
      fetchImpl: vi.fn<FetchLike>(async (url) => {
        if (String(url).includes("/chat/completions")) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      schemaVersion: 1,
                      category: "sellside_cn",
                      subtype: "company_update",
                      title: "Low Conf",
                      shortTitle: "Low Conf",
                      authors: [],
                      institution: "",
                      date: "",
                      language: "zh-CN",
                      abstractNote: "",
                      confidence: 0.2,
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: { message: "VLM 429" } }), {
          status: 429,
          headers: { "Retry-After": "7" },
        });
      }),
    });

    await expect(
      vlm429Pipeline.recognize(
        {
          itemKey: "RL2",
          filename: "vlm-rate.pdf",
          extractedText: LONG_REPORT_TEXT,
          renderPages: async () => [{ pageNumber: 1, mimeType: "image/jpeg", base64Data: "AQID" }],
        },
        makeSettings(),
      ),
    ).rejects.toBeInstanceOf(ProviderHttpError);
  });

  it("extracts custom category fields and respects targetCategory override", async () => {
    const expertPreset = PRESET_CUSTOM_TEMPLATES.find(t => t.id === "expert_call")!;
    let capturedBody = "";
    const pipeline = new RecognitionPipeline({
      fetchImpl: vi.fn<FetchLike>(async (_url, init) => {
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    category: "sellside_cn",
                    subtype: "expert_interview",
                    title: "台积电先进封装 CoWoS 专家电话会纪要",
                    shortTitle: "CoWoS专家访谈纪要",
                    authors: [],
                    institution: "凯盛融英",
                    date: "2026-04-02",
                    language: "zh-CN",
                    abstractNote: "受访专家分享了 CoWoS-L 产能爬坡及良率进展。",
                    entity: "台积电",
                    sector: "半导体",
                    customFields: {
                      speaker: "王总监（封测厂资深负责人）",
                      channel: "凯盛专家网络",
                      topic: "CoWoS产能与良率",
                    },
                    confidence: 0.91,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }),
    });

    const result = await pipeline.recognize(
      {
        itemKey: "EXP1",
        filename: "20260402_CoWoS_专家电话会.pdf",
        extractedText: "专家访谈纪要：受访嘉宾王总监，讨论台积电 CoWoS 先进封装扩产节奏与设备采购情况。".repeat(3),
        targetCategory: "expert_call",
        forceReport: true,
      },
      makeSettings({
        customCategoryTemplatesJson: JSON.stringify([expertPreset]),
      }),
    );

    expect(capturedBody).toContain("expert_call");
    expect(capturedBody).toContain("customFields.speaker");
    expect(result.outcome).toBe("recognized");
    expect(result.metadata?.category).toBe("expert_call");
    expect(result.metadata?.customFields).toEqual({
      speaker: "王总监（封测厂资深负责人）",
      channel: "凯盛专家网络",
      topic: "CoWoS产能与良率",
    });
  });

  it("injects learned memoryNotes into prompt and captures rawLlmResponse & schemaSuggestions", async () => {
    let capturedSystemPrompt = "";
    const pipeline = new RecognitionPipeline({
      fetchImpl: vi.fn<FetchLike>(async (_url, init) => {
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedSystemPrompt = parsedBody.messages?.find(m => m.role === "system")?.content ?? "";
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    category: "sellside_cn",
                    subtype: "company_initiation",
                    title: "寒武纪首次覆盖报告",
                    shortTitle: "寒武纪首次覆盖",
                    authors: [{ name: "李四", isChinese: true }],
                    institution: "中信证券",
                    date: "2026-04-08",
                    language: "zh-CN",
                    abstractNote: "AI芯片国产替代空间广阔。",
                    entity: "寒武纪",
                    ticker: "688256.SH",
                    schemaSuggestions: [
                      {
                        kind: "new_field",
                        categoryId: "sellside_cn",
                        key: "valuation_multiple",
                        label: "估值倍数",
                        sampleValue: "45x PS",
                        rationale: "Report explicitly highlights target PS multiple.",
                      },
                    ],
                    confidence: 0.94,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }),
    });

    const result = await pipeline.recognize(
      {
        itemKey: "MEM1",
        filename: "20260408_中信证券_寒武纪.pdf",
        extractedText: LONG_REPORT_TEXT,
        memoryNotes: [
          {
            scope: "category",
            scopeKey: "sellside_cn",
            ruleText: "优先提取首次覆盖报告中的估值方法与目标倍数。",
            source: "auto_distilled",
            weight: 8,
            updatedAt: "2026-04-01T00:00:00Z",
          },
        ],
      },
      makeSettings(),
    );

    expect(capturedSystemPrompt).toContain("优先提取首次覆盖报告中的估值方法与目标倍数");
    expect(result.rawLlmResponse).toContain("valuation_multiple");
    expect(result.metadata?.schemaSuggestions).toHaveLength(1);
    expect(result.metadata?.schemaSuggestions?.[0]?.key).toBe("valuation_multiple");
  });
});
