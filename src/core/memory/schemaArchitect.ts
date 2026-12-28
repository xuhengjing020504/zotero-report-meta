import {
  BUILT_IN_CATEGORY_FIELD_KEYS,
  parseCustomCategoryTemplates,
  resolveCategoryTemplates,
  sanitizeSlug,
} from "../schema/categoryTemplates";
import { parseAliasJson } from "../normalizer/normalizer";
import type {
  CategoryFieldDefinition,
  CategoryTemplate,
  CustomFieldType,
  ExtractionMemoryRecord,
  LLMProvider,
  MemoryNoteRecord,
  MemoryNoteScope,
  MemoryRepository,
  PluginSettings,
  SchemaSuggestion,
  TemplateProposalKind,
  TemplateProposalRecord,
  UserCorrectionRecord,
} from "../types";

export const SCHEMA_ARCHITECT_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    distilledNotes: {
      type: "array",
      description: "Low-risk extraction rules distilled from user corrections and recurring patterns.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          scope: {
            type: "string",
            enum: ["global", "category", "institution"],
          },
          scopeKey: {
            type: "string",
            description: "Category ID, institution name, or 'global'.",
          },
          ruleText: {
            type: "string",
            description: "Concise actionable extraction rule.",
          },
          weight: {
            type: "number",
            description: "Priority weight 1-10.",
          },
        },
        required: ["scope", "scopeKey", "ruleText"],
      },
    },
    proposals: {
      type: "array",
      description: "Structural template or alias evolution proposals requiring user approval.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          proposalKey: { type: "string" },
          kind: {
            type: "string",
            enum: [
              "add_category",
              "add_field",
              "add_subtype",
              "add_institution_alias",
              "add_sector_alias",
              "refine_prompt",
            ],
          },
          targetCategoryId: { type: "string" },
          title: { type: "string" },
          rationale: { type: "string" },
          evidenceKeys: {
            type: "array",
            items: { type: "string" },
          },
          fieldKey: { type: "string" },
          fieldLabel: { type: "string" },
          fieldType: {
            type: "string",
            enum: ["text", "select", "number", "date"],
          },
          fieldOptions: {
            type: "array",
            items: { type: "string" },
          },
          fieldDescription: { type: "string" },
          subtypeValue: { type: "string" },
          aliasFrom: { type: "string" },
          aliasTo: { type: "string" },
          categoryId: { type: "string" },
          categoryLabel: { type: "string" },
          categoryTagPrefix: { type: "string" },
          categoryDescription: { type: "string" },
          refinedDescription: { type: "string" },
        },
        required: ["proposalKey", "kind", "title", "rationale"],
      },
    },
  },
  required: ["distilledNotes", "proposals"],
};

const VALID_PROPOSAL_KINDS = new Set<TemplateProposalKind>([
  "add_category",
  "add_field",
  "add_subtype",
  "add_institution_alias",
  "add_sector_alias",
  "refine_prompt",
]);

const VALID_NOTE_SCOPES = new Set<MemoryNoteScope>(["global", "category", "institution"]);

