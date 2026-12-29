import { resolveProviders } from "../core/llm/providerFactory";
import {
  approveTemplateProposal,
  rejectTemplateProposal,
  rollbackTemplateVersion,
  runSchemaEvolutionReview,
} from "../core/memory/schemaArchitect";
import { RecognitionPipeline } from "../core/pipeline/recognitionPipeline";
import { RecognitionQueue } from "../core/pipeline/recognitionQueue";
import { parseExtraReportFields } from "../core/schema/extraCodec";
import type {
  CategoryTemplate,
  FetchLike,
  MemoryNoteRecord,
  MemoryRepository,
  PipelineEvent,
  PluginSettings,
  QueueProgress,
  RecognitionInput,
  RecognitionResult,
  ReportMetadata,
  ReportCategory,
  TemplateProposalRecord,
  TemplateProposalStatus,
  TemplateVersionRecord,
} from "../core/types";
import { ReportItemWriter } from "./itemWriter";
import { hasChanges, isCurrent, writeNamingPlan, type NamingAction, type NamingPlan, type ReviewNaming } from "./namingBatch";
import { showNamingPreview } from "./ui/namingPreview";
import { recognitionCacheKey } from "./recognitionCache";
import { replayExtraction } from "../core/pipeline/extraction";
import { extractAttachmentPdfData } from "./pdfExtractor";
import { renderAttachmentPagesToImages } from "./pdfRenderer";
import type { MemoryMirrorWriter } from "./storage/memoryMirrorFs";
import { parseCollectionKeyList } from "./storage/prefs";
import { ProgressController } from "./ui/progress";

export interface RecognitionControllerDeps {
  getSettings: () => PluginSettings;
  itemWriter?: ReportItemWriter;
  reviewNaming?: ReviewNaming;
  progress?: ProgressController;
  memoryRepo?: MemoryRepository;
  mirrorWriter?: MemoryMirrorWriter;
  fetchImpl?: FetchLike;
  extractPdfData?: typeof extractAttachmentPdfData;
  renderPages?: typeof renderAttachmentPagesToImages;
  getItemsByIds?: (ids: number[]) => Promise<Zotero.Item[]>;
  getItemById?: (id: number) => Promise<Zotero.Item | false>;
  getCollectionKeyById?: (collectionID: number) => string | undefined;
  logError?: (error: Error) => void;
}

export interface RecognizeItemsOptions {
  forceReport?: boolean;
  forceVlm?: boolean;
  targetCategory?: ReportCategory;
  silent?: boolean;
}

export interface RecognizeCollectionOptions {
  onlyUnprocessed?: boolean;
  recursive?: boolean;
}

function defaultGetCollectionKeyById(collectionID: number): string | undefined {
  if (typeof Zotero === "undefined") return undefined;
  const col = Zotero.Collections.get(collectionID);
  return col && typeof col === "object" ? col.key : undefined;
}

function isUnprocessedStatus(status: string | undefined): boolean {
  return !status || status === "failed";
}

export class RecognitionController {
  readonly itemWriter: ReportItemWriter;
  private readonly getSettings: () => PluginSettings;
  private readonly progress: ProgressController;
  private readonly memoryRepo?: MemoryRepository;
  private readonly mirrorWriter?: MemoryMirrorWriter;
  private readonly fetchImpl?: FetchLike;
  private readonly extractPdfData: typeof extractAttachmentPdfData;
  private readonly renderPages: typeof renderAttachmentPagesToImages;
  private readonly getItemsByIds: (ids: number[]) => Promise<Zotero.Item[]>;
  private readonly getItemById: (id: number) => Promise<Zotero.Item | false>;
  private readonly getCollectionKeyById: (collectionID: number) => string | undefined;
  private readonly logError: (error: Error) => void;

