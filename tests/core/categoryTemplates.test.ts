import { describe, expect, it } from "vitest";
import {
  BUILT_IN_CATEGORY_TEMPLATES,
  buildDynamicReportJsonSchema,
  findCategoryTemplate,
  formatCategoryHighlights,
  parseCustomCategoryTemplates,
  PRESET_CUSTOM_TEMPLATES,
  resolveCategoryTemplates,
  sanitizeSlug,
} from "../../src/core/schema/categoryTemplates";

describe("categoryTemplates", () => {
  it("resolves 5 built-in templates with distinct field sets", () => {
    const resolved = resolveCategoryTemplates("");
    expect(resolved.map(t => t.id)).toEqual([
      "sellside_cn",
      "sellside_global",
      "consulting",
      "corporate_filing",
      "policy_thinktank",
    ]);

    const consulting = findCategoryTemplate("consulting", resolved)!;
    const keys = consulting.fields.map(f => f.key);
    expect(keys).toContain("sector");
    expect(keys).not.toContain("rating");
    expect(keys).not.toContain("targetPrice");
    expect(keys).not.toContain("analystsCerts");
  });

  it("omits customFields from dynamic JSON schema when no custom fields exist (Gemini safety)", () => {
    const schema = buildDynamicReportJsonSchema(BUILT_IN_CATEGORY_TEMPLATES);
    const props = schema.properties as Record<string, unknown>;
    expect(props.customFields).toBeUndefined();
    expect((props.category as { enum: string[] }).enum).toEqual([
      "sellside_cn",
      "sellside_global",
      "consulting",
      "corporate_filing",
      "policy_thinktank",
    ]);
  });

  it("parses custom templates, supports built-in overrides, and includes customFields in schema", () => {
    const expertPreset = PRESET_CUSTOM_TEMPLATES.find(t => t.id === "expert_call")!;
    const bpPreset = PRESET_CUSTOM_TEMPLATES.find(t => t.id === "primary_bp")!;
    const consultingOverride = {
      id: "consulting",
      label: "咨询白皮书(定制)",
      tagPrefix: "研报/咨询定制",
      description: "Custom consulting override",
      subtypes: ["industry_whitepaper", "custom_benchmark"],
      fields: [
        { key: "sector", label: "赛道", type: "text" },
        { key: "sponsor", label: "联合发布方", type: "text", isCustom: true },
      ],
    };

    const json = JSON.stringify([expertPreset, bpPreset, consultingOverride]);
    const parsed = parseCustomCategoryTemplates(json);
    expect(parsed.errors).toEqual([]);
    expect(parsed.templates).toHaveLength(3);

    const resolved = resolveCategoryTemplates(json);
    expect(resolved.map(t => t.id)).toContain("expert_call");
    expect(resolved.map(t => t.id)).toContain("primary_bp");
    expect(findCategoryTemplate("consulting", resolved)?.label).toBe("咨询白皮书(定制)");

    const schema = buildDynamicReportJsonSchema(resolved);
    const props = schema.properties as Record<string, Record<string, unknown>>;
    expect((props.category as { enum: string[] }).enum).toContain("expert_call");
    expect(props.customFields).toBeDefined();
    const customProps = props.customFields?.properties as Record<string, Record<string, unknown>>;
    expect(customProps.speaker).toBeDefined();
    expect(customProps.round?.enum).toContain("A轮");
    expect(customProps.sponsor).toBeDefined();
  });

  it("handles malformed JSON gracefully without throwing and sanitizes slugs", () => {
    expect(sanitizeSlug("  My-Custom Category! ")).toBe("my_custom_category");
    const badJson = parseCustomCategoryTemplates("{not valid");
    expect(badJson.templates).toEqual([]);
    expect(badJson.errors.length).toBeGreaterThan(0);

    const nonArray = parseCustomCategoryTemplates('{"id":"x"}');
    expect(nonArray.templates).toEqual([]);
    expect(nonArray.errors.length).toBeGreaterThan(0);
  });

  it("formats category highlights with built-in and custom fields", () => {
    const expert = PRESET_CUSTOM_TEMPLATES.find(t => t.id === "expert_call")!;
    const summary = formatCategoryHighlights(
      {
        entity: "台积电",
        sector: "半导体",
        customFields: {
          speaker: "王总（晶圆厂总监）",
          channel: "电话会",
        },
      },
      expert,
    );
    expect(summary).toContain("台积电");
    expect(summary).toContain("受访嘉宾/专家: 王总（晶圆厂总监）");
  });
});
