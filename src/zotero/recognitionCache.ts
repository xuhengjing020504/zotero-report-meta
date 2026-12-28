import { resolveCategoryTemplates } from "../core/schema/categoryTemplates";
import type { MemoryNoteRecord, PluginSettings } from "../core/types";
import { computeSha256Hex } from "./pdfExtractor";

// Bump when an extraction prompt or the PDF sampling strategy changes.
const EXTRACTION_VERSION = 1;

export async function recognitionCacheKey(
  attachment: Pick<Zotero.Item, "libraryID" | "key">,
  settings: PluginSettings,
  notes: MemoryNoteRecord[] = [],
): Promise<string> {
  const text = [settings.textProviderType, settings.textBaseUrl, settings.textModel];
  const vlm = settings.vlmSameAsText ? text : [settings.vlmProviderType, settings.vlmBaseUrl, settings.vlmModel];
  // Exclude API keys and local display choices. The PDF hash is checked separately.
  const profile = JSON.stringify({
    version: EXTRACTION_VERSION,
    library: attachment.libraryID,
    attachment: attachment.key,
    mode: settings.recognitionMode,
    text: settings.recognitionMode === "multimodal-always" ? undefined : text,
    vlm: settings.recognitionMode === "text-only" ? undefined : vlm,
    threshold: settings.confidenceThreshold,
    templates: resolveCategoryTemplates(settings.customCategoryTemplatesJson),
    notes: notes.map(({ scope, scopeKey, ruleText }) => [scope, scopeKey, ruleText]),
  });
  return computeSha256Hex(new TextEncoder().encode(profile));
}