  private activeQueue?: RecognitionQueue;
  private activeAbort?: AbortController;
  private activePromises = new Set<Promise<void>>();
  private readonly reviewNaming: ReviewNaming;
  private readonly lastBatch = new Map<number, NamingPlan[]>();
  private namingActive = false;

  constructor(deps: RecognitionControllerDeps) {
    this.getSettings = deps.getSettings;
    this.itemWriter = deps.itemWriter ?? new ReportItemWriter();
    this.reviewNaming = deps.reviewNaming ?? showNamingPreview;
    this.progress = deps.progress ?? new ProgressController();
    this.memoryRepo = deps.memoryRepo;
    this.mirrorWriter = deps.mirrorWriter;
    this.fetchImpl = deps.fetchImpl;
    this.extractPdfData = deps.extractPdfData ?? extractAttachmentPdfData;
    this.renderPages = deps.renderPages ?? renderAttachmentPagesToImages;
    this.getItemsByIds = deps.getItemsByIds ?? (ids => Zotero.Items.getAsync(ids));
    this.getItemById = deps.getItemById ?? (id => Zotero.Items.getAsync(id));
    this.getCollectionKeyById = deps.getCollectionKeyById ?? defaultGetCollectionKeyById;
    this.logError = deps.logError
      ?? (error => {
        if (typeof Zotero !== "undefined") Zotero.logError(error);
      });
  }

  async recognizeItems(
    items: Zotero.Item[],
    options: RecognizeItemsOptions = {},
  ): Promise<void> {
    const attachments = await this.resolvePdfAttachments(items);
    if (attachments.length === 0) return;

    await this.trackWork(this.executeBatch(attachments, options));
  }

  private async trackWork(run: Promise<void>): Promise<void> {
    this.activePromises.add(run);
    try {
      await run;
    } finally {
      this.activePromises.delete(run);
    }
  }

  async recognizeCollection(
    collection: Zotero.Collection,
    options: RecognizeCollectionOptions = {},
  ): Promise<void> {
    const attachments = await this.collectCollectionPdfAttachments(collection, options);
    if (attachments.length === 0) return;
    await this.recognizeItems(attachments, { silent: false });
  }

  async toggleLockForItems(items: Zotero.Item[]): Promise<void> {
    for (const item of items) {
      if (!item || item.deleted) continue;
      await this.itemWriter.toggleLock(item);
    }
  }

  applyNamingRules(items: Zotero.Item[], signal: AbortSignal, replay = false): Promise<void> {
    return this.runLocalBatch(items, signal, replay ? "replay" : "naming");
  }

  undoNamingRules(items: Zotero.Item[], signal: AbortSignal): Promise<void> {
    return this.runLocalBatch(items, signal, "undo");
  }

  private async runLocalBatch(items: Zotero.Item[], signal: AbortSignal, action: NamingAction): Promise<void> {
    if (signal.aborted || this.namingActive || !items.length) return;
    this.namingActive = true;
    try {
      await this.trackWork(this.applyNamingBatch(items, signal, action));
    } finally {
      this.namingActive = false;
    }
  }

