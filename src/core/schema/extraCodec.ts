import type {
  ExtraReportFields,
  RecognitionMethod,
  RecognitionStatus,
  ReportCategory,
  ReportMarket,
  ReportMetadata,
} from "../types";
import { sanitizeSlug } from "./categoryTemplates";
import { REPORT_MARKETS } from "./taxonomy";
import { cleanFieldLocks } from "./fieldLocks";

const RECOGNITION_METHODS: readonly RecognitionMethod[] = [
  "heuristic-only",
  "text-llm",
  "vlm-pdf",
  "vlm-image",
];

const RECOGNITION_STATUSES: readonly RecognitionStatus[] = [
  "ok",
  "needs_review",
  "failed",
  "locked",
];

const EXTRA_KEY_TO_FIELD: Record<string, keyof ExtraReportFields> = {
  "report-schema": "schemaVersion",
  "report-locked-fields": "lockedFields",
  "report-category": "category",
  "report-subtype": "subtype",
  "report-entity": "entity",
  "report-ticker": "ticker",
  "report-market": "market",
  "report-sector": "sector",
  "report-rating": "rating",
  "report-target-price": "targetPrice",
  "report-period": "period",
  "report-analysts-certs": "analystsCerts",
  "report-confidence": "confidence",
  "report-method": "method",
  "report-status": "status",
  "report-file-hash": "fileHash",
};

const FIELD_SERIALIZATION_ORDER: ReadonlyArray<{
  field: keyof ExtraReportFields;
  key: string;
}> = [
  { field: "schemaVersion", key: "Report-Schema" },
  { field: "lockedFields", key: "Report-Locked-Fields" },
  { field: "category", key: "Report-Category" },
  { field: "subtype", key: "Report-Subtype" },
  { field: "entity", key: "Report-Entity" },
  { field: "ticker", key: "Report-Ticker" },
  { field: "market", key: "Report-Market" },
  { field: "sector", key: "Report-Sector" },
  { field: "rating", key: "Report-Rating" },
  { field: "targetPrice", key: "Report-Target-Price" },
  { field: "period", key: "Report-Period" },
  { field: "analystsCerts", key: "Report-Analysts-Certs" },
  { field: "confidence", key: "Report-Confidence" },
  { field: "method", key: "Report-Method" },
  { field: "status", key: "Report-Status" },
  { field: "fileHash", key: "Report-File-Hash" },
];

const CUSTOM_FIELD_PREFIX = "report-field-";

function isReportLine(line: string): boolean {
  return /^report-[a-z0-9_-]+\s*:/i.test(line.trimStart());
}

export function parseExtraReportFields(extra: string): Partial<ExtraReportFields> {
  const result: Partial<ExtraReportFields> = {};
  if (!extra) {
    return result;
  }

  const lines = extra.split(/\r?\n/);
  for (const line of lines) {
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) {
      continue;
    }

    const rawKey = line.slice(0, colonIdx).trim().toLowerCase();
    const rawVal = line.slice(colonIdx + 1).trim();
    if (!rawVal) {
      continue;
    }

    if (rawKey.startsWith(CUSTOM_FIELD_PREFIX)) {
      const slug = sanitizeSlug(rawKey.slice(CUSTOM_FIELD_PREFIX.length));
      if (slug) {
        result.customFields ??= {};
        result.customFields[slug] = rawVal;
      }
      continue;
    }

    const field = EXTRA_KEY_TO_FIELD[rawKey];
    if (!field) {
      continue;
    }

    switch (field) {
      case "lockedFields": {
        const locks = cleanFieldLocks(rawVal.split(","));
        if (locks.length) result.lockedFields = locks;
        break;
      }
      case "schemaVersion": {
        const parsed = Number.parseInt(rawVal, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          result.schemaVersion = parsed;
        }
        break;
      }
      case "category": {
        const sanitizedCategory = sanitizeSlug(rawVal);
        if (sanitizedCategory) {
          result.category = sanitizedCategory as ReportCategory;
        }
        break;
      }
      case "market": {
        if ((REPORT_MARKETS as readonly string[]).includes(rawVal)) {
          result.market = rawVal as ReportMarket;
        }
        break;
      }
      case "analystsCerts": {
        const certs = rawVal
          .split(",")
          .map((token) => token.trim())
          .filter(Boolean);
        if (certs.length > 0) {
          result.analystsCerts = certs;
        }
        break;
      }
      case "confidence": {
        const num = Number.parseFloat(rawVal);
        if (Number.isFinite(num)) {
          result.confidence = Math.max(0, Math.min(1, num));
        }
        break;
      }
      case "method": {
        if ((RECOGNITION_METHODS as readonly string[]).includes(rawVal)) {
          result.method = rawVal as RecognitionMethod;
        }
        break;
      }
      case "status": {
        if ((RECOGNITION_STATUSES as readonly string[]).includes(rawVal)) {
          result.status = rawVal as RecognitionStatus;
        }
        break;
      }
      case "subtype":
      case "entity":
      case "ticker":
      case "sector":
      case "rating":
      case "targetPrice":
      case "period":
      case "fileHash": {
        result[field] = rawVal;
        break;
      }
    }
  }

  return result;
}