function parseJsonSafe<T>(raw: string, fallback: T): T {
  if (!raw || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function distillCorrectionNotes(
  corrections: readonly UserCorrectionRecord[],
  nowIso: string,
): Array<Omit<MemoryNoteRecord, "id">> {
  const counts = new Map<string, { category: string; fieldKey: string; aiValue: string; userValue: string; count: number }>();

  for (const c of corrections) {
    const aiVal = c.aiValue.trim();
    const userVal = c.userValue.trim();
    if (!userVal || aiVal === userVal) continue;
    const key = `${c.category}|${c.fieldKey}|${aiVal}|${userVal}`;
    const prev = counts.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(key, {
        category: c.category || "global",
        fieldKey: c.fieldKey,
        aiValue: aiVal,
        userValue: userVal,
        count: 1,
      });
    }
  }

  const notes: Array<Omit<MemoryNoteRecord, "id">> = [];
  for (const entry of counts.values()) {
    if (entry.count < 2) continue;
    const scope: MemoryNoteScope = entry.category && entry.category !== "global" ? "category" : "global";
    const scopeKey = scope === "category" ? entry.category : "global";
    const ruleText = entry.aiValue
      ? `用户多次将 ${entry.fieldKey} 从 "${entry.aiValue}" 修正为 "${entry.userValue}"（出现 ${entry.count} 次）。`
      : `用户多次为 ${entry.fieldKey} 补充值 "${entry.userValue}"（出现 ${entry.count} 次）。`;
    notes.push({
      scope,
      scopeKey,
      ruleText,
      source: "auto_distilled",
      weight: Math.min(10, 4 + entry.count),
      updatedAt: nowIso,
    });
  }

  return notes;
}

export function buildSchemaArchitectPrompts(input: {
  templates: readonly CategoryTemplate[];
  extractions: readonly ExtractionMemoryRecord[];
  corrections: readonly UserCorrectionRecord[];
  existingNotes: readonly MemoryNoteRecord[];
  rejectedProposals: readonly TemplateProposalRecord[];
}): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "You are the Schema Architect for a financial & industry research report Zotero library.",
    "Analyze historical extractions, unmapped field observations (`schemaSuggestions`), and user corrections to:",
    "1) Distill concise, high-signal extraction rules (`distilledNotes`) that help future extractions stay accurate.",
    "2) Propose structured template/alias updates (`proposals`) ONLY when warranted by repeated evidence or a clear missing category/field.",
    "Do NOT re-propose any item listed under Rejected Proposals.",
    "Return ONLY a single valid JSON object matching the provided JSON Schema.",
  ].join("\n");

  const compactTemplates = input.templates.map(t => ({
    id: t.id,
    label: t.label,
    subtypes: t.subtypes,
    fields: t.fields.map(f => ({ key: f.key, label: f.label, type: f.type, isCustom: Boolean(f.isCustom) })),
  }));

  const compactExtractions = input.extractions.slice(0, 30).map(e => ({
    itemKey: e.itemKey,
    filename: e.filename,
    category: e.category,
    subtype: e.subtype,
    institution: e.institution,
    confidence: e.confidence,
    status: e.status,
    suggestions: parseJsonSafe<SchemaSuggestion[]>(e.suggestionsJson, []),
  }));

  const compactCorrections = input.corrections.slice(0, 40).map(c => ({
    itemKey: c.itemKey,
    category: c.category,
    fieldKey: c.fieldKey,
    aiValue: c.aiValue,
    userValue: c.userValue,
  }));

  const userPrompt = [
    "## Current Category Templates",
    JSON.stringify(compactTemplates, null, 2),
    "",
    "## Recent Extractions & Schema Suggestions",
    JSON.stringify(compactExtractions, null, 2),
    "",
    "## Recent User Corrections",
    JSON.stringify(compactCorrections, null, 2),
    "",
    "## Existing Memory Notes",
    JSON.stringify(input.existingNotes.filter(n => n.source !== "rejected_proposal").slice(0, 20), null, 2),
    "",
    "## Rejected Proposals (DO NOT re-propose)",
    JSON.stringify(
      input.rejectedProposals.map(p => ({ proposalKey: p.proposalKey, kind: p.kind, title: p.title })),
      null,
      2,
    ),
  ].join("\n");

  return { systemPrompt, userPrompt };
}