  private async applyNamingBatch(items: Zotero.Item[], signal: AbortSignal, action: NamingAction): Promise<void> {
    const settings = this.getSettings();
    const counts = { changed: 0, unchanged: 0, failed: 0, skipped: 0 };
    const plans: NamingPlan[] = [];
    const library = items[0]!.libraryID;
    const history = this.lastBatch.get(library) ?? [];
    const failure = (error: unknown) => {
      counts.failed++;
      this.logError(error instanceof Error ? error : new Error(String(error)));
    };
    if (action === "undo") {
      for (const entry of history) {
        if (signal.aborted) return;
        try {
          if (await isCurrent(entry)) plans.push(entry);
          else counts.skipped++;
        } catch (error) {
          failure(error);
        }
      }
    } else {
      for (const attachment of await this.resolvePdfAttachments(items)) {
        if (signal.aborted) return;
        try {
          const source = action === "replay" ? await this.loadReplaySource(attachment, settings) : undefined;
          if (action === "replay" && !source) {
            counts.skipped++;
            continue;
          }
          const plan = await this.itemWriter.planSavedNamingRules(attachment, settings, source);
          if (!plan) counts.skipped++;
          else if (hasChanges(plan)) plans.push(plan);
          else counts.unchanged++;
        } catch (error) {
          failure(error);
        }
      }
    }
    if (signal.aborted) return;
    if (!plans.length) {
      this.progress.showNamingSummary(counts, action);
      return;
    }
    const selected = new Set(await this.reviewNaming({ action, plans, ...counts }, signal));
    if (signal.aborted || !selected.size) return;
    const started = new Set<number>();
    for (const plan of plans) {
      if (signal.aborted) return;
      if (!selected.has(plan)) continue;
      try {
        // The PDF can be replaced while the review window is open.
        if (plan.fingerprint) {
          const { fileHash } = await this.extractPdfData(plan.attachment, { fingerprintOnly: true });
          if (fileHash !== plan.fingerprint) {
            counts.skipped++;
            continue;
          }
        }
        if (signal.aborted) return;
        const { inverse, conflict, error } = await writeNamingPlan(plan, this.itemWriter.inFlightWrites);
        if (conflict) {
          counts.skipped++;
          continue;
        }
        if (action === "undo") {
          const i = history.indexOf(plan);
          if (inverse) history[i] = inverse; // Keep any remaining changes retryable.
          else history.splice(i, 1);
        } else if (inverse) {
          const id = plan.parent.libraryID;
          if (!started.has(id)) {
            this.lastBatch.set(id, []);
            started.add(id);
          }
          this.lastBatch.get(id)!.push(inverse);
        }
        if (error) failure(error);
        else if (inverse || action === "undo") counts.changed++;
        else counts.unchanged++;
      } catch (error) {
        failure(error);
      }
    }
    if (!signal.aborted) this.progress.showNamingSummary(counts, action);
  }

  private async loadReplaySource(
    attachment: Zotero.Item,
    settings: PluginSettings,
  ): Promise<ReportMetadata | undefined> {
    if (!settings.memoryEnabled || !this.memoryRepo || !attachment.parentItemID) return;
    const parent = await this.getItemById(attachment.parentItemID);
    if (!parent || parent.deleted) return;
    const extra = parseExtraReportFields(parent.getField("extra"));
    if (!extra.category || !extra.fileHash || extra.status === "locked" || extra.status === "failed") return;
    const record = await this.memoryRepo.getLatestExtractionForItem(parent.key);
    if (!record || record.fileSha256 !== extra.fileHash || record.status === "failed") return;
    // A PDF may have been replaced in place since the previous extraction.
    const { fileHash } = await this.extractPdfData(attachment, { fingerprintOnly: true });
    if (fileHash !== record.fileSha256) return;
    return replayExtraction(record, settings);
  }

  async testConnection(settings: PluginSettings): Promise<{ ok: boolean; message: string }> {
    const { textProvider, vlmProvider, diagnostics } = resolveProviders(settings, this.fetchImpl);
    const provider = textProvider ?? vlmProvider;
    if (!provider) {
      return {
        ok: false,
        message: diagnostics[0] ?? "No provider configured",
      };
    }

    const textResult = textProvider
      ? await textProvider.testConnection()
      : { ok: true, message: "" };
    if (!textResult.ok) return textResult;

    if (!settings.vlmSameAsText && vlmProvider && vlmProvider !== textProvider) {
      const vlmResult = await vlmProvider.testConnection();
      if (!vlmResult.ok) {
        return { ok: false, message: `VLM: ${vlmResult.message}` };
      }
      return {
        ok: true,
        message: [textResult.message, `VLM: ${vlmResult.message}`].filter(Boolean).join(" | "),
      };
    }

    return textResult;
  }

