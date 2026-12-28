import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GEMINI_BASE_URL,
  GeminiProvider,
  toGeminiSchema,
} from "../../src/core/llm/geminiProvider";
import { ProviderHttpError } from "../../src/core/llm/openaiProvider";
import type { FetchLike } from "../../src/core/types";

const GEMINI_CONFIG = {
  type: "gemini" as const,
  baseUrl: "",
  apiKey: "gm-test-key",
  model: "gemini-2.5-flash",
};

describe("toGeminiSchema", () => {
  it("strips unsupported keywords and converts nullable types cleanly", () => {
    const rawSchema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "ReportMetadata",
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", minLength: 1, maxLength: 300 },
        pages: { type: ["integer", "null"], default: 1 },
        authors: {
          type: "array",
          minItems: 0,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              name: { type: "string" },
            },
            required: ["name", "nonExistent"],
          },
        },
      },
      required: ["title", "missingField"],
    };

    const sanitized = toGeminiSchema(rawSchema);
    expect(sanitized).toEqual({
      type: "object",
      properties: {
        title: { type: "string" },
        pages: { type: "integer", nullable: true },
        authors: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
            },
            required: ["name"],
          },
        },
      },
      required: ["title"],
    });
  });
});

describe("GeminiProvider", () => {
  it("sends PDF slice inlineData with x-goog-api-key and sanitized responseSchema", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"title":"Q3 Review","category":"sellside_global"}' }],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const provider = new GeminiProvider({ config: GEMINI_CONFIG, fetchImpl: fetchMock });
    const result = await provider.extractMetadata({
      systemPrompt: "Extract report metadata",
      userPrompt: "Inspect attached PDF",
      jsonSchema: {
        $schema: "http://json-schema.org/draft-07/schema#",
        type: "object",
        additionalProperties: false,
        properties: { title: { type: "string" }, category: { type: "string" } },
        required: ["title"],
      },
      visual: {
        kind: "pdf-slice",
        mimeType: "application/pdf",
        base64Data: "JVBERi0xLjQ=",
        pageCount: 2,
      },
    });

    expect(result.parsed).toEqual({ title: "Q3 Review", category: "sellside_global" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${DEFAULT_GEMINI_BASE_URL}/models/gemini-2.5-flash:generateContent`);
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe("gm-test-key");

    const body = JSON.parse(String(init?.body)) as {
      contents: Array<{ parts: Array<Record<string, unknown>> }>;
      generationConfig: {
        responseMimeType: string;
        responseSchema: Record<string, unknown>;
        temperature: number;
      };
    };

    expect(body.contents[0]!.parts).toEqual([
      { text: "Inspect attached PDF" },
      { inlineData: { mimeType: "application/pdf", data: "JVBERi0xLjQ=" } },
    ]);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.temperature).toBe(0.1);
    expect(body.generationConfig.responseSchema).not.toHaveProperty("additionalProperties");
    expect(body.generationConfig.responseSchema).not.toHaveProperty("$schema");
  });

  it("supports image inlineData parts when visual.kind is images", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"title":"Scanned"}' }] } }],
        }),
        { status: 200 },
      ),
    );

    const provider = new GeminiProvider({ config: GEMINI_CONFIG, fetchImpl: fetchMock });
    await provider.extractMetadata({
      systemPrompt: "sys",
      userPrompt: "inspect images",
      jsonSchema: { type: "object", properties: { title: { type: "string" } } },
      visual: {
        kind: "images",
        images: [
          { pageNumber: 1, mimeType: "image/jpeg", base64Data: "IMG1" },
          { pageNumber: 2, mimeType: "image/png", base64Data: "IMG2" },
        ],
      },
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
      contents: Array<{ parts: Array<Record<string, unknown>> }>;
    };
    expect(body.contents[0]!.parts).toEqual([
      { text: "inspect images" },
      { inlineData: { mimeType: "image/jpeg", data: "IMG1" } },
      { inlineData: { mimeType: "image/png", data: "IMG2" } },
    ]);
  });

  it("parses HTTP 429 Retry-After and Gemini error JSON", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          error: { code: 429, message: "Quota exceeded for model", status: "RESOURCE_EXHAUSTED" },
        }),
        { status: 429, headers: { "retry-after": "5" } },
      ),
    );

    const provider = new GeminiProvider({ config: GEMINI_CONFIG, fetchImpl: fetchMock });
    let caught: unknown;
    try {
      await provider.extractMetadata({
        systemPrompt: "sys",
        userPrompt: "user",
        jsonSchema: { type: "object", properties: {} },
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ProviderHttpError);
    const err = caught as ProviderHttpError;
    expect(err.status).toBe(429);
    expect(err.retryAfterMs).toBe(5000);
    expect(err.message).toContain("Quota exceeded for model");
  });

  it("tests connection using GET /models/:model", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(JSON.stringify({ name: "models/gemini-2.5-flash" }), { status: 200 }),
    );

    const provider = new GeminiProvider({
      config: { ...GEMINI_CONFIG, model: "models/gemini-2.5-flash" },
      fetchImpl: fetchMock,
    });
    const res = await provider.testConnection();
    expect(res.ok).toBe(true);
    expect(fetchMock.mock.calls[0]![0]).toBe(
      `${DEFAULT_GEMINI_BASE_URL}/models/gemini-2.5-flash`,
    );
    expect((fetchMock.mock.calls[0]![1]?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "gm-test-key",
    );
  });
});
