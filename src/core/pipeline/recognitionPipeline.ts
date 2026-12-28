import { parseReportFilename } from "../extractors/filenameParser";
import { slicePdfFirstPages } from "../extractors/pdfSlicer";
import { analyzeTextHeuristics } from "../extractors/textHeuristics";
import { isAbortError, isRateLimitError } from "../llm/openaiProvider";
import { buildReportPrompts } from "../llm/promptBuilder";
import { resolveProviders } from "../llm/providerFactory";
import { applyTitleRules, parseTitleRules } from "../normalizer/titleRules";
import { isLockedInExtra } from "../schema/extraCodec";
import {
  buildDynamicReportJsonSchema,
  resolveCategoryTemplates,
} from "../schema/categoryTemplates";
import { shouldTriggerVlmFallback, validateRawExtraction } from "../schema/validator";
import type {
  FetchLike,
  L1Hints,
  LLMProvider,
  PdfVisualInput,
  PipelineEvent,
  PluginSettings,
  RecognitionInput,
  RecognitionMethod,
  RecognitionResult,
  ReportMetadata,
} from "../types";

function parseKeyList(raw: string): Set<string> {
  const keys = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set(keys);
}

function stripPdfExtension(filename: string): string {
  return filename.replace(/\.pdf$/i, "").trim() || filename;
}

function buildFallbackFailedMetadata(
  input: RecognitionInput,
  l1Hints: L1Hints | undefined,
  errorMessage: string,
): ReportMetadata {
  const fh = l1Hints?.filenameHints;
  const fallbackTitle = fh?.title?.trim() || input.existingTitle?.trim() || stripPdfExtension(input.filename);
  const fallbackShortTitle =
    fh?.shortTitle?.trim() ||
    (fallbackTitle.length > 30 ? fallbackTitle.slice(0, 30) : fallbackTitle);

  return {
    schemaVersion: 1,
    category: fh?.category ?? "sellside_cn",
    subtype: fh?.subtype ?? "company_update",
    title: fallbackTitle,
    shortTitle: fallbackShortTitle,
    authors: fh?.authors ?? [],
    institution: fh?.institution ?? "",
    date: fh?.date ?? "",
    pages: l1Hints?.pageCount ?? input.pageCount,
    language: fh?.language ?? "zh-CN",
    abstractNote: "",
    entity: fh?.entity,
    ticker: fh?.ticker,
    market: fh?.market,
    sector: fh?.sector,
    rating: fh?.rating,
    targetPrice: fh?.targetPrice,
    period: fh?.period,
    confidence: 0,
    method: "heuristic-only",
    status: "failed",
    fileHash: input.fileHash,
    diagnostics: [errorMessage],
  };
}

function scoreCompleteness(meta: ReportMetadata): number {
  let score = 0;
  if (meta.title.trim()) score += 2;
  if (meta.institution.trim()) score += 2;
  if (meta.date.trim()) score += 1.5;
  if (meta.authors.length > 0) score += 1;
  if (meta.abstractNote.trim()) score += 1;
  if (meta.entity?.trim()) score += 0.5;
  if (meta.sector?.trim()) score += 0.5;
  if (meta.ticker?.trim()) score += 0.5;
  if (meta.rating?.trim()) score += 0.5;
  if (meta.customFields) {
    for (const val of Object.values(meta.customFields)) {
      if (val.trim()) score += 0.4;
    }
  }
  if (meta.status === "ok") score += 1;
  return score + meta.confidence * 2;
}

function selectBetterResult(primary: ReportMetadata, vlm: ReportMetadata): ReportMetadata {
  return scoreCompleteness(vlm) >= scoreCompleteness(primary) ? vlm : primary;
}

function getModelNameForStage(stage: "text" | "vlm", settings: PluginSettings): string {
  if (stage === "vlm" && !settings.vlmSameAsText) {
    return settings.vlmModel;
  }
  return settings.textModel;
}

export class RecognitionPipeline {
  private readonly fetchImpl?: FetchLike;