  cancelActive(): void {
    this.activeAbort?.abort();
    this.activeQueue?.cancelAll();
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([...this.activePromises]);
    if (this.activeQueue) {
      await this.activeQueue.waitForIdle();
    }
  }

  async runMemoryReflection(settings: PluginSettings): Promise<{
    notesUpserted: number;
    proposalsCreated: number;
    pendingProposals: TemplateProposalRecord[];
  }> {
    if (!this.memoryRepo) {
      throw new Error("Memory repository is unavailable.");
    }
    const { textProvider, vlmProvider, diagnostics } = resolveProviders(settings, this.fetchImpl);
    const provider = textProvider ?? vlmProvider;
    if (!provider) {
      throw new Error(diagnostics[0] ?? "No LLM provider configured for schema reflection.");
    }
    const result = await runSchemaEvolutionReview({
      provider,
      repo: this.memoryRepo,
      settings,
    });
    if (settings.memoryAutoMirrorEnabled && this.mirrorWriter) {
      await this.mirrorWriter.syncMirror(this.memoryRepo, settings);
    }
    return result;
  }

  async listProposals(status?: TemplateProposalStatus): Promise<TemplateProposalRecord[]> {
    if (!this.memoryRepo) return [];
    return await this.memoryRepo.listProposals(status);
  }

  async approveProposal(
    proposalId: number,
    settings: PluginSettings,
    updateSettings: (partial: Partial<PluginSettings>) => PluginSettings,
  ): Promise<{ proposal: TemplateProposalRecord | null; updatedTemplate?: CategoryTemplate }> {
    if (!this.memoryRepo) {
      return { proposal: null };
    }
    const res = await approveTemplateProposal(proposalId, this.memoryRepo, settings);
    const nextSettings = Object.keys(res.settingsPatch).length > 0
      ? updateSettings(res.settingsPatch)
      : settings;
    if (nextSettings.memoryAutoMirrorEnabled && this.mirrorWriter) {
      await this.mirrorWriter.syncMirror(this.memoryRepo, nextSettings);
    }
    return { proposal: res.proposal, updatedTemplate: res.updatedTemplate };
  }

  async rejectProposal(
    proposalId: number,
    settings: PluginSettings,
  ): Promise<TemplateProposalRecord | null> {
    if (!this.memoryRepo) return null;
    const rejected = await rejectTemplateProposal(proposalId, this.memoryRepo);
    if (settings.memoryAutoMirrorEnabled && this.mirrorWriter) {
      await this.mirrorWriter.syncMirror(this.memoryRepo, settings);
    }
    return rejected;
  }

  async getTemplateHistory(templateId: string): Promise<TemplateVersionRecord[]> {
    if (!this.memoryRepo) return [];
    return await this.memoryRepo.getTemplateHistory(templateId);
  }

  async rollbackTemplate(
    templateId: string,
    version: number,
    settings: PluginSettings,
    updateSettings: (partial: Partial<PluginSettings>) => PluginSettings,
  ): Promise<CategoryTemplate | undefined> {
    if (!this.memoryRepo) return undefined;
    const res = await rollbackTemplateVersion(templateId, version, this.memoryRepo, settings);
    const nextSettings = Object.keys(res.settingsPatch).length > 0
      ? updateSettings(res.settingsPatch)
      : settings;
    if (nextSettings.memoryAutoMirrorEnabled && this.mirrorWriter) {
      await this.mirrorWriter.syncMirror(this.memoryRepo, nextSettings);
    }
    return res.restored;
  }

  async recordSavedTemplateVersion(
    template: CategoryTemplate,
    settings: PluginSettings,
  ): Promise<void> {
    if (!this.memoryRepo || !settings.memoryEnabled) return;
    await this.memoryRepo.saveTemplateVersion({
      templateId: template.id,
      schemaJson: JSON.stringify(template),
      source: "user",
      createdAt: new Date().toISOString(),
      activate: true,
    });
    if (settings.memoryAutoMirrorEnabled && this.mirrorWriter) {
      await this.mirrorWriter.syncMirror(this.memoryRepo, settings);
    }
  }

