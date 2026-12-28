import type { ExtraReportFields, ReportMetadata } from "../types";
import { BUILT_IN_CATEGORY_FIELD_KEYS } from "./categoryTemplates";

export const NATIVE_LOCK_FIELDS = [
  "title", "shortTitle", "institution", "date", "authors", "abstractNote", "seriesTitle", "reportNumber",
] as const;
const allowed = new Set<string>([...NATIVE_LOCK_FIELDS, "category", "subtype", ...BUILT_IN_CATEGORY_FIELD_KEYS]);

export function cleanFieldLocks(fields: string[]): string[] {
  return Array.from(new Set(fields.map(k => k.trim()).filter(k =>
    allowed.has(k) || /^custom:[a-z0-9_]+$/.test(k),
  )));
}

// A deliberate blank is protected just like a populated field.
export function preserveExtraFields(meta: ReportMetadata, existing: ExtraReportFields): ReportMetadata {
  const result = { ...meta, customFields: { ...meta.customFields } };
  for (const key of existing.lockedFields ?? []) {
    if (key === "category" && existing.category) {
      result.category = existing.category;
    } else if (key === "subtype") {
      result.subtype = existing.subtype ?? "";
    } else if (BUILT_IN_CATEGORY_FIELD_KEYS.has(key)) {
      Object.assign(result, { [key]: existing[key as keyof ExtraReportFields] });
    } else if (key.startsWith("custom:")) {
      const slug = key.slice("custom:".length);
      const value = existing.customFields?.[slug];
      if (value) result.customFields[slug] = value;
      else delete result.customFields[slug];
    }
  }
  return result;
}