function buildPayloadFromArchitectItem(rec: Record<string, unknown>, kind: TemplateProposalKind): Record<string, unknown> {
  switch (kind) {
    case "add_field":
      return {
        fieldKey: typeof rec.fieldKey === "string" ? rec.fieldKey.trim() : "",
        fieldLabel: typeof rec.fieldLabel === "string" ? rec.fieldLabel.trim() : "",
        fieldType: typeof rec.fieldType === "string" ? rec.fieldType.trim() : "text",
        fieldOptions: Array.isArray(rec.fieldOptions)
          ? rec.fieldOptions.filter((v): v is string => typeof v === "string").map(s => s.trim()).filter(Boolean)
          : [],
        fieldDescription: typeof rec.fieldDescription === "string" ? rec.fieldDescription.trim() : "",
      };
    case "add_subtype":
      return {
        subtypeValue: typeof rec.subtypeValue === "string" ? rec.subtypeValue.trim() : "",
      };
    case "add_institution_alias":
    case "add_sector_alias":
      return {
        aliasFrom: typeof rec.aliasFrom === "string" ? rec.aliasFrom.trim() : "",
        aliasTo: typeof rec.aliasTo === "string" ? rec.aliasTo.trim() : "",
      };
    case "add_category":
      return {
        categoryId: typeof rec.categoryId === "string" ? rec.categoryId.trim() : "",
        categoryLabel: typeof rec.categoryLabel === "string" ? rec.categoryLabel.trim() : "",
        categoryTagPrefix: typeof rec.categoryTagPrefix === "string" ? rec.categoryTagPrefix.trim() : "",
        categoryDescription: typeof rec.categoryDescription === "string" ? rec.categoryDescription.trim() : "",
        subtypeValue: typeof rec.subtypeValue === "string" ? rec.subtypeValue.trim() : "",
        fieldKey: typeof rec.fieldKey === "string" ? rec.fieldKey.trim() : "",
        fieldLabel: typeof rec.fieldLabel === "string" ? rec.fieldLabel.trim() : "",
        fieldType: typeof rec.fieldType === "string" ? rec.fieldType.trim() : "text",
      };
    case "refine_prompt":
      return {
        refinedDescription: typeof rec.refinedDescription === "string" ? rec.refinedDescription.trim() : "",
      };
  }
}

