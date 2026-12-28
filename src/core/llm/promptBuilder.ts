import { BUILT_IN_CATEGORY_TEMPLATES } from "../schema/categoryTemplates";
import type { CategoryTemplate, L1Hints, MemoryNoteRecord, ReportCategory } from "../types";

const DEFAULT_MAX_TEXT_CHARS = 12000;

export function buildReportPrompts(input: {
  filename: string;
  l1Hints: L1Hints;
  isVisual?: boolean;
  maxTextChars?: number;
  templates?: readonly CategoryTemplate[];
  targetCategory?: ReportCategory;
  memoryNotes?: readonly MemoryNoteRecord[];
}): { systemPrompt: string; userPrompt: string } {
  const maxTextChars = Math.max(500, input.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS);
  const templates = input.templates && input.templates.length > 0
    ? input.templates
    : BUILT_IN_CATEGORY_TEMPLATES;

  const categoryLines = templates.map((tpl) => {
    const subtypes = tpl.subtypes.join(", ");
    const customFields = tpl.fields.filter((field) => field.isCustom);
    const customLines = customFields.map((field) => {
      const opts = field.options?.length ? ` (options: ${field.options.join(" | ")})` : "";
      const desc = field.description ? ` — ${field.description}` : "";
      return `    - customFields.${field.key} (${field.label}, ${field.type}${opts})${desc}`;
    });
    const parts = [
      `- "${tpl.id}" (${tpl.label}): ${tpl.description}`,
      `  Subtypes: ${subtypes}`,
    ];
    if (customLines.length > 0) {
      parts.push("  Custom Fields (populate under `customFields` object):", ...customLines);
    }
    return parts.join("\n");
  });

  const targetInstruction = input.targetCategory
    ? [
        "",
        `## Target Category Override`,
        `You MUST classify this document as category "${input.targetCategory}" and prioritize extracting all subtypes and customFields defined under "${input.targetCategory}".`,
      ]
    : [];

  const activeNotes = (input.memoryNotes ?? []).filter(
    (note) => note.source !== "rejected_proposal" && note.ruleText.trim().length > 0,
  );
  const memorySection = activeNotes.length > 0
    ? [
        "",
        "## Learned Extraction Memory (Historical Conventions)",
        ...activeNotes.map((note) => `- [${note.scope}:${note.scopeKey}] ${note.ruleText}`),
      ]
    : [];

  const systemPrompt = [
    "You are an expert financial, consulting, corporate filing, and policy report metadata extractor.",
    "Return ONLY a single valid JSON object (no markdown fences, no commentary) conforming to the provided JSON Schema (schemaVersion: 1).",
    "",
    "## Report Categories & Subtypes",
    ...categoryLines,
    "If no listed subtype fits exactly, emit a concise lowercase snake_case subtype.",
    ...targetInstruction,
    ...memorySection,
    "",
    "## Extraction & Normalization Rules",
    "1. title & shortTitle:",
    "   - title: Full cleaned report title from the cover/header without redundant broker/platform prefix noise.",
    "   - shortTitle: Concise core title (<= 30 characters preferred for Chinese, concise phrase for English) suitable for filenames and table columns.",
    "2. institution:",
    "   - Canonical issuing organization name (e.g., 中信证券, 中金公司, 华泰证券, Goldman Sachs, Morgan Stanley, McKinsey & Company, 中国人民银行).",
    "3. sector, entity, ticker, market:",
    "   - sector: Primary industry or macro topic (e.g., 电力设备与新能源, 半导体, Semiconductors, 宏观经济).",
    "   - entity: Primary covered company, asset, or subject name when applicable; omit for broad macro/industry reports unless specific.",
    "   - ticker: Exchange-suffixed ticker when identifiable (e.g., 300750.SZ, 600519.SH, 0700.HK, NVDA.US, 7203.T).",
    '   - market: One of "CN-A", "HK", "US", "GLOBAL", "EU", "JP", "OTHER" (infer from ticker/exchange/scope).',
    "4. rating, targetPrice, period:",
    "   - rating: Investment rating on sell-side reports (e.g., 强烈推荐, 买入, 增持, 中性, 减持, 卖出, Buy, Overweight, Neutral, Underweight, Sell).",
    '   - targetPrice: Target price with currency when stated (e.g., "280.00 CNY", "$150.00").',
    '   - period: Reporting or forecast period if applicable (e.g., "2025Q3", "2025H1", "2025FY", "2026-03").',
    "5. date:",
    '   - ISO 8601 format: "YYYY-MM-DD" when full date is known, or "YYYY-MM" / "YYYY" if partial.',
    "6. authors & analystsCerts:",
    "   - Chinese/CJK authors: set isChinese=true and put the full unsplit name in `name` (do NOT split surname/given name). Include `certNo` (e.g., S1010521010001) if matched.",
    "   - Western/non-CJK authors: set isChinese=false and populate `firstName`, `lastName`, and full `name`.",
    "   - analystsCerts: Array of all SAC analyst certificate numbers (S + 13 digits) found on the report.",
    "7. language & pages:",
    '   - language: One of "zh-CN", "zh-TW", "en", "mixed".',
    "   - pages: Total page count as a positive integer if known.",
    "8. abstractNote:",
    "   - Write a concise 150-300 character core thesis / executive summary in the report's primary language, capturing key findings, data points, and conclusions. Do NOT copy legal disclaimers or boilerplate.",
    "9. confidence:",
    "   - Self-assessed extraction confidence between 0.0 and 1.0.",
    "10. customFields, schemaSuggestions & Accuracy:",
    "   - If the selected category template defines `customFields.<key>`, extract each present field into the `customFields` object and omit empty ones.",
    "   - Emit `schemaSuggestions` ONLY when the document clearly introduces a recurring important field or distinct new report category not covered by current templates (at most 3 items; otherwise omit `schemaSuggestions`).",
    "   - Never fabricate missing fields; omit optional fields if not supported by the document.",
  ].join("\n");

  const { l1Hints } = input;
  const compactHints: Record<string, unknown> = {};
  if (Object.keys(l1Hints.filenameHints).length > 0) {
    compactHints["filenameHints"] = l1Hints.filenameHints;
  }
  if (l1Hints.pageCount !== undefined) {
    compactHints["pageCount"] = l1Hints.pageCount;
  }
  if (l1Hints.detectedInstitutions.length > 0) {
    compactHints["detectedInstitutions"] = l1Hints.detectedInstitutions;
  }
  if (l1Hints.detectedTickers.length > 0) {
    compactHints["detectedTickers"] = l1Hints.detectedTickers;
  }
  if (l1Hints.detectedDates.length > 0) {
    compactHints["detectedDates"] = l1Hints.detectedDates;
  }
  if (l1Hints.detectedRatings.length > 0) {
    compactHints["detectedRatings"] = l1Hints.detectedRatings;
  }
  if (l1Hints.detectedCertNos.length > 0) {
    compactHints["detectedCertNos"] = l1Hints.detectedCertNos;
  }
  compactHints["textQuality"] = l1Hints.textQuality;

  const rawText = l1Hints.textSnippet.trim();
  const truncatedText =
    rawText.length > maxTextChars
      ? `${rawText.slice(0, maxTextChars)}\n[... truncated at ${maxTextChars} chars ...]`
      : rawText;

  const userParts = [
    `Filename: ${input.filename}`,
    input.isVisual
      ? "Mode: Multimodal visual inspection of the attached cover/first pages. Read title, institution logo/header, authors, date, tables, and summary directly from the visual pages, cross-checking with any L1 hints below."
      : "Mode: Text extraction from the report content and L1 hints below.",
    "",
    "L1 Heuristic Hints:",
    JSON.stringify(compactHints, null, 2),
  ];

  if (truncatedText) {
    userParts.push("", "Extracted Text Snippet:", truncatedText);
  } else if (input.isVisual) {
    userParts.push("", "Extracted Text Snippet: (empty or scanned PDF — rely on attached visual pages)");
  }

  return {
    systemPrompt,
    userPrompt: userParts.join("\n"),
  };
}
