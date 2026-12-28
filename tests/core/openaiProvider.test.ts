import { describe, expect, it, vi } from "vitest";
import { extractJsonFromText } from "../../src/core/llm/jsonRepair";
import { OpenAIProvider, ProviderHttpError } from "../../src/core/llm/openaiProvider";
import { createProvider, resolveProviders } from "../../src/core/llm/providerFactory";
import type { FetchLike, PluginSettings } from "../../src/core/types";

const BASE_CONFIG = {
  type: "openai-compatible" as const,
  baseUrl: "https://api.example.com/v1/",
  apiKey: "sk-test-123",
  model: "gpt-4o-mini",
};

const SAMPLE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    category: { type: "string" },
  },
  required: ["title", "category"],
};

describe("extractJsonFromText", () => {
  it("parses raw JSON, fenced JSON, and prose-wrapped JSON", () => {
    expect(extractJsonFromText('{"title":"Report A"}')).toEqual({ title: "Report A" });
    expect(
      extractJsonFromText('Here is the result:\n```json\n{"title":"Report B",}\n```\nDone.'),
    ).toEqual({ title: "Report B" });
    expect(
      extractJsonFromText('Thinking... {"outer":{"brace":"}"},"ok":true} trailing text'),
    ).toEqual({ outer: { brace: "}" }, ok: true });
  });

  it("throws a descriptive error on empty or unparseable input", () => {
    expect(() => extractJsonFromText("   ")).toThrow(/empty/i);
    expect(() => extractJsonFromText("not json at all")).toThrow(/Failed to parse JSON/);
  });
});