  async exportMemoryMirror(
    settings: PluginSettings,
  ): Promise<{ dirsWritten: string[]; filesWritten: number }> {
    if (!this.memoryRepo || !this.mirrorWriter) {
      return { dirsWritten: [], filesWritten: 0 };
    }
    return await this.mirrorWriter.syncMirror(this.memoryRepo, settings);
  }

  private async executeBatch(
    attachments: Zotero.Item[],
    options: RecognizeItemsOptions,
  ): Promise<void> {
    const settings = this.getSettings();
    const pipeline = new RecognitionPipeline({ fetchImpl: this.fetchImpl });
    const abortController = new AbortController();
    this.activeAbort = abortController;

    let paused = false;
    const queue = new RecognitionQueue({
      maxConcurrency: settings.maxConcurrency,
      requestIntervalMs: settings.requestIntervalMs,
      onProgress: (progress: QueueProgress) => {
        if (!options.silent) {
          this.progress.updateFromQueue(progress);
        }
      },
      onRateLimited: info => {
        if (!options.silent) {
          this.progress.showRateLimitCountdown(info.itemKey, info.retryAfterMs, info.attempt);
        }
      },
      onTaskError: (task, error) => {
        this.logError(
          error instanceof Error
            ? error
            : new Error(`Recognition failed for ${task.title ?? task.itemKey}: ${String(error)}`),
        );
      },
    });
    this.activeQueue = queue;

    if (!options.silent) {
      this.progress.start(undefined, undefined, {
        onPauseToggle: () => {
          paused = !paused;
          if (paused) queue.pause();
          else queue.resume();
          return paused;
        },
        onCancel: () => {
          this.cancelActive();
        },
      });
    }

    try {
      const signalType = abortController.signal.constructor as typeof AbortSignal;
      const tasks = attachments.map(attachment => ({
        itemKey: attachment.key,
        title: attachment.attachmentFilename || attachment.getField?.("title") || attachment.key,
        run: async (taskSignal: AbortSignal): Promise<RecognitionResult> => {
          const combinedSignal = typeof signalType.any === "function"
            ? signalType.any([abortController.signal, taskSignal])
            : taskSignal;
          return await this.processAttachment(
            attachment,
            pipeline,
            settings,
            options,
            combinedSignal,
          );
        },
      }));

      queue.enqueue(tasks);
      await queue.waitForIdle();
      const summary = queue.getProgress();

      if (!options.silent) {
        this.progress.complete({
          succeeded: summary.succeeded,
          needsReview: summary.needsReview,
          skipped: summary.skipped,
          failed: summary.failed,
          cancelled: summary.cancelled || abortController.signal.aborted,
        });
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        const summary = queue.getProgress();
        if (!options.silent) {
          this.progress.complete({
            succeeded: summary.succeeded,
            needsReview: summary.needsReview,
            skipped: summary.skipped,
            failed: summary.failed,
            cancelled: true,
          });
        }
      } else {
        const message = error instanceof Error ? error.message : String(error);
        this.logError(error instanceof Error ? error : new Error(message));
        if (!options.silent) this.progress.fail(message);
      }
    } finally {
      if (this.activeQueue === queue) this.activeQueue = undefined;
      if (this.activeAbort === abortController) this.activeAbort = undefined;
    }
  }

