import type {
  CategoryTemplate,
  ExtractionMemoryRecord,
  MemoryNoteRecord,
  SchemaSuggestion,
  TemplateProposalRecord,
  UserCorrectionRecord,
} from "../types";

export interface MemoryMirrorSnapshot {
  generatedAt: string;
  templates: CategoryTemplate[];
  extractions: ExtractionMemoryRecord[];
  corrections: UserCorrectionRecord[];
  memoryNotes: MemoryNoteRecord[];
  proposals: TemplateProposalRecord[];
}

function parseSuggestions(raw: string): SchemaSuggestion[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SchemaSuggestion[]) : [];
  } catch {
    return [];
  }
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim();
}

function renderGlobalMemoryMd(snapshot: MemoryMirrorSnapshot): string {
  const lines: string[] = [
    "# Zotero Report Meta — 记忆与约定总览 (MEMORY)",
    "",
    `> Updated: ${snapshot.generatedAt}`,
    "",
    `- 生效类目模板数: **${snapshot.templates.length}**`,
    `- 累计抽取记忆数: **${snapshot.extractions.length}**`,
    `- 人工纠偏记录数: **${snapshot.corrections.length}**`,
    `- 提炼经验规则数: **${snapshot.memoryNotes.filter(n => n.source !== "rejected_proposal").length}**`,
    `- 待审模板提案数: **${snapshot.proposals.filter(p => p.status === "pending").length}**`,
    "",
    "## 1. 当前生效研报类目",
    "",
    "| 类目 ID | 显示名称 | 标签前缀 | 底层类型 | 自定义字段 |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const tpl of snapshot.templates) {
    const customKeys = tpl.fields.filter(f => f.isCustom).map(f => f.key).join(", ") || "—";
    lines.push(
      `| \`${escapeCell(tpl.id)}\` | ${escapeCell(tpl.label)} | \`${escapeCell(tpl.tagPrefix)}\` | \`${tpl.zoteroItemType ?? "report"}\` | ${escapeCell(customKeys)} |`,
    );
  }

  const activeNotes = snapshot.memoryNotes.filter(n => n.source !== "rejected_proposal");
  lines.push("", "## 2. AI 提炼规则与人工约定", "");
  if (activeNotes.length === 0) {
    lines.push("_暂无规则记忆。_");
  } else {
    for (const note of activeNotes) {
      lines.push(`- **[${note.scope}:${note.scopeKey}]** (weight=${note.weight}, ${note.source}) ${note.ruleText}`);
    }
  }

  lines.push("", "## 3. 最近人工纠偏记录（最多 20 条）", "");
  const recentCorrections = snapshot.corrections.slice(0, 20);
  if (recentCorrections.length === 0) {
    lines.push("_暂无人工纠偏记录。_");
  } else {
    lines.push("| 时间 | 条目 Key | 类目 | 字段 | AI 原值 | 人工修正值 |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const c of recentCorrections) {
      lines.push(
        `| ${escapeCell(c.createdAt)} | \`${escapeCell(c.itemKey)}\` | \`${escapeCell(c.category)}\` | \`${escapeCell(c.fieldKey)}\` | ${escapeCell(c.aiValue || "—")} | ${escapeCell(c.userValue || "—")} |`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

function renderProposalsMd(proposals: readonly TemplateProposalRecord[]): string {
  const lines: string[] = [
    "# Zotero Report Meta — AI 模板演化提案 (PROPOSALS)",
    "",
  ];

  const groups: Array<{ status: TemplateProposalRecord["status"]; title: string }> = [
    { status: "pending", title: "待审批提案 (Pending)" },
    { status: "approved", title: "已批准提案 (Approved)" },
    { status: "rejected", title: "已拒绝提案 (Rejected)" },
  ];

  for (const group of groups) {
    const list = proposals.filter(p => p.status === group.status);
    lines.push(`## ${group.title} (${list.length})`, "");
    if (list.length === 0) {
      lines.push("_无_", "");
      continue;
    }
    for (const p of list) {
      lines.push(`### [${p.kind}] ${p.title}`);
      lines.push(`- Proposal Key: \`${p.proposalKey}\``);
      if (p.targetCategoryId) {
        lines.push(`- Target Category: \`${p.targetCategoryId}\``);
      }
      lines.push(`- Evidence (${p.evidenceCount}): ${p.evidenceKeys.join(", ") || "—"}`);
      lines.push(`- Rationale: ${p.rationale}`);
      lines.push(`- Payload: \`${p.payloadJson}\``);
      if (p.resolvedAt) {
        lines.push(`- Resolved At: ${p.resolvedAt}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function renderCategoryMemoryMd(
  tpl: CategoryTemplate,
  snapshot: MemoryMirrorSnapshot,
): string {
  const lines: string[] = [
    `# ${tpl.label} (\`${tpl.id}\`)`,
    "",
    `- **标签前缀**: \`${tpl.tagPrefix}\``,
    `- **底层 Zotero 类型**: \`${tpl.zoteroItemType ?? "report"}\``,
    `- **提取说明**: ${tpl.description}`,
    `- **细分类型**: ${tpl.subtypes.map(s => `\`${s}\``).join(", ")}`,
    "",
    "## 字段模板",
    "",
    "| 字段 Key | 显示名 | 类型 | Extra 键名 | 说明 / 选项 |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const field of tpl.fields) {
    const extraKey = field.isCustom ? `Report-Field-${field.key}` : `Report-${field.key}`;
    const detail = field.options?.length
      ? `选项: ${field.options.join(" / ")}`
      : (field.description ?? "—");
    lines.push(
      `| \`${escapeCell(field.key)}\` | ${escapeCell(field.label)} | \`${field.type}\` | \`${escapeCell(extraKey)}\` | ${escapeCell(detail)} |`,
    );
  }

  const catNotes = snapshot.memoryNotes.filter(
    n => n.source !== "rejected_proposal" && n.scope === "category" && n.scopeKey === tpl.id,
  );
  lines.push("", "## 类目专属经验记忆", "");
  if (catNotes.length === 0) {
    lines.push("_暂无类目专属规则。_");
  } else {
    for (const note of catNotes) {
      lines.push(`- (weight=${note.weight}) ${note.ruleText}`);
    }
  }

  const catExtractions = snapshot.extractions.filter(e => e.category === tpl.id);
  const suggestions: Array<{ filename: string; suggestion: SchemaSuggestion }> = [];
  for (const ext of catExtractions) {
    for (const s of parseSuggestions(ext.suggestionsJson)) {
      suggestions.push({ filename: ext.filename, suggestion: s });
    }
  }

  lines.push("", "## 最近抽取观察与未映射字段建议", "");
  if (suggestions.length === 0) {
    lines.push("_暂无未映射字段建议。_");
  } else {
    for (const item of suggestions.slice(0, 15)) {
      lines.push(
        `- **${item.suggestion.kind}** \`${item.suggestion.key}\` (${item.filename}): ${item.suggestion.rationale}${item.suggestion.sampleValue ? ` — 示例: \`${item.suggestion.sampleValue}\`` : ""}`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

export function renderMemoryMirrorFiles(snapshot: MemoryMirrorSnapshot): Record<string, string> {
  const files: Record<string, string> = {};

  files["templates.json"] = JSON.stringify(snapshot.templates, null, 2);
  files["memory/MEMORY.md"] = renderGlobalMemoryMd(snapshot);
  files["memory/PROPOSALS.md"] = renderProposalsMd(snapshot.proposals);

  for (const tpl of snapshot.templates) {
    const safeId = tpl.id.replace(/[^a-zA-Z0-9_-]/g, "_");
    files[`memory/${safeId}.md`] = renderCategoryMemoryMd(tpl, snapshot);
  }

  return files;
}
