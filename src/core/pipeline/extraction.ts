import { extractJsonFromText } from "../llm/jsonRepair";
import { resolveCategoryTemplates } from "../schema/categoryTemplates";
import { validateRawExtraction } from "../schema/validator";
import type {
  ExtractionMemoryRecord, L1Hints, PluginSettings, RecognitionMethod, ReportCategory, ReportMetadata,
} from "../types";

export function normalizeExtraction(
  raw: unknown,
  hints: L1Hints,
  settings: PluginSettings,
  method: RecognitionMethod,
  targetCategory?: ReportCategory,
  templates = resolveCategoryTemplates(settings.customCategoryTemplatesJson),
): ReportMetadata {
  return validateRawExtraction(raw, hints, {
    confidenceThreshold: settings.confidenceThreshold,
    method,
    autoNormalize: settings.autoNormalizeEntities,
    customInstitutionAliasesJson: settings.customInstitutionAliasesJson,
    customSectorAliasesJson: settings.customSectorAliasesJson,
    templates,
    targetCategory,
  });
}

// Both providers store their original response and use the same JSON repair path.
// Legacy 0.1.x rows can be replayed explicitly, but never suppress a model call automatically.
export function replayExtraction(
  record: ExtractionMemoryRecord,
  settings: PluginSettings,
): ReportMetadata {
  const raw = extractJsonFromText(record.rawLlmJson);
  const hints = JSON.parse(record.l1HintsJson) as L1Hints;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.keys(raw).length
      || typeof hints?.textSnippet !== "string" || !hints.filenameHints
      || ![hints.detectedDates, hints.detectedInstitutions, hints.detectedTickers,
        hints.detectedRatings, hints.detectedCertNos].every(Array.isArray)) {
    throw new Error("Incomplete extraction record");
  }
  const result = normalizeExtraction(raw, hints, settings, record.method, record.category);
  if (!result.title) throw new Error("Cached extraction has no title");
  return result;
}
