import { parseExtraReportFields } from "../core/schema/extraCodec";
import { applyPdfNaming, isPrimaryPdf, renamePdf, type PdfNamingPlan } from "./attachmentNaming";

export const NAMING_FIELDS = ["title", "shortTitle", "institution", "seriesTitle", "extra"] as const;
type ParentField = typeof NAMING_FIELDS[number];
type Tag = { tag: string; type: number };
export type NamingState = Record<ParentField, string> & {
  tags: Tag[];
  filename: string;
  attachmentTitle: string;
  // These inputs can affect a template. Compare them, but never write them.
  context: string;
};

export interface NamingPlan {
  parent: Zotero.Item;
  attachment: Zotero.Item;
  before: NamingState;
  after: NamingState;
  pdf?: PdfNamingPlan;
  fingerprint?: string;
  undo?: boolean;
}

export type NamingAction = "naming" | "replay" | "undo";
export interface NamingReview {
  action: NamingAction;
  plans: readonly NamingPlan[];
  unchanged: number;
  skipped: number;
  failed: number;
}
export type ReviewNaming = (review: NamingReview, signal: AbortSignal) => Promise<readonly NamingPlan[]>;

export function namingState(parent: Zotero.Item, attachment: Zotero.Item): NamingState {
  const read = (field: string) => parent.getField(field) || "";
  return {
    title: read("title"), shortTitle: read("shortTitle"), institution: read("institution"),
    seriesTitle: read("seriesTitle"), extra: read("extra"),
    tags: (parent.getTags?.() ?? []).map(t => ({ tag: t.tag, type: t.type ?? 0 })),
    filename: attachment.attachmentFilename || "", attachmentTitle: attachment.getField("title") || "",
    context: JSON.stringify([parent.libraryID, parent.key, parent.itemType, attachment.key,
      read("date"), read("reportNumber"), parent.getCreators?.(), attachment.attachmentPath]),
  };
}

function sameTags(a: Tag[], b: Tag[]): boolean {
  const keys = (tags: Tag[]) => tags.map(t => JSON.stringify([t.tag, t.type])).sort();
  return JSON.stringify(keys(a)) === JSON.stringify(keys(b));
}

function parentChanged(a: NamingState, b: NamingState): boolean {
  return NAMING_FIELDS.some(key => a[key] !== b[key]) || !sameTags(a.tags, b.tags);
}

export function hasChanges({ before, after }: NamingPlan): boolean {
  return parentChanged(before, after) || before.filename !== after.filename
    || before.attachmentTitle !== after.attachmentTitle;
}

export async function isCurrent(plan: NamingPlan): Promise<boolean> {
  const { parent, attachment, before } = plan;
  if (parent.deleted || attachment.deleted || parent.id !== attachment.parentItemID
    || parent.isEditable?.() === false || attachment.isEditable?.() === false
    || !await isPrimaryPdf(parent, attachment)) return false;
  const current = namingState(parent, attachment);
  return current.context === before.context && !hasChanges({ ...plan, after: current });
}

export function namingDifferences({ before, after }: NamingPlan) {
  const rows: Array<{ field: string; before: string; after: string }> = [];
  const add = (field: string, oldValue = "", newValue = "") => {
    if (oldValue !== newValue) rows.push({ field, before: oldValue, after: newValue });
  };
  for (const key of ["title", "shortTitle", "seriesTitle", "institution"] as const) {
    add(key, before[key], after[key]);
  }
  if (before.extra !== after.extra) {
    const old = parseExtraReportFields(before.extra);
    const next = parseExtraReportFields(after.extra);
    add("sector", old.sector, next.sector);
    add("rating", old.rating, next.rating);
  }
  if (!sameTags(before.tags, after.tags)) {
    const diff = (a: Tag[], b: Tag[]) => a.filter(t =>
      !b.some(other => other.tag === t.tag && t.type === other.type)).map(t => t.tag).join(" · ");
    add("tags", diff(before.tags, after.tags), diff(after.tags, before.tags));
  }
  add("filename", before.filename, after.filename);
  add("attachmentTitle", before.attachmentTitle, after.attachmentTitle);
  return rows;
}

function setParent(item: Zotero.Item, from: NamingState, to: NamingState): void {
  for (const key of NAMING_FIELDS) {
    if (from[key] !== to[key]) item.setField(key, to[key]);
  }
  if (!sameTags(from.tags, to.tags)) item.setTags(to.tags.map(t => ({ ...t })));
}

// Save actual results, including Zotero's collision suffixes and any partial successes.
// Undo never overwrites an unrelated file occupying the old name.
export async function writeNamingPlan(plan: NamingPlan, inFlight: Set<number>): Promise<{
  inverse?: NamingPlan; error?: Error; conflict?: boolean;
}> {
  const { parent, attachment, before, after } = plan;
  if (!await isCurrent(plan) || inFlight.has(parent.id) || inFlight.has(attachment.id)) {
    return { conflict: true };
  }
  inFlight.add(parent.id);
  inFlight.add(attachment.id);
  let error: Error | undefined;
  try {
    if (plan.undo) {
      if (before.filename !== after.filename) await renamePdf(attachment, after.filename, false);
      if (before.attachmentTitle !== after.attachmentTitle) {
        attachment.setField("title", after.attachmentTitle);
        try {
          await attachment.saveTx();
        } catch (cause) {
          attachment.setField("title", before.attachmentTitle);
          throw cause;
        }
      }
    } else if (plan.pdf) {
      await applyPdfNaming(attachment, plan.pdf);
    }
    if (parentChanged(before, after)) {
      try {
        setParent(parent, before, after);
        await parent.saveTx({ notifierData: { skipRenameFile: true } });
      } catch (cause) {
        setParent(parent, after, before);
        throw cause;
      }
    }
  } catch (cause) {
    error = cause instanceof Error ? cause : new Error(String(cause));
  } finally {
    inFlight.delete(parent.id);
    inFlight.delete(attachment.id);
  }
  const inverse = {
    parent, attachment, before: namingState(parent, attachment),
    after: plan.undo ? after : before, undo: true, fingerprint: plan.fingerprint,
  };
  return { inverse: hasChanges(inverse) ? inverse : undefined, error };
}
