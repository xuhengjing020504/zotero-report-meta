export const REPORT_SCHEMA_VERSION = 1 as const;
export const PREFS_PREFIX = "extensions.zotero-report-meta";
export const DEFAULT_RENAME_TEMPLATE = "[{date}][{institution}]{entity}-{shortTitle}";
export const DEFAULT_RENAME_MAX_LENGTH = 120;

export type BuiltInReportCategory =
  | "sellside_cn"
  | "sellside_global"
  | "consulting"
  | "corporate_filing"
  | "policy_thinktank";

export type ReportCategory = BuiltInReportCategory | (string & {});

export type CustomFieldType = "text" | "select" | "number" | "date";

export type CategoryNativeItemType =
  | "report"
  | "document"
  | "presentation"
  | "interview";

export interface CategoryFieldDefinition {
  key: string;
  label: string;
  type: CustomFieldType;
  description?: string;
  options?: string[];
  isCustom?: boolean;
  required?: boolean;
}

export interface CategoryTemplate {
  id: string;
  label: string;
  tagPrefix: string;
  description: string;
  subtypes: string[];
  zoteroItemType?: CategoryNativeItemType;
  fields: CategoryFieldDefinition[];
  requiresInstitutionAndDate?: boolean;
  builtIn?: boolean;
}

export type ReportMarket =
  | "CN-A"
  | "HK"
  | "US"
  | "GLOBAL"
  | "EU"
  | "JP"
  | "OTHER";

export type RecognitionMode =
  | "text-first-vlm-fallback"
  | "multimodal-always"
  | "text-only";

export type ProviderType = "openai-compatible" | "gemini";
export type RenameMode = "zotero" | "template" | "off";

export type RecognitionMethod =
  | "heuristic-only"
  | "text-llm"
  | "vlm-pdf"
  | "vlm-image";

export type RecognitionStatus = "ok" | "needs_review" | "failed" | "locked";

export type ReportLanguage = "zh-CN" | "zh-TW" | "en" | "mixed";

export interface ReportAuthor {
  name: string;
  isChinese?: boolean;
  firstName?: string;
  lastName?: string;
  certNo?: string;
}

export interface ReportMetadata {
  schemaVersion: 1;
  category: ReportCategory;
  subtype: string;
  title: string;
  shortTitle: string;
  authors: ReportAuthor[];
  institution: string;
  date: string;
  seriesTitle?: string;
  reportNumber?: string;
  place?: string;
  pages?: number;
  language: ReportLanguage;
  abstractNote: string;
  entity?: string;
  ticker?: string;
  market?: ReportMarket;
  sector?: string;
  rating?: string;
  targetPrice?: string;
  period?: string;
  analystsCerts?: string[];
  customFields?: Record<string, string>;
  schemaSuggestions?: SchemaSuggestion[];
  confidence: number;
  method: RecognitionMethod;
  status: RecognitionStatus;
  fileHash?: string;
  diagnostics?: string[];
}

export type SchemaSuggestionKind =
  | "new_category"
  | "new_field"
  | "new_subtype"
  | "new_alias";

export interface SchemaSuggestion {
  kind: SchemaSuggestionKind;
  categoryId?: string;
  key: string;
  label?: string;
  sampleValue?: string;
  rationale: string;
}

export interface ExtractionMemoryRecord {
  id?: number;
  itemKey: string;
  fileSha256?: string;
  filename: string;
  category: ReportCategory;
  subtype: string;
  institution: string;
  confidence: number;
  method: RecognitionMethod;
  status: RecognitionStatus;
  l1HintsJson: string;
  rawLlmJson: string;
  normalizedJson: string;
  displayJson?: string;
  cacheKey?: string;
  suggestionsJson: string;
  createdAt: string;
}

export interface UserCorrectionRecord {
  id?: number;
  itemKey: string;
  category: string;
  fieldKey: string;
  aiValue: string;
  userValue: string;
  createdAt: string;
}

