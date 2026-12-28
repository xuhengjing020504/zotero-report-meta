import type {
  FetchLike,
  LLMProvider,
  PdfVisualInput,
  ProviderEndpointConfig,
} from "../types";
import { extractJsonFromText } from "./jsonRepair";

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly bodyText: string;

  constructor(
    message: string,
    status: number,
    options?: { retryAfterMs?: number; bodyText?: string },
  ) {
    super(message);
    this.name = "ProviderHttpError";
    this.status = status;
    this.retryAfterMs = options?.retryAfterMs;
    this.bodyText = options?.bodyText ?? "";
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { name?: unknown }).name === "AbortError";
}

export function isRateLimitError(err: unknown): boolean {
  if (err instanceof ProviderHttpError && err.status === 429) return true;
  return Boolean(err && typeof err === "object" && (err as { status?: unknown }).status === 429);
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }

  return undefined;
}

export function buildTimeoutSignal(
  callerSignal?: AbortSignal,
  timeoutMs?: number,
): { signal: AbortSignal | undefined; cleanup: () => void } {
  if (!callerSignal && (!timeoutMs || timeoutMs <= 0)) {
    return { signal: undefined, cleanup: () => {} };
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason ?? new DOMException("Aborted", "AbortError"));
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
      return { signal: controller.signal, cleanup: () => {} };
    }
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  if (timeoutMs && timeoutMs > 0) {
    timer = setTimeout(() => {
      controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError"));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    },
  };
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function isResponseFormatUnsupported400(status: number, bodyText: string, mode: "json_schema" | "json_object"): boolean {
  if (status !== 400) return false;
  const lower = bodyText.toLowerCase();
  if (!lower) return true;
  if (mode === "json_schema") {
    return (
      lower.includes("json_schema") ||
      lower.includes("response_format") ||
      lower.includes("schema") ||
      lower.includes("structured") ||
      lower.includes("unsupported") ||
      lower.includes("not supported") ||
      lower.includes("invalid")
    );
  }
  return (
    lower.includes("response_format") ||
    lower.includes("json_object") ||
    lower.includes("unsupported") ||
    lower.includes("not supported") ||
    lower.includes("invalid")
  );
}

type OpenAIMessageContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string; detail?: "high" | "low" | "auto" } }
    >;

export class OpenAIProvider implements LLMProvider {
  readonly type = "openai-compatible" as const;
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
      headers["Authorization"] = `Bearer ${key}`;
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
    const baseUrl = normalizeBaseUrl(this.config.baseUrl);
    if (!baseUrl) {
      throw new Error("OpenAI-compatible provider requires a non-empty baseUrl.");
    }

    const userContent = this.buildUserContent(input.userPrompt, input.visual);
    const messages = [
      { role: "system", content: input.systemPrompt },
      { role: "user", content: userContent },
    ];

    const attempts: Array<{
      mode: "json_schema" | "json_object" | "none";
      responseFormat?: unknown;
    }> = [
      {
        mode: "json_schema",
        responseFormat: {
          type: "json_schema",
          json_schema: {
            name: "report_metadata",
            schema: input.jsonSchema,
            strict: false,
          },
        },
      },
      {
        mode: "json_object",
        responseFormat: { type: "json_object" },
      },
      {
        mode: "none",
      },
    ];

    const url = `${baseUrl}/chat/completions`;
    let lastError: unknown;

    for (let i = 0; i < attempts.length; i += 1) {
      const attempt = attempts[i];
      if (!attempt) continue;

      const body: Record<string, unknown> = {
        model: this.config.model,
        messages,
        temperature: 0.1,
      };
      if (attempt.responseFormat !== undefined) {
        body["response_format"] = attempt.responseFormat;
      }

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

          if (
            attempt.mode !== "none" &&
            isResponseFormatUnsupported400(res.status, bodyText, attempt.mode)
          ) {
            lastError = new ProviderHttpError(
              `OpenAI-compatible request failed (${res.status}): ${extractErrorMessage(bodyText) || res.statusText}`,
              res.status,
              { retryAfterMs, bodyText },
            );
            continue;
          }

          throw new ProviderHttpError(
            `OpenAI-compatible request failed (${res.status}): ${extractErrorMessage(bodyText) || res.statusText}`,
            res.status,
            { retryAfterMs, bodyText },
          );
        }

        const payload = (await res.json()) as {
          choices?: Array<{
            message?: {
              content?: string | Array<{ type?: string; text?: string }>;
            };
          }>;
        };

        const rawText = extractOpenAIMessageText(payload);
        const parsed = extractJsonFromText(rawText);
        return { rawText, parsed };
      } finally {
        cleanup();
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("OpenAI-compatible request failed after response_format fallbacks.");
  }

  async testConnection(signal?: AbortSignal): Promise<{ ok: boolean; message: string }> {
    const baseUrl = normalizeBaseUrl(this.config.baseUrl);
    if (!baseUrl) {
      return { ok: false, message: "Missing baseUrl." };
    }
    if (!this.config.model.trim()) {
      return { ok: false, message: "Missing model." };
    }

    const { signal: combinedSignal, cleanup } = buildTimeoutSignal(signal, this.config.timeoutMs ?? 15000);
    try {
      const modelsRes = await this.fetchImpl(`${baseUrl}/models`, {
        method: "GET",
        headers: this.buildHeaders(),
        signal: combinedSignal,
      });

      if (modelsRes.ok) {
        return { ok: true, message: `Connected to ${baseUrl} (model: ${this.config.model})` };
      }

      if (modelsRes.status === 404 || modelsRes.status === 405) {
        const chatRes = await this.fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: this.buildHeaders(),
          body: JSON.stringify({
            model: this.config.model,
            messages: [{ role: "user", content: "Reply OK" }],
            max_tokens: 5,
          }),
          signal: combinedSignal,
        });
        if (chatRes.ok) {
          return { ok: true, message: `Connected via chat completions (${this.config.model})` };
        }
        const chatErr = await safeReadText(chatRes);
        return {
          ok: false,
          message: `HTTP ${chatRes.status}: ${extractErrorMessage(chatErr) || chatRes.statusText}`,
        };
      }

      const bodyText = await safeReadText(modelsRes);
      return {
        ok: false,
        message: `HTTP ${modelsRes.status}: ${extractErrorMessage(bodyText) || modelsRes.statusText}`,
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

  private buildUserContent(userPrompt: string, visual?: PdfVisualInput): OpenAIMessageContent {
    if (!visual) {
      return userPrompt;
    }
    if (visual.kind === "pdf-slice") {
      throw new Error(
        "OpenAI-compatible provider does not support raw PDF slices; provide rendered page images.",
      );
    }
    if (visual.images.length === 0) {
      return userPrompt;
    }

    return [
      { type: "text", text: userPrompt },
      ...visual.images.map((img) => ({
        type: "image_url" as const,
        image_url: {
          url: `data:${img.mimeType};base64,${img.base64Data}`,
          detail: "high" as const,
        },
      })),
    ];
  }
}

function extractOpenAIMessageText(payload: {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
}): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n")
      .trim();
  }
  throw new Error("OpenAI-compatible response did not contain choices[0].message.content.");
}

export async function safeReadText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

export function extractErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: unknown } | string; message?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error.message === "string") return parsed.error.message;
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // non-JSON error body
  }
  return trimmed.length > 300 ? `${trimmed.slice(0, 300)}...` : trimmed;
}