function formatExtraFieldValue(
  field: keyof ExtraReportFields,
  value: ExtraReportFields[keyof ExtraReportFields],
): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (field === "schemaVersion") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return null;
    }
    return String(Math.trunc(value));
  }

  if (field === "confidence") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return null;
    }
    return Math.max(0, Math.min(1, value)).toFixed(2);
  }

  if (field === "lockedFields") {
    return Array.isArray(value) ? cleanFieldLocks(value).join(", ") || null : null;
  }
  if (field === "analystsCerts") {
    if (!Array.isArray(value)) {
      return null;
    }
    const cleaned = value.map((item) => item.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned.join(", ") : null;
  }

  if (typeof value === "string") {
    const trimmed = value.replace(/[\r\n]+/g, " ").trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  return null;
}

// Local replay should touch only the two normalized values shown in the preview.
// Preserve other Report-* lines, including unknown keys from later schema versions.
export function updateNormalizedExtra(
  existing: string,
  fields: Pick<ExtraReportFields, "sector" | "rating">,
): string {
  const previous = parseExtraReportFields(existing);
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing ? existing.split(/\r?\n/) : [];
  for (const { field, key } of FIELD_SERIALIZATION_ORDER) {
    if (field !== "sector" && field !== "rating") continue;
    if (previous[field] === fields[field]) continue;
    const value = formatExtraFieldValue(field, fields[field]);
    let found = false;
    for (let i = lines.length - 1; i >= 0; i--) {
      const current = lines[i]!;
      const colon = current.indexOf(":");
      if (colon < 0 || current.slice(0, colon).trim().toLowerCase() !== key.toLowerCase()) continue;
      if (!found && value !== null) lines[i] = `${key}: ${value}`;
      else lines.splice(i, 1);
      found = true;
    }
    if (!found && value !== null) lines.push(`${key}: ${value}`);
  }
  return lines.join(eol);
}

export function mergeExtraReportFields(
  existingExtra: string,
  fields: ExtraReportFields,
): string {
  const eol = existingExtra.includes("\r\n") ? "\r\n" : "\n";
  const preservedLines = existingExtra
    ? existingExtra.split(/\r?\n/).filter((line) => !isReportLine(line))
    : [];

  // Trim trailing empty lines so we don't accumulate blank lines across repeated updates
  while (preservedLines.length > 0 && preservedLines[preservedLines.length - 1] === "") {
    preservedLines.pop();
  }

  const reportLines: string[] = [];
  for (const { field, key } of FIELD_SERIALIZATION_ORDER) {
    const formatted = formatExtraFieldValue(field, fields[field]);
    if (formatted !== null) {
      reportLines.push(`${key}: ${formatted}`);
    }
  }

  if (fields.customFields) {
    const entries = Object.entries(fields.customFields)
      .map(([rawKey, rawValue]) => [sanitizeSlug(rawKey), rawValue.replace(/[\r\n]+/g, " ").trim()] as const)
      .filter(([key, value]) => Boolean(key) && Boolean(value))
      .sort(([a], [b]) => a.localeCompare(b));
    for (const [key, value] of entries) {
      reportLines.push(`Report-Field-${key}: ${value}`);
    }
  }

  return [...preservedLines, ...reportLines].join(eol);
}

export function reportMetadataToExtraFields(meta: ReportMetadata): ExtraReportFields {
  const fields: ExtraReportFields = {
    schemaVersion: meta.schemaVersion,
    category: meta.category,
    subtype: meta.subtype,
    confidence: meta.confidence,
    method: meta.method,
    status: meta.status,
  };

  if (meta.entity) fields.entity = meta.entity;
  if (meta.ticker) fields.ticker = meta.ticker;
  if (meta.market) fields.market = meta.market;
  if (meta.sector) fields.sector = meta.sector;
  if (meta.rating) fields.rating = meta.rating;
  if (meta.targetPrice) fields.targetPrice = meta.targetPrice;
  if (meta.period) fields.period = meta.period;
  if (meta.analystsCerts && meta.analystsCerts.length > 0) {
    fields.analystsCerts = [...meta.analystsCerts];
  }
  if (meta.customFields) {
    const cleanedCustom: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(meta.customFields)) {
      const slug = sanitizeSlug(rawKey);
      const val = typeof rawVal === "string" ? rawVal.trim() : "";
      if (slug && val) {
        cleanedCustom[slug] = val;
      }
    }
    if (Object.keys(cleanedCustom).length > 0) {
      fields.customFields = cleanedCustom;
    }
  }
  if (meta.fileHash) fields.fileHash = meta.fileHash;

  return fields;
}

export function isLockedInExtra(extra: string): boolean {
  return parseExtraReportFields(extra).status === "locked";
}
