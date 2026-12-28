import type {
  FetchLike,
  LLMProvider,
  PdfVisualInput,
  ProviderEndpointConfig,
} from "../types";
import { extractJsonFromText } from "./jsonRepair";
import {
  ProviderHttpError,
  buildTimeoutSignal,
  extractErrorMessage,
  parseRetryAfterMs,
  safeReadText,
} from "./openaiProvider";

export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

const UNSUPPORTED_GEMINI_SCHEMA_KEYS = new Set([
  "$schema",
  "$id",
  "$defs",
  "definitions",
  "additionalProperties",
  "default",
  "examples",
  "title",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "const",
  "oneOf",
  "allOf",
]);

/**
 * Converts a standard JSON Schema object into a Gemini-compatible `responseSchema`
 * by stripping unsupported JSON Schema keywords and normalizing nullable types.
 */
export function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return sanitizeSchemaNode(schema);
}

function sanitizeSchemaNode(node: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED_GEMINI_SCHEMA_KEYS.has(key)) {
      continue;
    }

    if (key === "type" && Array.isArray(value)) {
      const nonNullTypes = value.filter((v): v is string => typeof v === "string" && v !== "null");
      if (nonNullTypes.length > 0) {
        out["type"] = nonNullTypes[0];
      }
      if (value.includes("null")) {
        out["nullable"] = true;
      }
      continue;
    }

    if (key === "properties" && isPlainObject(value)) {
      const cleanProps: Record<string, unknown> = {};
      for (const [propKey, propVal] of Object.entries(value)) {
        if (isPlainObject(propVal)) {
          cleanProps[propKey] = sanitizeSchemaNode(propVal);
        }
      }
      out["properties"] = cleanProps;
      continue;
    }

    if (key === "items" && isPlainObject(value)) {
      out["items"] = sanitizeSchemaNode(value);
      continue;
    }

    if (key === "anyOf" && Array.isArray(value)) {
      const nonNull = value.filter(
        (item): item is Record<string, unknown> => isPlainObject(item) && item["type"] !== "null",
      );
      const hasNull = value.some((item) => isPlainObject(item) && item["type"] === "null");
      if (nonNull.length === 1 && nonNull[0]) {
        const sanitized = sanitizeSchemaNode(nonNull[0]);
        Object.assign(out, sanitized);
        if (hasNull) out["nullable"] = true;
      }
      continue;
    }

    out[key] = value;
  }

  // Ensure `required` only references properties that actually exist in `properties`
  if (Array.isArray(out["required"]) && isPlainObject(out["properties"])) {
    const propKeys = new Set(Object.keys(out["properties"]));
    const filteredReq = out["required"].filter(
      (item): item is string => typeof item === "string" && propKeys.has(item),
    );
    if (filteredReq.length > 0) {
      out["required"] = filteredReq;
    } else {
      delete out["required"];
    }
  }

  return out;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function normalizeGeminiBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return trimmed || DEFAULT_GEMINI_BASE_URL;
}

function normalizeGeminiModel(model: string): string {
  return model.trim().replace(/^models\//, "");
}

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export class GeminiProvider implements LLMProvider {
  readonly type = "gemini" as const;
  private readonly config: ProviderEndpointConfig;
  private readonly fetchImpl: FetchLike;

  constructor(options: { config: ProviderEndpointConfig; fetchImpl?: FetchLike }) {
    this.config = options.config;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const key = this.config.apiKey.trim();
    if (key) {
      headers["x-goog-api-key"] = key;
    }
    return headers;
  }

  async extractMetadata(input: {
    systemPrompt: string;
    userPrompt: string;
    jsonSchema: Record<string, unknown>;
    visual?: PdfVisualInput;
    signal?: AbortSignal;
  }): Promise<{ rawText: string; parsed: unknown }> {
    const baseUrl = normalizeGeminiBaseUrl(this.config.baseUrl);
    const model = normalizeGeminiModel(this.config.model);
    if (!model) {
      throw new Error("Gemini provider requires a non-empty model name.");
    }

    const parts: GeminiPart[] = [{ text: input.userPrompt }];
    if (input.visual) {
      if (input.visual.kind === "pdf-slice") {
        parts.push({
          inlineData: {
            mimeType: "application/pdf",
            data: input.visual.base64Data,
          },
        });
      } else {
        for (const img of input.visual.images) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType,
              data: img.base64Data,
            },
          });
        }
      }
    }

    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      systemInstruction: {
        parts: [{ text: input.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts,
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: toGeminiSchema(input.jsonSchema),
        temperature: 0.1,
      },
    };

    const { signal, cleanup } = buildTimeoutSignal(input.signal, this.config.timeoutMs);
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const bodyText = await safeReadText(res);
        const retryAfterMs = res.status === 429 ? parseRetryAfterMs(res.headers.get("retry-after")) : undefined;
        throw new ProviderHttpError(
          `Gemini request failed (${res.status}): ${extractErrorMessage(bodyText) || res.statusText}`,
          res.status,
          { retryAfterMs, bodyText },
        );
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string; thought?: boolean }>;
          };
          finishReason?: string;
        }>;
      };

      const candidateParts = payload.candidates?.[0]?.content?.parts;
      if (!Array.isArray(candidateParts) || candidateParts.length === 0) {
        const reason = payload.candidates?.[0]?.finishReason;
        throw new Error(
          `Gemini response contained no content parts${reason ? ` (finishReason: ${reason})` : ""}.`,
        );
      }

      const rawText = candidateParts
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text ?? "")
        .join("\n")
        .trim();

      const parsed = extractJsonFromText(rawText);
      return { rawText, parsed };
    } finally {
      cleanup();
    }
  }

  async testConnection(signal?: AbortSignal): Promise<{ ok: boolean; message: string }> {
    const baseUrl = normalizeGeminiBaseUrl(this.config.baseUrl);
    const model = normalizeGeminiModel(this.config.model);
    if (!model) {
      return { ok: false, message: "Missing Gemini model name." };
    }

    const { signal: combinedSignal, cleanup } = buildTimeoutSignal(signal, this.config.timeoutMs ?? 15000);
    try {
      const url = `${baseUrl}/models/${encodeURIComponent(model)}`;
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: this.buildHeaders(),
        signal: combinedSignal,
      });

      if (res.ok) {
        return { ok: true, message: `Connected to Gemini (${model})` };
      }

      const bodyText = await safeReadText(res);
      return {
        ok: false,
        message: `HTTP ${res.status}: ${extractErrorMessage(bodyText) || res.statusText}`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      cleanup();
    }
  }
}
