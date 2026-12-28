import { describe, expect, it } from "vitest";
import { renderMemoryMirrorFiles } from "../../src/core/memory/memoryMirror";
import {
  BUILT_IN_CATEGORY_TEMPLATES,
  PRESET_CUSTOM_TEMPLATES,
} from "../../src/core/schema/categoryTemplates";

describe("memoryMirror", () => {
  it("renders templates.json, MEMORY.md, PROPOSALS.md, and per-category markdown files", () => {
    const templates = [
      ...BUILT_IN_CATEGORY_TEMPLATES,
      PRESET_CUSTOM_TEMPLATES[0]!,
    ];

    const files = renderMemoryMirrorFiles({
      generatedAt: "2026-12-17T19:40:00Z",
      templates,
      extractions: [
        {
          id: 1,
          itemKey: "ITEM01",
          filename: "20260402_expert_call.pdf",
          category: "expert_call",
          subtype: "expert_interview",
          institution: "凯盛融英",
          confidence: 0.92,
          method: "text-llm",
          status: "ok",
          l1HintsJson: "{}",
          rawLlmJson: "{}",
          normalizedJson: "{}",
          suggestionsJson: JSON.stringify([
            {
              kind: "new_field",
              categoryId: "expert_call",
              key: "expert_title",
              label: "专家职级",
              sampleValue: "晶圆厂制造总监",
              rationale: "Multiple expert transcripts highlight interviewee seniority.",
            },
          ]),
          createdAt: "2026-12-17T19:35:00Z",
        },
      ],
      corrections: [
        {
          id: 1,
          itemKey: "ITEM01",
          category: "expert_call",
          fieldKey: "custom:speaker",
          aiValue: "王先生",
          userValue: "王总监",
          createdAt: "2026-12-17T19:36:00Z",
        },
      ],
      memoryNotes: [
        {
          id: 1,
          scope: "category",
          scopeKey: "expert_call",
          ruleText: "专家访谈纪要首段通常包含受访嘉宾姓氏与职务。",
          source: "auto_distilled",
          weight: 7,
          updatedAt: "2026-12-17T19:38:00Z",
        },
      ],
      proposals: [
        {
          id: 1,
          proposalKey: "add_expert_title",
          kind: "add_field",
          targetCategoryId: "expert_call",
          title: "Add field 'expert_title' to expert_call",
          rationale: "Appeared in 3 recent transcripts.",
          payloadJson: JSON.stringify({ fieldKey: "expert_title", fieldLabel: "专家职级", fieldType: "text" }),
          evidenceKeys: ["ITEM01"],
          evidenceCount: 1,
          status: "pending",
          createdAt: "2026-12-17T19:39:00Z",
        },
      ],
    });

    expect(files["templates.json"]).toBeDefined();
    expect(JSON.parse(files["templates.json"]!)).toHaveLength(6);
    expect(files["memory/MEMORY.md"]).toContain("专家访谈/调研纪要");
    expect(files["memory/MEMORY.md"]).toContain("custom:speaker");
    expect(files["memory/PROPOSALS.md"]).toContain("Add field 'expert_title' to expert_call");
    expect(files["memory/expert_call.md"]).toContain("Report-Field-speaker");
    expect(files["memory/expert_call.md"]).toContain("专家访谈纪要首段通常包含受访嘉宾姓氏与职务");
    expect(files["memory/expert_call.md"]).toContain("expert_title");
  });
});