export type MemoryNoteScope = "global" | "category" | "institution";

export type MemoryNoteSource = "auto_distilled" | "user" | "rejected_proposal";

export interface MemoryNoteRecord {
  id?: number;
  scope: MemoryNoteScope;
  scopeKey: string;
  ruleText: string;
  source: MemoryNoteSource;
  weight: number;
  updatedAt: string;
}

export type TemplateVersionSource = "builtin" | "user" | "ai_proposal";

export interface TemplateVersionRecord {
  id?: number;
  templateId: string;
  version: number;
  schemaJson: string;
  source: TemplateVersionSource;
  isActive: boolean;
  createdAt: string;
}

export type TemplateProposalKind =
  | "add_category"
  | "add_field"
  | "add_subtype"
  | "add_institution_alias"
  | "add_sector_alias"
  | "refine_prompt";

export type TemplateProposalStatus = "pending" | "approved" | "rejected";

export interface TemplateProposalRecord {
  id?: number;
  proposalKey: string;
  kind: TemplateProposalKind;
  targetCategoryId?: string;
  title: string;
  rationale: string;
  payloadJson: string;
  evidenceKeys: string[];
  evidenceCount: number;
  status: TemplateProposalStatus;
  createdAt: string;
  resolvedAt?: string;
}

export interface MemoryRepository {
  initialize(): Promise<void>;
  close(): Promise<void>;
  recordExtraction(record: Omit<ExtractionMemoryRecord, "id">): Promise<number>;
  getRecentExtractions(limit?: number): Promise<ExtractionMemoryRecord[]>;
  getLatestExtractionForItem(itemKey: string): Promise<ExtractionMemoryRecord | null>;
  recordCorrection(record: Omit<UserCorrectionRecord, "id">): Promise<number>;
  getRecentCorrections(limit?: number): Promise<UserCorrectionRecord[]>;
  upsertMemoryNote(note: Omit<MemoryNoteRecord, "id">): Promise<void>;
  getRelevantMemoryNotes(query: {
    category?: string;
    institutions?: string[];
    limit?: number;
  }): Promise<MemoryNoteRecord[]>;
  getAllMemoryNotes(): Promise<MemoryNoteRecord[]>;
  saveTemplateVersion(record: {
    templateId: string;
    schemaJson: string;
    source: TemplateVersionSource;
    createdAt: string;
    activate?: boolean;
  }): Promise<number>;
  getTemplateHistory(templateId: string): Promise<TemplateVersionRecord[]>;
  getAllTemplateVersions(): Promise<TemplateVersionRecord[]>;
  upsertProposal(proposal: Omit<TemplateProposalRecord, "id" | "status" | "resolvedAt"> & {
    status?: TemplateProposalStatus;
  }): Promise<number>;
  listProposals(status?: TemplateProposalStatus): Promise<TemplateProposalRecord[]>;
  updateProposalStatus(
    id: number,
    status: TemplateProposalStatus,
    resolvedAt?: string,
  ): Promise<TemplateProposalRecord | null>;
}

export interface ExtraReportFields {
  schemaVersion?: number;
  lockedFields?: string[];
  category?: ReportCategory;
  subtype?: string;
  entity?: string;
  ticker?: string;
  market?: ReportMarket;
  sector?: string;
  rating?: string;
  targetPrice?: string;
  period?: string;
  analystsCerts?: string[];
  customFields?: Record<string, string>;
  confidence?: number;
  method?: RecognitionMethod;
  status?: RecognitionStatus;
  fileHash?: string;
}

export interface L1Hints {
  filenameHints: Partial<ReportMetadata>;
  textSnippet: string;
  pageCount?: number;
  detectedAcademicIds: string[];
  isLikelyAcademic: boolean;
  textQuality: {
    charCount: number;
    nonAsciiRatio: number;
    garbledRatio: number;
    isSparseOrScanned: boolean;
  };
  detectedTickers: string[];
  detectedCertNos: string[];
  detectedDates: string[];
  detectedInstitutions: string[];
  detectedRatings: string[];
}