export async function runSchemaEvolutionReview(input: {
  provider: LLMProvider;
  repo: MemoryRepository;
  settings: PluginSettings;
  signal?: AbortSignal;
  nowIso?: () => string;
}): Promise<{
  notesUpserted: number;
  proposalsCreated: number;
  pendingProposals: TemplateProposalRecord[];
}> {
  const now = (input.nowIso ?? (() => new Date().toISOString()))();
  const templates = resolveCategoryTemplates(input.settings.customCategoryTemplatesJson);
  const extractions = await input.repo.getRecentExtractions(30);
  const corrections = await input.repo.getRecentCorrections(40);
  const existingNotes = await input.repo.getAllMemoryNotes();
  const rejectedProposals = await input.repo.listProposals("rejected");
  const rejectedKeys = new Set(rejectedProposals.map(p => p.proposalKey));

  let notesUpserted = 0;
  for (const autoNote of distillCorrectionNotes(corrections, now)) {
    await input.repo.upsertMemoryNote(autoNote);
    notesUpserted += 1;
  }

  const prompts = buildSchemaArchitectPrompts({
    templates,
    extractions,
    corrections,
    existingNotes,
    rejectedProposals,
  });

  const response = await input.provider.extractMetadata({
    systemPrompt: prompts.systemPrompt,
    userPrompt: prompts.userPrompt,
    jsonSchema: SCHEMA_ARCHITECT_JSON_SCHEMA,
    signal: input.signal,
  });

  const parsed = response.parsed && typeof response.parsed === "object" && !Array.isArray(response.parsed)
    ? (response.parsed as Record<string, unknown>)
    : {};

  const rawNotes = Array.isArray(parsed.distilledNotes) ? parsed.distilledNotes : [];
  for (const rawNote of rawNotes) {
    if (!rawNote || typeof rawNote !== "object") continue;
    const rec = rawNote as Record<string, unknown>;
    const scope = typeof rec.scope === "string" && VALID_NOTE_SCOPES.has(rec.scope as MemoryNoteScope)
      ? (rec.scope as MemoryNoteScope)
      : "global";
    const scopeKey = typeof rec.scopeKey === "string" && rec.scopeKey.trim()
      ? rec.scopeKey.trim()
      : "global";
    const ruleText = typeof rec.ruleText === "string" ? rec.ruleText.trim() : "";
    if (!ruleText) continue;
    const weight = typeof rec.weight === "number" && Number.isFinite(rec.weight)
      ? Math.max(1, Math.min(10, Math.round(rec.weight)))
      : 5;

    await input.repo.upsertMemoryNote({
      scope,
      scopeKey,
      ruleText,
      source: "auto_distilled",
      weight,
      updatedAt: now,
    });
    notesUpserted += 1;
  }

  const rawProposals = Array.isArray(parsed.proposals) ? parsed.proposals : [];
  let proposalsCreated = 0;

  for (const rawProposal of rawProposals) {
    if (!rawProposal || typeof rawProposal !== "object") continue;
    const rec = rawProposal as Record<string, unknown>;
    const kind = typeof rec.kind === "string" ? (rec.kind.trim() as TemplateProposalKind) : undefined;
    if (!kind || !VALID_PROPOSAL_KINDS.has(kind)) continue;

    const proposalKey = sanitizeSlug(typeof rec.proposalKey === "string" ? rec.proposalKey : "")
      || `${kind}_${proposalsCreated + 1}`;
    if (rejectedKeys.has(proposalKey)) continue;

    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const rationale = typeof rec.rationale === "string" ? rec.rationale.trim() : "";
    if (!title || !rationale) continue;

    const targetCategoryId = typeof rec.targetCategoryId === "string" && rec.targetCategoryId.trim()
      ? sanitizeSlug(rec.targetCategoryId)
      : undefined;
    const evidenceKeys = Array.isArray(rec.evidenceKeys)
      ? rec.evidenceKeys.filter((k): k is string => typeof k === "string").map(k => k.trim()).filter(Boolean)
      : [];

    const payload = buildPayloadFromArchitectItem(rec, kind);
    await input.repo.upsertProposal({
      proposalKey,
      kind,
      ...(targetCategoryId ? { targetCategoryId } : {}),
      title,
      rationale,
      payloadJson: JSON.stringify(payload),
      evidenceKeys,
      evidenceCount: Math.max(1, evidenceKeys.length),
      createdAt: now,
    });
    proposalsCreated += 1;
  }

  const pendingProposals = await input.repo.listProposals("pending");
  return {
    notesUpserted,
    proposalsCreated,
    pendingProposals,
  };
}

