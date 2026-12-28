import type { ReportMetadata } from "../types";
import {
  DEFAULT_RENAME_MAX_LENGTH,
  DEFAULT_RENAME_TEMPLATE,
} from "../types";

const FORBIDDEN_FILENAME_CHARS_RE = /[\\/:*?"<>|]+/g;

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 32) {
      out += value[i];
    }
  }
  return out;
}

function sanitizeFilenamePart(value: string): string {
  return stripControlChars(value)
    .replace(FORBIDDEN_FILENAME_CHARS_RE, "_")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateCodePoints(str: string, maxLength: number): string {
  if (maxLength <= 0) {
    return "";
  }
  const chars = Array.from(str);
  if (chars.length <= maxLength) {
    return str;
  }
  return chars.slice(0, maxLength).join("").replace(/[\s._-]+$/g, "");
}

export function formatReportFilename(
  meta: ReportMetadata,
  options?: {
    template?: string;
    maxLength?: number;
    extension?: string;
  },
): string {
  const template = options?.template?.trim() || DEFAULT_RENAME_TEMPLATE;
  const maxLength = Math.max(10, options?.maxLength ?? DEFAULT_RENAME_MAX_LENGTH);
  const rawExt = options?.extension === undefined ? ".pdf" : options.extension.trim();
  const ext = rawExt ? (rawExt.startsWith(".") ? rawExt : `.${rawExt}`) : "";

  const yearMatch = meta.date.match(/^(\d{4})/);
  const year = yearMatch?.[1] ?? "";
  const shortTitle = meta.shortTitle || meta.title || "";
  const subject = meta.entity || meta.sector || shortTitle;

  const tokens: Record<string, string> = {
    date: meta.date || "",
    year,
    institution: meta.institution || "",
    category: meta.category || "",
    subtype: meta.subtype || "",
    entity: meta.entity || "",
    ticker: meta.ticker || "",
    sector: meta.sector || "",
    subject,
    rating: meta.rating || "",
    period: meta.period || "",
    shortTitle,
    title: meta.title || shortTitle,
  };

  let rendered = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
    if (key.startsWith("field_")) {
      const customKey = key.slice("field_".length);
      const customVal = meta.customFields?.[customKey] ?? "";
      return customVal ? sanitizeFilenamePart(customVal) : "";
    }
    const val = tokens[key];
    return val ? sanitizeFilenamePart(val) : "";
  });

  // Remove empty bracket pairs caused by missing optional tokens
  rendered = rendered
    .replace(/\[\s*\]/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/【\s*】/g, "");

  // Sanitize any leftover forbidden chars from the template itself
  rendered = stripControlChars(rendered).replace(FORBIDDEN_FILENAME_CHARS_RE, "_");

  // Collapse duplicate separators and spaces
  rendered = rendered
    .replace(/-{2,}/g, "-")
    .replace(/_{2,}/g, "_")
    .replace(/\s{2,}/g, " ")
    .replace(/\s*-\s*-\s*/g, "-")
    .replace(/^[\s._-]+|[\s._-]+$/g, "")
    .trim();

  if (!rendered) {
    rendered = "untitled-report";
  }

  const trimmedBase = truncateCodePoints(rendered, maxLength) || "untitled-report";
  return `${trimmedBase}${ext}`;
}
