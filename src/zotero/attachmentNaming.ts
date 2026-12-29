import type { NamingFields } from "../core/normalizer/namingFields";
import { formatReportFilename } from "../core/normalizer/renameTemplate";
import type { PluginSettings } from "../core/types";

// zotero-types still describes the older positional arguments.
interface AttachmentAPI {
  shouldAutoRenameAttachment?(attachment: Zotero.Item): boolean;
  shouldAutoRenameFile?(linked: boolean, libraryID: number): boolean;
  isRenameAllowedForType?(contentType: string, libraryID: number): boolean;
  getFileBaseNameFromItem(parent: Zotero.Item, options?: { attachmentTitle: string }): string;
  getCorrectFileExtension?(attachment: Zotero.Item): string;
}

type PdfAttachment = Zotero.Item & {
  setAutoAttachmentTitle?(): void;
  renameAttachmentFile(name: string, options: { overwrite: false; unique: boolean }): Promise<boolean | -1 | -2>;
};

export interface PdfNamingPlan {
  target: string;
  autoTitle: boolean;
}

function nativeFilename(
  api: AttachmentAPI,
  parent: Zotero.Item,
  attachment: Zotero.Item,
  attachmentTitle: string,
): string | undefined {
  let base: string;
  if (api.shouldAutoRenameAttachment) {
    if (!api.shouldAutoRenameAttachment(attachment)) return;
    base = api.getFileBaseNameFromItem(parent, { attachmentTitle });
  } else {
    const library = attachment.libraryID;
    if (!api.shouldAutoRenameFile?.(attachment.isLinkedFileAttachment(), library)
        || api.isRenameAllowedForType?.(attachment.attachmentContentType, library) === false) return;
    base = api.getFileBaseNameFromItem(parent);
  }
  if (!base?.trim()) return;
  const extension = api.getCorrectFileExtension?.(attachment) || "pdf";
  return `${base}.${extension}`;
}

export async function isPrimaryPdf(parent: Zotero.Item, attachment: Zotero.Item): Promise<boolean> {
  if (!attachment.isPDFAttachment()) return false;
  const primary = await parent.getBestAttachment?.();
  return !primary || primary.id === attachment.id;
}

export async function planPdfNaming(
  parent: Zotero.Item,
  item: Zotero.Item,
  fields: NamingFields,
  settings: PluginSettings,
  getPreviousFilename?: (parentKey: string) => Promise<string | undefined>,
): Promise<PdfNamingPlan | undefined> {
  const attachment = item as PdfAttachment;
  if (settings.renameMode === "off") return;

  const api = typeof Zotero === "undefined" ? undefined : Zotero.Attachments as unknown as AttachmentAPI;
  const oldName = attachment.attachmentFilename || "";
  const oldTitle = attachment.getField("title") || "";
  const target = settings.renameMode === "template"
    ? formatReportFilename(fields, { template: settings.renameTemplate, maxLength: settings.renameMaxLength })
    : api && nativeFilename(api, parent, attachment, oldTitle);
  if (!target) return;

  // Older plugin versions changed only the filename, leaving the original stem as the title.
  const title = oldTitle.trim().toLowerCase();
  const matchesFilename = (name: string) =>
    title === name.toLowerCase() || title === name.replace(/\.pdf$/i, "").toLowerCase();
  let autoTitle = !title || matchesFilename(oldName);
  if (!autoTitle && title !== "pdf" && settings.memoryEnabled && getPreviousFilename) {
    const previousName = await getPreviousFilename(parent.key);
    autoTitle = Boolean(previousName && matchesFilename(previousName));
  }

  return { target, autoTitle };
}

export async function renamePdf(item: Zotero.Item, target: string, unique: boolean): Promise<void> {
  const attachment = item as PdfAttachment;
  const api = typeof Zotero === "undefined" ? undefined : Zotero.Attachments as unknown as AttachmentAPI;
  const result = api?.shouldAutoRenameAttachment
    ? await attachment.renameAttachmentFile(target, { overwrite: false, unique })
    : await attachment.renameAttachmentFile(target, false, unique);
  if (result !== true) throw new Error(`Could not rename PDF ${attachment.key} (${result}).`);
}

export async function applyPdfNaming(item: Zotero.Item, plan: PdfNamingPlan): Promise<string | undefined> {
  const attachment = item as PdfAttachment;
  const { target, autoTitle } = plan;
  const oldName = attachment.attachmentFilename || "";
  const oldTitle = attachment.getField("title") || "";
  let renamedTo: string | undefined;
  if (target !== oldName) {
    await renamePdf(attachment, target, true);
    renamedTo = attachment.attachmentFilename || target;
  }

  // The attachment title is separate from its filename. Preserve descriptive labels.
  if (autoTitle && attachment.getField("title") === oldTitle) {
    if (attachment.setAutoAttachmentTitle) attachment.setAutoAttachmentTitle();
    else attachment.setField("title", "PDF");
    if (attachment.getField("title") !== oldTitle) {
      try {
        await attachment.saveTx();
      } catch (error) {
        attachment.setField("title", oldTitle);
        throw error;
      }
    }
  }
  return renamedTo;
}

export async function namePrimaryPdf(
  ...args: Parameters<typeof planPdfNaming>
): Promise<string | undefined> {
  const plan = await planPdfNaming(...args);
  return plan ? applyPdfNaming(args[1], plan) : undefined;
}
