import type {
  FetchLike,
  LLMProvider,
  PluginSettings,
  ProviderEndpointConfig,
} from "../types";
import { DEFAULT_GEMINI_BASE_URL, GeminiProvider } from "./geminiProvider";
import { OpenAIProvider } from "./openaiProvider";

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isLocalEndpointUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "0.0.0.0";
  } catch {
    return false;
  }
}

export function createProvider(config: ProviderEndpointConfig, fetchImpl?: FetchLike): LLMProvider {
  const model = config.model.trim();
  if (!model) {
    throw new Error(`Provider (${config.type}) requires a non-empty model name.`);
  }

  if (config.type === "gemini") {
    const baseUrl = config.baseUrl.trim() || DEFAULT_GEMINI_BASE_URL;
    if (!isValidHttpUrl(baseUrl)) {
      throw new Error(`Invalid Gemini baseUrl: "${config.baseUrl}"`);
    }
    return new GeminiProvider({
      config: { ...config, baseUrl, model },
      fetchImpl,
    });
  }

  const baseUrl = config.baseUrl.trim();
  if (!baseUrl || !isValidHttpUrl(baseUrl)) {
    throw new Error(`Invalid OpenAI-compatible baseUrl: "${config.baseUrl}"`);
  }

  return new OpenAIProvider({
    config: { ...config, baseUrl, model },
    fetchImpl,
  });
}

function resolveSingleEndpoint(
  label: "text" | "vlm",
  config: ProviderEndpointConfig,
  diagnostics: string[],
  fetchImpl?: FetchLike,
): LLMProvider | undefined {
  const model = config.model.trim();
  const baseUrl =
    config.type === "gemini"
      ? config.baseUrl.trim() || DEFAULT_GEMINI_BASE_URL
      : config.baseUrl.trim();

  if (!model) {
    diagnostics.push(`${label} provider skipped: model is empty.`);
    return undefined;
  }
  if (!baseUrl || !isValidHttpUrl(baseUrl)) {
    diagnostics.push(`${label} provider skipped: invalid or empty baseUrl ("${config.baseUrl}").`);
    return undefined;
  }

  if (!config.apiKey.trim() && !isLocalEndpointUrl(baseUrl)) {
    diagnostics.push(
      `Warning: ${label} cloud endpoint (${baseUrl}) has no API key configured.`,
    );
  }

  return createProvider({ ...config, baseUrl, model }, fetchImpl);
}

export function resolveProviders(
  settings: PluginSettings,
  fetchImpl?: FetchLike,
): {
  textProvider?: LLMProvider;
  vlmProvider?: LLMProvider;
  diagnostics: string[];
} {
  const diagnostics: string[] = [];

  const textProvider = resolveSingleEndpoint(
    "text",
    {
      type: settings.textProviderType,
      baseUrl: settings.textBaseUrl,
      apiKey: settings.textApiKey,
      model: settings.textModel,
    },
    diagnostics,
    fetchImpl,
  );

  let vlmProvider: LLMProvider | undefined;
  if (settings.vlmSameAsText) {
    vlmProvider = textProvider;
  } else {
    vlmProvider = resolveSingleEndpoint(
      "vlm",
      {
        type: settings.vlmProviderType,
        baseUrl: settings.vlmBaseUrl,
        apiKey: settings.vlmApiKey,
        model: settings.vlmModel,
      },
      diagnostics,
      fetchImpl,
    );
  }

  return {
    textProvider,
    vlmProvider,
    diagnostics,
  };
}
