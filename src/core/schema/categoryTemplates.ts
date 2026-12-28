import type {
  BuiltInReportCategory,
  CategoryFieldDefinition,
  CategoryNativeItemType,
  CategoryTemplate,
  ExtraReportFields,
} from "../types";

export const BUILT_IN_CATEGORY_FIELD_KEYS = new Set<string>([
  "entity",
  "ticker",
  "market",
  "sector",
  "rating",
  "targetPrice",
  "period",
  "analystsCerts",
]);

const VALID_FIELD_TYPES = new Set(["text", "select", "number", "date"]);
const VALID_NATIVE_ITEM_TYPES = new Set<CategoryNativeItemType>([
  "report",
  "document",
  "presentation",
  "interview",
]);

const REPORT_MARKETS_ENUM = ["CN-A", "HK", "US", "GLOBAL", "EU", "JP", "OTHER"] as const;

export const STANDARD_BUILT_IN_FIELDS: Record<string, CategoryFieldDefinition> = {
  entity: {
    key: "entity",
    label: "标的/主体",
    type: "text",
    description: "Primary covered company, asset, or subject name.",
  },
  ticker: {
    key: "ticker",
    label: "证券代码",
    type: "text",
    description: "Exchange-suffixed ticker symbol (e.g., 600519.SH, NVDA.US).",
  },
  market: {
    key: "market",
    label: "所属市场",
    type: "select",
    options: [...REPORT_MARKETS_ENUM],
    description: "Target equity or macro market.",
  },
  sector: {
    key: "sector",
    label: "所属行业",
    type: "text",
    description: "Primary industry sector or macro topic.",
  },
  rating: {
    key: "rating",
    label: "投资评级",
    type: "text",
    description: "Sell-side investment rating (e.g., 买入, 增持, Buy, Overweight).",
  },
  targetPrice: {
    key: "targetPrice",
    label: "目标价",
    type: "text",
    description: "Target price with currency (e.g., 280.00 CNY, $150.00).",
  },
  period: {
    key: "period",
    label: "报告期",
    type: "text",
    description: "Reporting or forecast period (e.g., 2025Q3, 2025FY).",
  },
  analystsCerts: {
    key: "analystsCerts",
    label: "分析师执业编号",
    type: "text",
    description: "SAC analyst certificate numbers (comma-separated).",
  },
};

function f(key: keyof typeof STANDARD_BUILT_IN_FIELDS): CategoryFieldDefinition {
  const def = STANDARD_BUILT_IN_FIELDS[key]!;
  return {
    ...def,
    ...(def.options ? { options: [...def.options] } : {}),
  };
}