describe("OpenAIProvider", () => {
  it("sends text-only chat completion with json_schema response_format", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"title":"宁德时代深度报告","category":"sellside_cn"}' } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const provider = new OpenAIProvider({ config: BASE_CONFIG, fetchImpl: fetchMock });
    const result = await provider.extractMetadata({
      systemPrompt: "sys",
      userPrompt: "user",
      jsonSchema: SAMPLE_SCHEMA,
    });

    expect(result.parsed).toEqual({ title: "宁德时代深度报告", category: "sellside_cn" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer sk-test-123");

    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body["response_format"]).toEqual({
      type: "json_schema",
      json_schema: { name: "report_metadata", schema: SAMPLE_SCHEMA, strict: false },
    });
    expect((body["messages"] as Array<{ content: unknown }>)[1]?.content).toBe("user");
  });

  it("sends multimodal image_url parts for rendered page images", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"title":"Visual Report","category":"consulting"}' } }],
        }),
        { status: 200 },
      ),
    );

    const provider = new OpenAIProvider({ config: BASE_CONFIG, fetchImpl: fetchMock });
    await provider.extractMetadata({
      systemPrompt: "sys",
      userPrompt: "read cover",
      jsonSchema: SAMPLE_SCHEMA,
      visual: {
        kind: "images",
        images: [
          { pageNumber: 1, mimeType: "image/jpeg", base64Data: "AQID" },
          { pageNumber: 2, mimeType: "image/png", base64Data: "BAUG" },
        ],
      },
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
      messages: Array<{ content: Array<{ type: string; image_url?: { url: string } }> }>;
    };
    const userContent = body.messages[1]!.content;
    expect(userContent).toHaveLength(3);
    expect(userContent[0]).toEqual({ type: "text", text: "read cover" });
    expect(userContent[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,AQID", detail: "high" },
    });
    expect(userContent[2]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/png;base64,BAUG", detail: "high" },
    });
  });

  it("falls back on HTTP 400 from json_schema -> json_object -> plain prompt", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn<FetchLike>(async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(parsedBody);

      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: "response_format type json_schema is not supported" } }),
          { status: 400 },
        );
      }
      if (bodies.length === 2) {
        return new Response(
          JSON.stringify({ error: { message: "response_format json_object is invalid" } }),
          { status: 400 },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '```json\n{"title":"Fallback OK","category":"sellside_cn"}\n```' } }],
        }),
        { status: 200 },
      );
    });

    const provider = new OpenAIProvider({ config: BASE_CONFIG, fetchImpl: fetchMock });
    const res = await provider.extractMetadata({
      systemPrompt: "sys",
      userPrompt: "user",
      jsonSchema: SAMPLE_SCHEMA,
    });

    expect(res.parsed).toEqual({ title: "Fallback OK", category: "sellside_cn" });
    expect(bodies).toHaveLength(3);
    expect((bodies[0]!["response_format"] as { type: string }).type).toBe("json_schema");
    expect(bodies[1]!["response_format"]).toEqual({ type: "json_object" });
    expect("response_format" in bodies[2]!).toBe(false);
  });

  it("parses Retry-After on HTTP 429 into ProviderHttpError.retryAfterMs", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
        status: 429,
        headers: { "Retry-After": "12" },
      }),
    );

    const provider = new OpenAIProvider({ config: BASE_CONFIG, fetchImpl: fetchMock });
    let caught: unknown;
    try {
      await provider.extractMetadata({
        systemPrompt: "sys",
        userPrompt: "user",
        jsonSchema: SAMPLE_SCHEMA,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ProviderHttpError);
    const err = caught as ProviderHttpError;
    expect(err.status).toBe(429);
    expect(err.retryAfterMs).toBe(12000);
    expect(err.message).toContain("Rate limit exceeded");
  });

  it("tests connection via /models and falls back to /chat/completions on 404/405", async () => {
    const okModelsFetch = vi.fn<FetchLike>(async () => new Response('{"data":[]}', { status: 200 }));
    const provider1 = new OpenAIProvider({ config: BASE_CONFIG, fetchImpl: okModelsFetch });
    const res1 = await provider1.testConnection();
    expect(res1.ok).toBe(true);
    expect(okModelsFetch.mock.calls[0]![0]).toBe("https://api.example.com/v1/models");

    const fallbackFetch = vi.fn<FetchLike>(async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), {
        status: 200,
      });
    });
    const provider2 = new OpenAIProvider({ config: BASE_CONFIG, fetchImpl: fallbackFetch });
    const res2 = await provider2.testConnection();
    expect(res2.ok).toBe(true);
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
    expect(fallbackFetch.mock.calls[1]![0]).toBe("https://api.example.com/v1/chat/completions");
  });
});

describe("providerFactory", () => {
  it("allows local Ollama without apiKey and warns on cloud URL without apiKey", () => {
    const baseSettings: PluginSettings = {
      autoEnabled: true,
      settleDelayMs: 3000,
      excludedCollectionKeys: "",
      forcedCollectionKeys: "",
      recognitionMode: "text-first-vlm-fallback",
      confidenceThreshold: 0.72,
      textProviderType: "openai-compatible",
      textBaseUrl: "http://127.0.0.1:11434/v1",
      textModel: "qwen2.5:14b",
      textApiKey: "",
      vlmSameAsText: false,
      vlmProviderType: "openai-compatible",
      vlmBaseUrl: "https://api.openai.com/v1",
      vlmModel: "gpt-4o",
      vlmApiKey: "",
      autoExtractAbstract: true,
      autoNormalizeEntities: true,
      autoTaggingEnabled: true,
      titleRulesJson: "[]",
      renameMode: "off",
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
    };

    const resolved = resolveProviders(baseSettings);
    expect(resolved.textProvider?.type).toBe("openai-compatible");
    expect(resolved.vlmProvider?.type).toBe("openai-compatible");
    expect(resolved.diagnostics).toHaveLength(1);
    expect(resolved.diagnostics[0]).toMatch(/Warning: vlm cloud endpoint/i);

    expect(() =>
      createProvider({ type: "openai-compatible", baseUrl: "", apiKey: "", model: "x" }),
    ).toThrow(/baseUrl/i);
  });
});