export function applyProposalToSettings(
  proposal: TemplateProposalRecord,
  settings: PluginSettings,
): { settingsPatch: Partial<PluginSettings>; updatedTemplate?: CategoryTemplate } {
  const payload = parseJsonSafe<Record<string, unknown>>(proposal.payloadJson, {});
  const { templates: customList } = parseCustomCategoryTemplates(settings.customCategoryTemplatesJson);
  const allTemplates = resolveCategoryTemplates(settings.customCategoryTemplatesJson);

  const upsertCustomTemplate = (nextTpl: CategoryTemplate): Partial<PluginSettings> => {
    const filtered = customList.filter(t => t.id !== nextTpl.id);
    filtered.push(nextTpl);
    return { customCategoryTemplatesJson: JSON.stringify(filtered, null, 2) };
  };

  if (proposal.kind === "add_institution_alias") {
    const from = typeof payload.aliasFrom === "string" ? payload.aliasFrom.trim() : "";
    const to = typeof payload.aliasTo === "string" ? payload.aliasTo.trim() : "";
    if (!from || !to) return { settingsPatch: {} };
    const map = parseAliasJson(settings.customInstitutionAliasesJson);
    map[from] = to;
    return { settingsPatch: { customInstitutionAliasesJson: JSON.stringify(map, null, 2) } };
  }

  if (proposal.kind === "add_sector_alias") {
    const from = typeof payload.aliasFrom === "string" ? payload.aliasFrom.trim() : "";
    const to = typeof payload.aliasTo === "string" ? payload.aliasTo.trim() : "";
    if (!from || !to) return { settingsPatch: {} };
    const map = parseAliasJson(settings.customSectorAliasesJson);
    map[from] = to;
    return { settingsPatch: { customSectorAliasesJson: JSON.stringify(map, null, 2) } };
  }

  if (proposal.kind === "add_category") {
    const catId = sanitizeSlug(
      (typeof payload.categoryId === "string" ? payload.categoryId : "") || proposal.targetCategoryId || "",
    );
    const label = (typeof payload.categoryLabel === "string" ? payload.categoryLabel.trim() : "") || proposal.title;
    if (!catId || !label) return { settingsPatch: {} };
    const subtype = sanitizeSlug(typeof payload.subtypeValue === "string" ? payload.subtypeValue : "") || "general";
    const fieldKey = sanitizeSlug(typeof payload.fieldKey === "string" ? payload.fieldKey : "");
    const fields: CategoryFieldDefinition[] = [
      { key: "entity", label: "标的/主体", type: "text" },
      { key: "sector", label: "所属行业", type: "text" },
    ];
    if (fieldKey && !BUILT_IN_CATEGORY_FIELD_KEYS.has(fieldKey)) {
      fields.push({
        key: fieldKey,
        label: (typeof payload.fieldLabel === "string" ? payload.fieldLabel.trim() : "") || fieldKey,
        type: (typeof payload.fieldType === "string" ? payload.fieldType : "text") as CustomFieldType,
        isCustom: true,
      });
    }
    const created: CategoryTemplate = {
      id: catId,
      label,
      tagPrefix: (typeof payload.categoryTagPrefix === "string" && payload.categoryTagPrefix.trim())
        ? payload.categoryTagPrefix.trim()
        : `研报/${label}`,
      description: (typeof payload.categoryDescription === "string" && payload.categoryDescription.trim())
        ? payload.categoryDescription.trim()
        : proposal.rationale,
      subtypes: [subtype],
      zoteroItemType: "report",
      fields,
    };
    return {
      settingsPatch: upsertCustomTemplate(created),
      updatedTemplate: created,
    };
  }

  const targetId = proposal.targetCategoryId;
  const targetTpl = allTemplates.find(t => t.id === targetId);
  if (!targetTpl) {
    return { settingsPatch: {} };
  }

  const cloned: CategoryTemplate = {
    ...targetTpl,
    subtypes: [...targetTpl.subtypes],
    fields: targetTpl.fields.map(f => ({ ...f, ...(f.options ? { options: [...f.options] } : {}) })),
  };

  if (proposal.kind === "add_field") {
    const rawKey = typeof payload.fieldKey === "string" ? payload.fieldKey.trim() : "";
    const isBuiltIn = BUILT_IN_CATEGORY_FIELD_KEYS.has(rawKey);
    const key = isBuiltIn ? rawKey : sanitizeSlug(rawKey);
    if (!key) return { settingsPatch: {} };
    if (!cloned.fields.some(f => f.key === key)) {
      const options = Array.isArray(payload.fieldOptions)
        ? payload.fieldOptions.filter((v): v is string => typeof v === "string").map(s => s.trim()).filter(Boolean)
        : undefined;
      cloned.fields.push({
        key,
        label: (typeof payload.fieldLabel === "string" ? payload.fieldLabel.trim() : "") || key,
        type: (typeof payload.fieldType === "string" ? payload.fieldType : "text") as CustomFieldType,
        ...(typeof payload.fieldDescription === "string" && payload.fieldDescription.trim()
          ? { description: payload.fieldDescription.trim() }
          : {}),
        ...(options && options.length > 0 ? { options } : {}),
        ...(isBuiltIn ? {} : { isCustom: true }),
      });
    }
    return {
      settingsPatch: upsertCustomTemplate(cloned),
      updatedTemplate: cloned,
    };
  }

  if (proposal.kind === "add_subtype") {
    const st = sanitizeSlug(typeof payload.subtypeValue === "string" ? payload.subtypeValue : "");
    if (!st) return { settingsPatch: {} };
    if (!cloned.subtypes.includes(st)) {
      cloned.subtypes.push(st);
    }
    return {
      settingsPatch: upsertCustomTemplate(cloned),
      updatedTemplate: cloned,
    };
  }

  if (proposal.kind === "refine_prompt") {
    const desc = typeof payload.refinedDescription === "string" ? payload.refinedDescription.trim() : "";
    if (!desc) return { settingsPatch: {} };
    cloned.description = desc;
    return {
      settingsPatch: upsertCustomTemplate(cloned),
      updatedTemplate: cloned,
    };
  }

  return { settingsPatch: {} };
}