  private async processAttachment(
    attachment: Zotero.Item,
    pipeline: RecognitionPipeline,
    settings: PluginSettings,
    options: RecognizeItemsOptions,
    signal: AbortSignal,
  ): Promise<RecognitionResult> {
    let parentItem: Zotero.Item | false = false;
    if (typeof attachment.parentItemID === "number" && attachment.parentItemID > 0) {
      parentItem = await this.getItemById(attachment.parentItemID);
    }

    const collectionIds = (parentItem ? parentItem.getCollections?.() : attachment.getCollections?.()) ?? [];
    const collectionKeys = collectionIds
      .map(id => this.getCollectionKeyById(id))
      .filter((key): key is string => Boolean(key));

    const forcedSet = new Set(parseCollectionKeyList(settings.forcedCollectionKeys));
    const inForcedCollection = collectionKeys.some(key => forcedSet.has(key));
    const excluded = new Set(parseCollectionKeyList(settings.excludedCollectionKeys));
    if (collectionKeys.some(key => excluded.has(key))) return { outcome: "skipped_excluded" };
    const explicit = Boolean(options.forceReport || options.forceVlm || options.targetCategory);
    const existingExtra = parentItem ? parentItem.getField("extra") : "";
    const existing = parseExtraReportFields(existingExtra);
    if (existing.status === "locked" && !explicit) return { outcome: "skipped_locked" };
    let memoryNotes: MemoryNoteRecord[] | undefined;
    if (settings.memoryEnabled && settings.memoryInjectTopK > 0 && this.memoryRepo) {
      try {
        memoryNotes = await this.memoryRepo.getRelevantMemoryNotes({
          category: options.targetCategory,
          limit: settings.memoryInjectTopK,
        });
      } catch (err) {
        this.logError(err instanceof Error ? err : new Error(String(err)));
      }
    }

    let cacheKey: string | undefined;
    let skipTextIfHash: string | undefined;
    if (settings.memoryEnabled && this.memoryRepo && settings.reuseUnchanged && !explicit
        && parentItem && existing.status === "ok" && existing.fileHash) {
      try {
        cacheKey = await recognitionCacheKey(attachment, settings, memoryNotes);
        const cached = await this.memoryRepo.getLatestExtractionForItem(parentItem.key);
        if (cached?.status === "ok" && cached.cacheKey === cacheKey
            && cached.fileSha256 === existing.fileHash && cached.displayJson) {
          replayExtraction(cached, settings); // Invalid records must not suppress a fresh request.
          skipTextIfHash = cached.fileSha256;
        }
      } catch (error) {
        this.logError(error instanceof Error ? error : new Error(String(error)));
      }
    }

    signal.throwIfAborted();
    const extracted = await this.extractPdfData(attachment, { skipTextIfHash });
    signal.throwIfAborted();
    if (skipTextIfHash && extracted.fileHash === skipTextIfHash) {
      return { outcome: "skipped_unchanged", reason: "PDF and extraction settings are unchanged." };
    }

    const input: RecognitionInput = {
      itemKey: attachment.key,
      filename: extracted.filename,
      existingTitle: parentItem ? parentItem.getField("title") : attachment.getField?.("title"),
      existingExtra,
      collectionKeys,
      forceReport: explicit || inForcedCollection,
      forceVlm: options.forceVlm,
      targetCategory: options.targetCategory,
      memoryNotes,
      fileHash: extracted.fileHash,
      pdfBytes: extracted.pdfBytes,
      extractedText: extracted.textSnippet,
      pageCount: extracted.pageCount,
      renderPages: maxPages => this.renderPages(attachment, maxPages),
    };

    const result = await pipeline.recognize(input, settings, {
      signal,
      onEvent: (event: PipelineEvent) => {
        if (options.silent) return;
        if (event.type === "vlm-fallback") {
          this.progress.showVlmFallback(extracted.filename);
        } else if (event.type === "rate-limited") {
          this.progress.showRateLimitCountdown(extracted.filename, event.retryAfterMs, event.attempt);
        }
      },
    });

    const writeOutput = await this.itemWriter.applyRecognitionResult(attachment, result, settings, {
      forceOverwrite: explicit,
    });
    if (writeOutput.namingError) {
      this.logError(writeOutput.namingError);
      (result.warnings ??= []).push(writeOutput.namingError.message);
    }

    if (
      settings.memoryEnabled
      && this.memoryRepo
      && result.outcome === "recognized"
      && result.metadata
      && writeOutput.displayMetadata
    ) {
      if (!cacheKey && extracted.fileHash && !options.forceVlm && !options.targetCategory) {
        try {
          cacheKey = await recognitionCacheKey(attachment, settings, memoryNotes);
        } catch (error) {
          this.logError(error instanceof Error ? error : new Error(String(error)));
        }
      }
      try {
        await this.memoryRepo.recordExtraction({
          itemKey: writeOutput.parentItem?.key || attachment.key,
          fileSha256: extracted.fileHash,
          filename: extracted.filename,
          category: result.metadata.category,
          subtype: result.metadata.subtype,
          institution: result.metadata.institution,
          confidence: result.metadata.confidence,
          method: result.metadata.method,
          status: result.metadata.status,
          l1HintsJson: JSON.stringify(result.l1Hints ?? {}),
          rawLlmJson: result.rawLlmResponse ?? "",
          normalizedJson: JSON.stringify(result.normalizedMetadata ?? result.metadata),
          displayJson: JSON.stringify(writeOutput.displayMetadata),
          cacheKey: writeOutput.namingError || !extracted.fileHash ? undefined : cacheKey,
          suggestionsJson: JSON.stringify(result.metadata.schemaSuggestions ?? []),
          createdAt: new Date().toISOString(),
        });
        if (settings.memoryAutoMirrorEnabled && this.mirrorWriter) {
          await this.mirrorWriter.syncMirror(this.memoryRepo, settings);
        }
      } catch (err) {
        this.logError(err instanceof Error ? err : new Error(String(err)));
      }
    }

    return result;
  }

