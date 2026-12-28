import { describe, expect, it, vi } from "vitest";
import { toGeminiSchema } from "../../src/core/llm/geminiProvider";
import { InMemoryReportMemoryRepository } from "../../src/core/memory/inMemoryRepo";
import {
  approveTemplateProposal,
  rejectTemplateProposal,
  rollbackTemplateVersion,
  runSchemaEvolutionReview,
  SCHEMA_ARCHITECT_JSON_SCHEMA,
} from "../../src/core/memory/schemaArchitect";
import { parseCustomCategoryTemplates, PRESET_CUSTOM_TEMPLATES } from "../../src/core/schema/categoryTemplates";
import type { LLMProvider, PluginSettings } from "../../src/core/types";
import { DEFAULT_SETTINGS } from "../../src/zotero/storage/prefs";

function makeSettings(overrides: Partial<PluginSettings> = {}): PluginSettings {
  return {
    ...DEFAULT_SETTINGS,
    textProviderType: "openai-compatible",
    textBaseUrl: "https://api.example.com/v1",
    textModel: "gpt-4o-mini",
    textApiKey: "sk-test",
    ...overrides,
  };
}

describe("schemaArchitect", () => {
  it("produces a Gemini-compatible schema with zero empty object properties", () => {
    const geminiSchema = toGeminiSchema(SCHEMA_ARCHITECT_JSON_SCHEMA);
    const props = geminiSchema.properties as Record<string, unknown>;
    expect(props.distilledNotes).toBeDefined();
    expect(props.proposals).toBeDefined();
    expect(JSON.stringify(geminiSchema)).not.toContain('"properties":{}');
  });

  it("distills rules, creates proposals, skips rejected proposals, approves/rolls back versions", async () => {
    const repo = new InMemoryReportMemoryRepository();
    await repo.initialize();

    const expertPreset = PRESET_CUSTOM_TEMPLATES.find(t => t.id === "expert_call")!;
    const settings = makeSettings({
      customCategoryTemplatesJson: JSON.stringify([expertPreset]),
    });

    await repo.saveTemplateVersion({
      templateId: "expert_call",
      schemaJson: JSON.stringify(expertPreset),
      source: "user",
      createdAt: "2026-12-17T10:00:00Z",
      activate: true,
    });

    await repo.recordCorrection({
      itemKey: "I1",
      category: "sellside_cn",
      fieldKey: "institution",
      aiValue: "国泰海通研究所",
      userValue: "国泰海通",
      createdAt: "2026-12-17T10:05:00Z",
    });
    await repo.recordCorrection({
      itemKey: "I2",
      category: "sellside_cn",
      fieldKey: "institution",
      aiValue: "国泰海通研究所",
      userValue: "国泰海通",
      createdAt: "2026-12-17T10:06:00Z",
    });

    await repo.recordExtraction({
      itemKey: "I3",
      filename: "expert.pdf",
      category: "expert_call",
      subtype: "expert_interview",
      institution: "GLG",
      confidence: 0.9,
      method: "text-llm",
      status: "ok",
      l1HintsJson: "{}",
      rawLlmJson: "{}",
      normalizedJson: "{}",
      suggestionsJson: JSON.stringify([
        {
          kind: "new_field",
          categoryId: "expert_call",
          key: "seniority",
          label: "专家职级",
          rationale: "Recurring field across expert calls",
        },
      ]),
      createdAt: "2026-12-17T10:07:00Z",
    });

    const mockProvider: LLMProvider = {
      type: "openai-compatible",
      testConnection: async () => ({ ok: true, message: "ok" }),
      extractMetadata: vi.fn(async () => ({
        rawText: "{}",
        parsed: {
          distilledNotes: [
            {
              scope: "category",
              scopeKey: "expert_call",
              ruleText: "专家纪要优先提取首段受访人所属供应链环节。",
              weight: 8,
            },
          ],
          proposals: [
            {
              proposalKey: "add_seniority_to_expert_call",
              kind: "add_field",
              targetCategoryId: "expert_call",
              title: "为专家纪要新增“专家职级”字段",
              rationale: "近几份访谈均包含受访人职级信息。",
              evidenceKeys: ["I3"],
              fieldKey: "seniority",
              fieldLabel: "专家职级",
              fieldType: "text",
            },
            {
              proposalKey: "add_useless_tag",
              kind: "add_subtype",
              targetCategoryId: "expert_call",
              title: "新增子类型 misc_note",
              rationale: "Minor observation",
              evidenceKeys: ["I3"],
              subtypeValue: "misc_note",
            },
          ],
        },
      })),
    };

    const review = await runSchemaEvolutionReview({
      provider: mockProvider,
      repo,
      settings,
      nowIso: () => "2026-12-17T10:10:00Z",
    });

    expect(review.notesUpserted).toBeGreaterThanOrEqual(2);
    expect(review.proposalsCreated).toBe(2);
    expect(review.pendingProposals).toHaveLength(2);

    const relevantNotes = await repo.getRelevantMemoryNotes({ category: "expert_call", limit: 5 });
    expect(relevantNotes.some(n => n.ruleText.includes("受访人所属供应链环节"))).toBe(true);

    // Reject one proposal -> stores rejected_proposal negative note and prevents re-proposing
    const toReject = review.pendingProposals.find(p => p.proposalKey === "add_useless_tag")!;
    await rejectTemplateProposal(toReject.id!, repo, () => "2026-12-17T10:11:00Z");

    const secondReview = await runSchemaEvolutionReview({
      provider: mockProvider,
      repo,
      settings,
      nowIso: () => "2026-12-17T10:12:00Z",
    });
    expect(secondReview.pendingProposals.some(p => p.proposalKey === "add_useless_tag")).toBe(false);

    // Approve add_field proposal -> updates customCategoryTemplatesJson + records v2 in template_registry
    const toApprove = review.pendingProposals.find(p => p.proposalKey === "add_seniority_to_expert_call")!;
    const approved = await approveTemplateProposal(
      toApprove.id!,
      repo,
      settings,
      () => "2026-12-17T10:15:00Z",
    );

    expect(approved.proposal?.status).toBe("approved");
    expect(approved.updatedTemplate?.fields.some(f => f.key === "seniority")).toBe(true);

    const updatedSettings: PluginSettings = {
      ...settings,
      ...approved.settingsPatch,
    };
    const parsedAfterApprove = parseCustomCategoryTemplates(updatedSettings.customCategoryTemplatesJson);
    const evolvedTpl = parsedAfterApprove.templates.find(t => t.id === "expert_call")!;
    expect(evolvedTpl.fields.some(f => f.key === "seniority")).toBe(true);

    const historyAfterApprove = await repo.getTemplateHistory("expert_call");
    expect(historyAfterApprove.map(h => h.version)).toEqual([2, 1]);
    expect(historyAfterApprove[0]?.isActive).toBe(true);
    expect(historyAfterApprove[0]?.source).toBe("ai_proposal");

    // Rollback back to v1 -> restores original fields without seniority
    const rollback = await rollbackTemplateVersion(
      "expert_call",
      1,
      repo,
      updatedSettings,
      () => "2026-12-17T10:20:00Z",
    );
    expect(rollback.restored?.fields.some(f => f.key === "seniority")).toBe(false);
    const parsedAfterRollback = parseCustomCategoryTemplates(
      rollback.settingsPatch.customCategoryTemplatesJson ?? "",
    );
    expect(
      parsedAfterRollback.templates.find(t => t.id === "expert_call")?.fields.some(f => f.key === "seniority"),
    ).toBe(false);
  });
});