export const BUILT_IN_CATEGORY_TEMPLATES: readonly CategoryTemplate[] = [
  {
    id: "sellside_cn",
    label: "国内卖方研报",
    tagPrefix: "研报/国内卖方",
    description:
      "Chinese mainland & HK-focused broker/sell-side equity, sector, macro, fixed-income, or quant research reports.",
    subtypes: [
      "company_initiation",
      "company_update",
      "earnings_review",
      "sector_deep_dive",
      "sector_weekly",
      "macro_strategy",
      "fixed_income",
      "quant_strategy",
      "morning_note",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: true,
    builtIn: true,
    fields: [
      f("entity"),
      f("ticker"),
      f("market"),
      f("sector"),
      f("rating"),
      f("targetPrice"),
      f("period"),
      f("analystsCerts"),
    ],
  },
  {
    id: "sellside_global",
    label: "海外投行研报",
    tagPrefix: "研报/海外投行",
    description:
      "Global/offshore investment bank & institutional sell-side research (Goldman Sachs, Morgan Stanley, JPMorgan, UBS, BofA, Citi, etc.).",
    subtypes: [
      "equity_research",
      "initiation",
      "earnings_note",
      "industry_primer",
      "global_macro",
      "fx_rates",
      "credit_research",
      "strategy_outlook",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: true,
    builtIn: true,
    fields: [
      f("entity"),
      f("ticker"),
      f("market"),
      f("sector"),
      f("rating"),
      f("targetPrice"),
      f("period"),
    ],
  },
  {
    id: "consulting",
    label: "咨询与行业研究",
    tagPrefix: "研报/咨询研究",
    description:
      "Management consulting, market research, and industry whitepapers (McKinsey, BCG, Bain, Gartner, IDC, iResearch, QuestMobile, Deloitte, etc.).",
    subtypes: [
      "industry_whitepaper",
      "market_sizing",
      "survey_report",
      "benchmark_study",
      "annual_outlook",
      "case_study",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: false,
    builtIn: true,
    fields: [f("sector"), f("market"), f("entity"), f("period")],
  },
  {
    id: "corporate_filing",
    label: "公司公告与财报",
    tagPrefix: "研报/公司公告",
    description:
      "Listed-company regulatory filings, annual/interim/quarterly reports, prospectuses, earnings releases, investor decks, and ESG reports.",
    subtypes: [
      "annual_report",
      "interim_report",
      "quarterly_report",
      "prospectus",
      "earnings_release",
      "investor_deck",
      "bond_prospectus",
      "esg_report",
      "material_announcement",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: true,
    builtIn: true,
    fields: [f("entity"), f("ticker"), f("market"), f("sector"), f("period")],
  },
  {
    id: "policy_thinktank",
    label: "政策与智库报告",
    tagPrefix: "研报/政策智库",
    description:
      "Central bank, government agency, multilateral organization, and think-tank publications (PBOC, Fed, IMF, World Bank, BIS, NDRC, etc.).",
    subtypes: [
      "policy_brief",
      "monetary_report",
      "regulatory_consultation",
      "working_paper",
      "economic_outlook",
      "statistical_bulletin",
      "whitepaper",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: false,
    builtIn: true,
    fields: [f("market"), f("sector"), f("period"), f("entity")],
  },
];

export const PRESET_CUSTOM_TEMPLATES: readonly CategoryTemplate[] = [
  {
    id: "expert_call",
    label: "专家访谈/调研纪要",
    tagPrefix: "研报/专家纪要",
    description:
      "Expert interview notes, management calls, channel checks, and industry conference call transcripts.",
    subtypes: [
      "expert_interview",
      "management_call",
      "channel_check",
      "conference_notes",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: false,
    fields: [
      f("entity"),
      f("sector"),
      f("period"),
      {
        key: "speaker",
        label: "受访嘉宾/专家",
        type: "text",
        isCustom: true,
        description: "Name, title, or role of the interviewed expert or management speaker.",
      },
      {
        key: "channel",
        label: "纪要渠道/机构",
        type: "text",
        isCustom: true,
        description: "Organizing broker, expert network, or conference source (e.g., GLG, 凯盛, 券商电话会).",
      },
      {
        key: "topic",
        label: "核心议题",
        type: "text",
        isCustom: true,
        description: "Concise core discussion topic or supply-chain focus.",
      },
    ],
  },
  {
    id: "primary_bp",
    label: "一级市场 BP / 项目资料",
    tagPrefix: "研报/一级项目",
    description:
      "Primary market pitch decks, private company business plans, due diligence memos, and investment memos.",
    subtypes: [
      "pitch_deck",
      "dd_memo",
      "investment_memo",
      "industry_map",
    ],
    zoteroItemType: "report",
    requiresInstitutionAndDate: false,
    fields: [
      f("entity"),
      f("sector"),
      f("market"),
      {
        key: "round",
        label: "融资轮次",
        type: "select",
        isCustom: true,
        options: ["天使轮", "Pre-A", "A轮", "B轮", "C轮", "Pre-IPO", "并购", "其他"],
        description: "Current or target financing round.",
      },
      {
        key: "valuation",
        label: "估值/融资金额",
        type: "text",
        isCustom: true,
        description: "Pre/post-money valuation or target fundraising amount with currency.",
      },
      {
        key: "lead_investor",
        label: "领投方/机构",
        type: "text",
        isCustom: true,
        description: "Lead investor or financial advisor mentioned in the deck.",
      },
    ],
  },
];

export const DEFAULT_VISIBLE_FIELDS: readonly CategoryFieldDefinition[] = [
  f("entity"),
  f("ticker"),
  f("market"),
  f("sector"),
  f("rating"),
  f("targetPrice"),
  f("period"),
];

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "";
  const startsWithAlnum = /^[a-z0-9]/.test(cleaned) ? cleaned : `f_${cleaned}`;
  return startsWithAlnum.slice(0, 40);
}

function normalizeFieldDefinition(raw: unknown): CategoryFieldDefinition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const rawKey = typeof rec.key === "string" ? rec.key.trim() : "";
  if (!rawKey) return null;

  const isBuiltIn = BUILT_IN_CATEGORY_FIELD_KEYS.has(rawKey);
  const key = isBuiltIn ? rawKey : sanitizeSlug(rawKey);
  if (!key) return null;

  const label = typeof rec.label === "string" && rec.label.trim()
    ? rec.label.trim()
    : (STANDARD_BUILT_IN_FIELDS[key]?.label ?? key);

  const rawType = typeof rec.type === "string" ? rec.type.trim().toLowerCase() : "text";
  const type = VALID_FIELD_TYPES.has(rawType)
    ? (rawType as CategoryFieldDefinition["type"])
    : "text";

  const options = Array.isArray(rec.options)
    ? rec.options
        .filter((o): o is string => typeof o === "string")
        .map(o => o.trim())
        .filter(Boolean)
    : undefined;

  const description = typeof rec.description === "string" && rec.description.trim()
    ? rec.description.trim()
    : STANDARD_BUILT_IN_FIELDS[key]?.description;

  const isCustom = typeof rec.isCustom === "boolean"
    ? (isBuiltIn ? false : rec.isCustom)
    : !isBuiltIn;

  return {
    key,
    label,
    type,
    ...(description ? { description } : {}),
    ...(options && options.length > 0 ? { options } : {}),
    ...(isCustom ? { isCustom: true } : {}),
    ...(rec.required === true ? { required: true } : {}),
  };
}

export function parseCustomCategoryTemplates(
  json: string,
): { templates: CategoryTemplate[]; errors: string[] } {
  const trimmed = typeof json === "string" ? json.trim() : "";
  if (!trimmed) {
    return { templates: [], errors: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return {
      templates: [],
      errors: [error instanceof Error ? error.message : String(error)],
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      templates: [],
      errors: ["Custom category templates JSON must be an array."],
    };
  }

  const templates: CategoryTemplate[] = [];
  const errors: string[] = [];
  const seenIds = new Set<string>();

  parsed.forEach((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`Entry #${index + 1} must be an object.`);
      return;
    }
    const rec = entry as Record<string, unknown>;
    const id = sanitizeSlug(typeof rec.id === "string" ? rec.id : "");
    if (!id) {
      errors.push(`Entry #${index + 1} is missing a valid ASCII slug 'id'.`);
      return;
    }
    if (seenIds.has(id)) {
      errors.push(`Duplicate category id '${id}'.`);
      return;
    }
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    if (!label) {
      errors.push(`Category '${id}' is missing a 'label'.`);
      return;
    }

    const tagPrefix = typeof rec.tagPrefix === "string" && rec.tagPrefix.trim()
      ? rec.tagPrefix.trim()
      : `研报/${label}`;
    const description = typeof rec.description === "string" ? rec.description.trim() : label;
    const subtypes = Array.isArray(rec.subtypes)
      ? Array.from(
          new Set(
            rec.subtypes
              .filter((s): s is string => typeof s === "string")
              .map(s => sanitizeSlug(s))
              .filter(Boolean),
          ),
        )
      : [];
    if (subtypes.length === 0) {
      subtypes.push("general");
    }

    const rawItemType = typeof rec.zoteroItemType === "string"
      ? (rec.zoteroItemType.trim() as CategoryNativeItemType)
      : "report";
    const zoteroItemType = VALID_NATIVE_ITEM_TYPES.has(rawItemType) ? rawItemType : "report";

    const rawFields = Array.isArray(rec.fields) ? rec.fields : [];
    const fields: CategoryFieldDefinition[] = [];
    const seenFields = new Set<string>();
    for (const rf of rawFields) {
      const normalized = normalizeFieldDefinition(rf);
      if (normalized && !seenFields.has(normalized.key)) {
        seenFields.add(normalized.key);
        fields.push(normalized);
      }
    }

    seenIds.add(id);
    templates.push({
      id,
      label,
      tagPrefix,
      description,
      subtypes,
      zoteroItemType,
      fields,
      ...(typeof rec.requiresInstitutionAndDate === "boolean"
        ? { requiresInstitutionAndDate: rec.requiresInstitutionAndDate }
        : {}),
      builtIn: BUILT_IN_CATEGORY_TEMPLATES.some(t => t.id === id),
    });
  });

  return { templates, errors };
}

export function resolveCategoryTemplates(customTemplatesJson?: string): CategoryTemplate[] {
  const { templates: customTemplates } = parseCustomCategoryTemplates(customTemplatesJson ?? "");
  const customById = new Map(customTemplates.map(t => [t.id, t]));
  const result: CategoryTemplate[] = [];

  for (const builtIn of BUILT_IN_CATEGORY_TEMPLATES) {
    const override = customById.get(builtIn.id);
    if (override) {
      result.push({ ...override, builtIn: true });
      customById.delete(builtIn.id);
    } else {
      result.push({
        ...builtIn,
        subtypes: [...builtIn.subtypes],
        fields: builtIn.fields.map(field => ({
          ...field,
          ...(field.options ? { options: [...field.options] } : {}),
        })),
      });
    }
  }

  for (const custom of customById.values()) {
    result.push(custom);
  }

  return result;
}

export function findCategoryTemplate(
  categoryId: string | undefined,
  templates: readonly CategoryTemplate[] = BUILT_IN_CATEGORY_TEMPLATES,
): CategoryTemplate | undefined {
  if (!categoryId) return undefined;
  const trimmed = categoryId.trim();
  return templates.find(t => t.id === trimmed);
}

export function isBuiltInCategory(id: string): id is BuiltInReportCategory {
  return BUILT_IN_CATEGORY_TEMPLATES.some(t => t.id === id);
}

export function buildDynamicReportJsonSchema(
  templates: readonly CategoryTemplate[] = BUILT_IN_CATEGORY_TEMPLATES,
): Record<string, unknown> {
  const activeTemplates = templates.length > 0 ? templates : BUILT_IN_CATEGORY_TEMPLATES;
  const categoryIds = activeTemplates.map(t => t.id);

  const customFieldProps: Record<string, Record<string, unknown>> = {};
  for (const tpl of activeTemplates) {
    for (const field of tpl.fields) {
      if (!field.isCustom) continue;
      if (!customFieldProps[field.key]) {
        const prop: Record<string, unknown> = {
          type: "string",
          description: field.description
            ? `${field.label}: ${field.description}`
            : field.label,
        };
        if (field.type === "select" && field.options && field.options.length > 0) {
          prop.enum = [...field.options];
        }
        customFieldProps[field.key] = prop;
      }
    }
  }

  const properties: Record<string, unknown> = {
    category: {
      type: "string",
      enum: categoryIds,
      description: "Top-level report classification ID from the configured categories.",
    },
    subtype: {
      type: "string",
      description: "Canonical lowercase snake_case subtype for the chosen category.",
    },
    title: {
      type: "string",
      description: "Full cleaned report title without redundant prefix noise.",
    },
    shortTitle: {
      type: "string",
      description: "Concise core title suitable for display and file naming (<= 30 chars preferred).",
    },
    authors: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          isChinese: { type: "boolean" },
          firstName: { type: "string" },
          lastName: { type: "string" },
          certNo: { type: "string" },
        },
        required: ["name"],
      },
    },
    institution: {
      type: "string",
      description: "Issuing broker, investment bank, consulting firm, company, or policy body.",
    },
    date: {
      type: "string",
      description: "Publication date in ISO YYYY-MM-DD, YYYY-MM, or YYYY format.",
    },
    seriesTitle: { type: "string" },
    reportNumber: { type: "string" },
    place: { type: "string" },
    pages: { type: "integer" },
    language: {
      type: "string",
      enum: ["zh-CN", "zh-TW", "en", "mixed"],
    },
    abstractNote: {
      type: "string",
      description: "150-300 character core thesis or executive summary.",
    },
    entity: { type: "string" },
    ticker: { type: "string" },
    market: {
      type: "string",
      enum: [...REPORT_MARKETS_ENUM],
    },
    sector: { type: "string" },
    rating: { type: "string" },
    targetPrice: { type: "string" },
    period: { type: "string" },
    analystsCerts: {
      type: "array",
      items: { type: "string" },
    },
    confidence: {
      type: "number",
      description: "Extraction confidence score between 0 and 1.",
    },
  };

  // Gemini rejects object schemas with empty `properties: {}`.
  // Only include `customFields` when at least one custom field exists across active templates.
  if (Object.keys(customFieldProps).length > 0) {
    properties.customFields = {
      type: "object",
      additionalProperties: false,
      description: "Category-specific custom fields for the chosen category template.",
      properties: customFieldProps,
    };
  }

  properties.schemaSuggestions = {
    type: "array",
    description:
      "Optional schema improvement observations emitted ONLY when important recurring document attributes or a missing report category are not covered by current templates.",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        kind: {
          type: "string",
          enum: ["new_category", "new_field", "new_subtype", "new_alias"],
        },
        categoryId: { type: "string" },
        key: { type: "string" },
        label: { type: "string" },
        sampleValue: { type: "string" },
        rationale: { type: "string" },
      },
      required: ["kind", "key", "rationale"],
    },
  };

  return {
    type: "object",
    additionalProperties: false,
    properties,
    required: [
      "category",
      "subtype",
      "title",
      "shortTitle",
      "authors",
      "institution",
      "date",
      "language",
      "abstractNote",
      "confidence",
    ],
  };
}

export function formatCategoryHighlights(
  fields: Partial<ExtraReportFields>,
  template?: CategoryTemplate,
): string {
  const parts: string[] = [];

  if (fields.entity) {
    parts.push(fields.ticker ? `${fields.entity} (${fields.ticker})` : fields.entity);
  } else if (fields.ticker) {
    parts.push(fields.ticker);
  }

  if (fields.rating) {
    parts.push(fields.targetPrice ? `${fields.rating} · ${fields.targetPrice}` : fields.rating);
  } else if (fields.targetPrice) {
    parts.push(fields.targetPrice);
  }

  if (fields.sector && parts.length < 3) {
    parts.push(fields.sector);
  }

  if (fields.period && parts.length < 3) {
    parts.push(fields.period);
  }

  if (fields.customFields) {
    const orderedKeys = template
      ? template.fields.filter(field => field.isCustom).map(field => field.key)
      : Object.keys(fields.customFields);

    for (const key of orderedKeys) {
      if (parts.length >= 4) break;
      const val = fields.customFields[key]?.trim();
      if (!val) continue;
      const label = template?.fields.find(field => field.key === key)?.label;
      parts.push(label ? `${label}: ${val}` : val);
    }
  }

  return parts.join(" | ");
}