export async function approveTemplateProposal(
  proposalId: number,
  repo: MemoryRepository,
  settings: PluginSettings,
  nowIso: () => string = () => new Date().toISOString(),
): Promise<{
  proposal: TemplateProposalRecord | null;
  settingsPatch: Partial<PluginSettings>;
  updatedTemplate?: CategoryTemplate;
}> {
  const now = nowIso();
  const updated = await repo.updateProposalStatus(proposalId, "approved", now);
  if (!updated) {
    return { proposal: null, settingsPatch: {} };
  }

  const { settingsPatch, updatedTemplate } = applyProposalToSettings(updated, settings);
  if (updatedTemplate) {
    await repo.saveTemplateVersion({
      templateId: updatedTemplate.id,
      schemaJson: JSON.stringify(updatedTemplate),
      source: "ai_proposal",
      createdAt: now,
      activate: true,
    });
  }

  return {
    proposal: updated,
    settingsPatch,
    updatedTemplate,
  };
}

export async function rejectTemplateProposal(
  proposalId: number,
  repo: MemoryRepository,
  nowIso: () => string = () => new Date().toISOString(),
): Promise<TemplateProposalRecord | null> {
  const now = nowIso();
  const updated = await repo.updateProposalStatus(proposalId, "rejected", now);
  if (!updated) return null;

  await repo.upsertMemoryNote({
    scope: updated.targetCategoryId ? "category" : "global",
    scopeKey: updated.targetCategoryId ?? "global",
    ruleText: `Rejected proposal [${updated.proposalKey}]: ${updated.title}`,
    source: "rejected_proposal",
    weight: 10,
    updatedAt: now,
  });

  return updated;
}

export async function rollbackTemplateVersion(
  templateId: string,
  targetVersion: number,
  repo: MemoryRepository,
  settings: PluginSettings,
  nowIso: () => string = () => new Date().toISOString(),
): Promise<{
  restored?: CategoryTemplate;
  settingsPatch: Partial<PluginSettings>;
}> {
  const history = await repo.getTemplateHistory(templateId);
  const match = history.find(v => v.version === targetVersion);
  if (!match) {
    return { settingsPatch: {} };
  }

  const restored = parseJsonSafe<CategoryTemplate | undefined>(match.schemaJson, undefined);
  if (!restored || !restored.id) {
    return { settingsPatch: {} };
  }

  const { templates: customList } = parseCustomCategoryTemplates(settings.customCategoryTemplatesJson);
  const nextCustom = customList.filter(t => t.id !== restored.id);
  nextCustom.push(restored);

  await repo.saveTemplateVersion({
    templateId: restored.id,
    schemaJson: JSON.stringify(restored),
    source: "user",
    createdAt: nowIso(),
    activate: true,
  });

  return {
    restored,
    settingsPatch: {
      customCategoryTemplatesJson: JSON.stringify(nextCustom, null, 2),
    },
  };
}