export interface ProviderEndpointConfig {
  type: ProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

export interface PluginSettings {
  autoEnabled: boolean;
  settleDelayMs: number;
  excludedCollectionKeys: string;
  forcedCollectionKeys: string;
  recognitionMode: RecognitionMode;
  confidenceThreshold: number;
  textProviderType: ProviderType;
  textBaseUrl: string;
  textModel: string;
  textApiKey: string;
  vlmSameAsText: boolean;
  vlmProviderType: ProviderType;
  vlmBaseUrl: string;
  vlmModel: string;
  vlmApiKey: string;
  autoExtractAbstract: boolean;
  autoNormalizeEntities: boolean;
  autoTaggingEnabled: boolean;
  titleRulesJson: string;
  renameMode: RenameMode;
  renameTemplate: string;
  renameMaxLength: number;
  maxConcurrency: number;
  requestIntervalMs: number;
  customInstitutionAliasesJson: string;
  customSectorAliasesJson: string;
  customCategoryTemplatesJson: string;
  memoryEnabled: boolean;
  reuseUnchanged: boolean;
  memoryAutoMirrorEnabled: boolean;
  memoryCustomExportDir: string;
  memoryInjectTopK: number;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface PdfPageImage {
  pageNumber: number;
  mimeType: "image/jpeg" | "image/png";
  base64Data: string;
}

export type PdfVisualInput =
  | {
      kind: "pdf-slice";
      mimeType: "application/pdf";
      base64Data: string;
      pageCount: number;
    }
  | {
      kind: "images";
      images: PdfPageImage[];
    };

export interface LLMProvider {
  readonly type: ProviderType;
  extractMetadata(input: {
    systemPrompt: string;
    userPrompt: string;
    jsonSchema: Record<string, unknown>;
    visual?: PdfVisualInput;
    signal?: AbortSignal;
  }): Promise<{ rawText: string; parsed: unknown }>;
  testConnection(signal?: AbortSignal): Promise<{ ok: boolean; message: string }>;
}

export interface RecognitionInput {
  itemKey?: string;
  filename: string;
  existingTitle?: string;
  existingExtra?: string;
  collectionKeys?: string[];
  forceReport?: boolean;
  forceVlm?: boolean;
  targetCategory?: ReportCategory;
  memoryNotes?: MemoryNoteRecord[];
  fileHash?: string;
  pdfBytes?: Uint8Array;
  extractedText?: string;
  pageCount?: number;
  renderPages?: (maxPages: number) => Promise<PdfPageImage[]>;
}

export type RecognitionOutcome =
  | "recognized"
  | "skipped_academic"
  | "skipped_locked"
  | "skipped_excluded"
  | "skipped_unchanged"
  | "failed";

export interface RecognitionResult {
  outcome: RecognitionOutcome;
  normalizedMetadata?: ReportMetadata;
  metadata?: ReportMetadata;
  l1Hints?: L1Hints;
  rawLlmResponse?: string;
  reason?: string;
  error?: string;
  warnings?: string[];
}

export type PipelineEvent =
  | { type: "started"; itemKey?: string; filename: string }
  | { type: "l1-completed"; itemKey?: string; hints: L1Hints }
  | {
      type: "llm-request";
      itemKey?: string;
      stage: "text" | "vlm";
      provider: ProviderType;
      model: string;
    }
  | { type: "vlm-fallback"; itemKey?: string; reason: string }
  | { type: "rate-limited"; itemKey?: string; retryAfterMs: number; attempt: number }
  | { type: "completed"; itemKey?: string; result: RecognitionResult }
  | { type: "failed"; itemKey?: string; error: string };

export interface QueueProgress {
  total: number;
  completed: number;
  succeeded: number;
  needsReview: number;
  skipped: number;
  failed: number;
  inFlight: number;
  paused: boolean;
  cancelled: boolean;
  currentTitle?: string;
}