  constructor(options?: { fetchImpl?: FetchLike }) {
    this.fetchImpl = options?.fetchImpl;
  }

  async recognize(
    input: RecognitionInput,
    settings: PluginSettings,
    options?: {
      signal?: AbortSignal;
      onEvent?: (ev: PipelineEvent) => void;
    },
  ): Promise<RecognitionResult> {
    const emit = (ev: PipelineEvent) => {
      options?.onEvent?.(ev);
    };

    const throwIfAborted = () => {
      if (options?.signal?.aborted) {
        throw options.signal.reason instanceof Error
          ? options.signal.reason
          : new DOMException("Recognition aborted", "AbortError");
      }
    };

    throwIfAborted();
    emit({ type: "started", itemKey: input.itemKey, filename: input.filename });

    const excludedKeys = parseKeyList(settings.excludedCollectionKeys);
    const forcedKeys = parseKeyList(settings.forcedCollectionKeys);
    const itemCollections = input.collectionKeys ?? [];

    if (itemCollections.some((key) => excludedKeys.has(key))) {
      const result: RecognitionResult = {
        outcome: "skipped_excluded",
        reason: "Item belongs to an excluded collection.",
      };
      emit({ type: "completed", itemKey: input.itemKey, result });
      return result;
    }

    if (!input.forceReport && input.existingExtra && isLockedInExtra(input.existingExtra)) {
      const result: RecognitionResult = {
        outcome: "skipped_locked",
        reason: "Item metadata is locked (Report-Status: locked).",
      };
      emit({ type: "completed", itemKey: input.itemKey, result });
      return result;
    }

    let l1Hints: L1Hints | undefined;
    const warnings: string[] = [];

    try {
      const filenameHints = parseReportFilename(input.filename);
      const rawL1 = analyzeTextHeuristics({
        filename: input.filename,
        textSnippet: input.extractedText ?? "",
        pageCount: input.pageCount,
        customInstitutionAliasesJson: settings.customInstitutionAliasesJson,
      });
      l1Hints = {
        ...rawL1,
        filenameHints: {
          ...filenameHints,
          ...rawL1.filenameHints,
        },
      };

      emit({ type: "l1-completed", itemKey: input.itemKey, hints: l1Hints });
      throwIfAborted();

      const inForcedCollection = itemCollections.some((key) => forcedKeys.has(key));
      if (!input.forceReport && !inForcedCollection && l1Hints.isLikelyAcademic) {
        const result: RecognitionResult = {
          outcome: "skipped_academic",
          l1Hints,
          reason: `Likely academic paper (${l1Hints.detectedAcademicIds.join(", ") || "academic cues"})`,
        };
        emit({ type: "completed", itemKey: input.itemKey, result });
        return result;
      }

      const { textProvider, vlmProvider, diagnostics } = resolveProviders(settings, this.fetchImpl);
      warnings.push(...diagnostics);

      const templates = resolveCategoryTemplates(settings.customCategoryTemplatesJson);
      const dynamicJsonSchema = buildDynamicReportJsonSchema(templates);
      const effectiveMode = input.forceVlm ? "multimodal-always" : settings.recognitionMode;

      const prepareVisual = async (
        provider: LLMProvider,
      ): Promise<{ visual?: PdfVisualInput; totalPageCount?: number }> => {
        throwIfAborted();
        if (provider.type === "gemini") {
          if (input.pdfBytes && input.pdfBytes.byteLength > 0) {
            const sliced = await slicePdfFirstPages(input.pdfBytes, 2);
            if (sliced) {
              return {
                visual: {
                  kind: "pdf-slice",
                  mimeType: "application/pdf",
                  base64Data: sliced.base64Data,
                  pageCount: sliced.slicedPageCount,
                },
                totalPageCount: sliced.totalPageCount,
              };
            }
          }
          if (input.renderPages) {
            const images = await input.renderPages(2);
            if (images.length > 0) {
              return { visual: { kind: "images", images } };
            }
          }
          return {};
        }

        if (input.renderPages) {
          const images = await input.renderPages(2);
          if (images.length > 0) {
            return { visual: { kind: "images", images } };
          }
        }
        return {};
      };

      let discoveredPageCount = l1Hints.pageCount ?? input.pageCount;

      const runStage = async (
        stage: "text" | "vlm",
        provider: LLMProvider,
        visual?: PdfVisualInput,
      ): Promise<{ metadata: ReportMetadata; rawText: string }> => {
        throwIfAborted();
        const prompts = buildReportPrompts({
          filename: input.filename,
          l1Hints: l1Hints!,
          isVisual: Boolean(visual),
          templates,
          targetCategory: input.targetCategory,
          memoryNotes: input.memoryNotes,
        });
        emit({
          type: "llm-request",
          itemKey: input.itemKey,
          stage,
          provider: provider.type,
          model: getModelNameForStage(stage, settings),
        });
        const response = await provider.extractMetadata({
          systemPrompt: prompts.systemPrompt,
          userPrompt: prompts.userPrompt,
          jsonSchema: dynamicJsonSchema,
          visual,
          signal: options?.signal,
        });

        const method: RecognitionMethod =
          stage === "text"
            ? "text-llm"
            : visual?.kind === "pdf-slice"
              ? "vlm-pdf"
              : "vlm-image";

        const metadata = validateRawExtraction(response.parsed, l1Hints!, {
          confidenceThreshold: settings.confidenceThreshold,
          method,
          autoNormalize: settings.autoNormalizeEntities,
          customInstitutionAliasesJson: settings.customInstitutionAliasesJson,
          customSectorAliasesJson: settings.customSectorAliasesJson,
          templates,
          targetCategory: input.targetCategory,
        });

        return {
          metadata,
          rawText: response.rawText,
        };
      };

      let finalMetadata: ReportMetadata;
      let finalRawText = "";

      if (effectiveMode === "text-only") {
        if (!textProvider) {
          throw new Error("No text LLM provider is configured.");
        }
        const stageRes = await runStage("text", textProvider);
        finalMetadata = stageRes.metadata;
        finalRawText = stageRes.rawText;
      } else if (effectiveMode === "multimodal-always") {
        if (!vlmProvider) {
          throw new Error("No VLM provider is configured for multimodal recognition.");
        }
        const prepared = await prepareVisual(vlmProvider);
        if (prepared.totalPageCount && discoveredPageCount === undefined) {
          discoveredPageCount = prepared.totalPageCount;
        }
        if (!prepared.visual) {
          if (l1Hints.textQuality.charCount === 0) {
            throw new Error("Visual input unavailable and extracted text is empty.");
          }
          warnings.push("Visual input unavailable; ran VLM provider with text prompt only.");
        }
        const stageRes = await runStage("vlm", vlmProvider, prepared.visual);
        finalMetadata = stageRes.metadata;
        finalRawText = stageRes.rawText;
      } else {
        // text-first-vlm-fallback
        if (l1Hints.textQuality.isSparseOrScanned) {
          if (vlmProvider) {
            const prepared = await prepareVisual(vlmProvider);
            if (prepared.totalPageCount && discoveredPageCount === undefined) {
              discoveredPageCount = prepared.totalPageCount;
            }
            if (prepared.visual) {
              emit({
                type: "vlm-fallback",
                itemKey: input.itemKey,
                reason: "Extracted text is sparse or scanned.",
              });
              const stageRes = await runStage("vlm", vlmProvider, prepared.visual);
              finalMetadata = stageRes.metadata;
              finalRawText = stageRes.rawText;
            } else if (textProvider) {
              warnings.push("Text is sparse/scanned and visual input is unavailable; used text provider.");
              const stageRes = await runStage("text", textProvider);
              finalMetadata = stageRes.metadata;
              finalRawText = stageRes.rawText;
            } else {
              throw new Error("Text is sparse/scanned, visual input unavailable, and no text provider configured.");
            }
          } else if (textProvider) {
            warnings.push("Text is sparse/scanned but no VLM provider is configured; used text provider.");
            const stageRes = await runStage("text", textProvider);
            finalMetadata = stageRes.metadata;
            finalRawText = stageRes.rawText;
          } else {
            throw new Error("No text or VLM provider is configured.");
          }
        } else {
          if (!textProvider) {
            if (!vlmProvider) {
              throw new Error("No text or VLM provider is configured.");
            }
            const prepared = await prepareVisual(vlmProvider);
            if (prepared.totalPageCount && discoveredPageCount === undefined) {
              discoveredPageCount = prepared.totalPageCount;
            }
            const stageRes = await runStage("vlm", vlmProvider, prepared.visual);
            finalMetadata = stageRes.metadata;
            finalRawText = stageRes.rawText;
          } else {
            const textStage = await runStage("text", textProvider);
            const fallbackCheck = shouldTriggerVlmFallback(
              textStage.metadata,
              l1Hints,
              settings.confidenceThreshold,
              templates,
            );

            if (fallbackCheck.trigger && vlmProvider) {
              const prepared = await prepareVisual(vlmProvider);
              if (prepared.totalPageCount && discoveredPageCount === undefined) {
                discoveredPageCount = prepared.totalPageCount;
              }
              if (prepared.visual) {
                emit({
                  type: "vlm-fallback",
                  itemKey: input.itemKey,
                  reason: fallbackCheck.reason ?? "Low confidence or incomplete text extraction.",
                });
                try {
                  const vlmStage = await runStage("vlm", vlmProvider, prepared.visual);
                  const chosen = selectBetterResult(textStage.metadata, vlmStage.metadata);
                  finalMetadata = chosen;
                  finalRawText = chosen === vlmStage.metadata ? vlmStage.rawText : textStage.rawText;
                } catch (vlmErr) {
                  if (isAbortError(vlmErr) || options?.signal?.aborted || isRateLimitError(vlmErr)) {
                    throw vlmErr;
                  }
                  const msg = vlmErr instanceof Error ? vlmErr.message : String(vlmErr);
                  warnings.push(`VLM fallback failed (${msg}); retained text extraction result.`);
                  finalMetadata = textStage.metadata;
                  finalRawText = textStage.rawText;
                }
              } else {
                warnings.push("VLM fallback triggered, but visual input could not be prepared.");
                finalMetadata = textStage.metadata;
                finalRawText = textStage.rawText;
              }
            } else {
              finalMetadata = textStage.metadata;
              finalRawText = textStage.rawText;
            }
          }
        }
      }

      if (!settings.autoExtractAbstract) {
        finalMetadata = { ...finalMetadata, abstractNote: "" };
      }

      if (finalMetadata.pages === undefined && discoveredPageCount !== undefined) {
        finalMetadata = { ...finalMetadata, pages: discoveredPageCount };
      }
      if (input.fileHash && !finalMetadata.fileHash) {
        finalMetadata = { ...finalMetadata, fileHash: input.fileHash };
      }

      const { rules, error } = parseTitleRules(settings.titleRulesJson);
      if (error) warnings.push(`Invalid title rules: ${error}`);
      finalMetadata = applyTitleRules(finalMetadata, rules, settings.customInstitutionAliasesJson);

      const result: RecognitionResult = {
        outcome: "recognized",
        metadata: finalMetadata,
        l1Hints,
        ...(finalRawText ? { rawLlmResponse: finalRawText } : {}),
        warnings: warnings.length > 0 ? warnings : undefined,
      };
      emit({ type: "completed", itemKey: input.itemKey, result });
      return result;
    } catch (err) {
      if (isAbortError(err) || options?.signal?.aborted || isRateLimitError(err)) {
        throw err;
      }

      const errorMessage = err instanceof Error ? err.message : String(err);
      emit({ type: "failed", itemKey: input.itemKey, error: errorMessage });

      return {
        outcome: "failed",
        l1Hints,
        error: errorMessage,
        warnings: warnings.length > 0 ? warnings : undefined,
        metadata: buildFallbackFailedMetadata(input, l1Hints, errorMessage),
      };
    }
  }
}