  private async resolvePdfAttachments(items: Zotero.Item[]): Promise<Zotero.Item[]> {
    const result: Zotero.Item[] = [];
    const seenKeys = new Set<string>();

    const addAttachment = (att: Zotero.Item | false | undefined) => {
      if (!att || att.deleted) return;
      if (!att.isAttachment?.() || !att.isPDFAttachment?.()) return;
      if (seenKeys.has(att.key)) return;
      seenKeys.add(att.key);
      result.push(att);
    };

    for (const item of items) {
      if (!item || item.deleted) continue;
      if (item.isAttachment?.()) {
        addAttachment(item);
        continue;
      }
      if (typeof item.getBestAttachment === "function") {
        const best = await item.getBestAttachment();
        if (best && best.isPDFAttachment?.()) {
          addAttachment(best);
          continue;
        }
      }
      const attachmentIds = item.getAttachments?.() ?? [];
      if (attachmentIds.length > 0) {
        const children = await this.getItemsByIds(attachmentIds);
        for (const child of children) {
          if (child.isPDFAttachment?.()) {
            addAttachment(child);
            break;
          }
        }
      }
    }

    return result;
  }

  private async collectCollectionPdfAttachments(
    collection: Zotero.Collection,
    options: RecognizeCollectionOptions,
  ): Promise<Zotero.Item[]> {
    const visitedCollections = new Set<string>();
    const collectedItems: Zotero.Item[] = [];

    const visit = (current: Zotero.Collection) => {
      if (visitedCollections.has(current.key)) return;
      visitedCollections.add(current.key);
      for (const item of current.getChildItems()) {
        if (options.onlyUnprocessed) {
          let extra = "";
          try {
            extra = item.getField("extra") || "";
          } catch {
            extra = "";
          }
          const parsed = parseExtraReportFields(extra);
          if (!isUnprocessedStatus(parsed.status)) continue;
        }
        collectedItems.push(item);
      }
      if (options.recursive) {
        for (const childCol of current.getChildCollections?.() ?? []) {
          visit(childCol);
        }
      }
    };

    visit(collection);
    return await this.resolvePdfAttachments(collectedItems);
  }
}
