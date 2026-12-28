import { buildReportTags, MANAGED_TAG_PREFIXES, normalizeDate } from "../core/normalizer/normalizer";
import type { NamingFields } from "../core/normalizer/namingFields";
import { applyTitleRules, parseTitleRules } from "../core/normalizer/titleRules";
import { isPrimaryPdf, namePrimaryPdf } from "./attachmentNaming";
import { NATIVE_LOCK_FIELDS, preserveExtraFields } from "../core/schema/fieldLocks";
import {
  isLockedInExtra,
  mergeExtraReportFields,
  parseExtraReportFields,
  reportMetadataToExtraFields,
} from "../core/schema/extraCodec";
import {
  findCategoryTemplate,
  resolveCategoryTemplates,
} from "../core/schema/categoryTemplates";
import { getCategoryLabelZh, getCategoryTagPrefix } from "../core/schema/taxonomy";
import type {
  CategoryTemplate,
  ExtraReportFields,
  PluginSettings,
  RecognitionResult,
  ReportAuthor,
  ReportMetadata,
  UserCorrectionRecord,
} from "../core/types";

export interface ApplyRecognitionResultOutput {
  parentItem?: Zotero.Item;
  displayMetadata?: ReportMetadata;
  renamedTo?: string;
  namingError?: Error;
}

export interface ReportItemWriterDeps {
  createItem?: (itemType: string) => Zotero.Item;
  getItemById?: (id: number) => Promise<Zotero.Item | false>;
  getReportItemTypeId?: () => number | false;
  getItemTypeId?: (itemType: string) => number | false;
  getPreviousFilename?: (parentKey: string) => Promise<string | undefined>;
  onUserCorrection?: (correction: Omit<UserCorrectionRecord, "id">) => void | Promise<void>;
}

const STATUS_TAG_PREFIX = "研报识别/";
const OK_STATUS_TAG = "研报识别/已完成";
const LOCKED_STATUS_TAG = "研报识别/已锁定";
const FAILED_STATUS_TAG = "研报识别/失败";

function toZoteroCreator(author: ReportAuthor): _ZoteroTypes.Item.CreatorJSON {
  const name = author.name.trim();
  const hasCjk = /[\u4e00-\u9fff]/.test(name);
  if (author.isChinese || (!author.firstName && !author.lastName && hasCjk)) {
    return {
      creatorType: "author",
      lastName: name,
      fieldMode: 1,
    } as unknown as _ZoteroTypes.Item.CreatorJSON;
  }

  if (author.firstName || author.lastName) {
    return {
      creatorType: "author",
      firstName: author.firstName ?? "",
      lastName: author.lastName ?? name,
      fieldMode: 0,
    } as unknown as _ZoteroTypes.Item.CreatorJSON;
  }

  const lastSpace = name.lastIndexOf(" ");
  if (lastSpace > 0) {
    return {
      creatorType: "author",
      firstName: name.slice(0, lastSpace).trim(),
      lastName: name.slice(lastSpace + 1).trim(),
      fieldMode: 0,
    } as unknown as _ZoteroTypes.Item.CreatorJSON;
  }

  return {
    creatorType: "author",
    lastName: name,
    fieldMode: 1,
  } as unknown as _ZoteroTypes.Item.CreatorJSON;
}

function isManagedTag(tagName: string): boolean {
  return MANAGED_TAG_PREFIXES.some(prefix => tagName.startsWith(prefix));
}

function syncItemTags(
  item: Zotero.Item,
  nextManagedTags: string[],
  options: { preserveNonStatusManaged?: boolean } = {},
): boolean {
  const existing = item.getTags?.() ?? [];
  const preserved: Array<{ tag: string; type: number }> = [];
  const seen = new Set<string>();

  for (const entry of existing) {
    const tagName = entry.tag;
    if (!tagName || seen.has(tagName)) continue;
    const managed = isManagedTag(tagName);
    const isStatus = tagName.startsWith(STATUS_TAG_PREFIX);
    if (!managed || (options.preserveNonStatusManaged && !isStatus)) {
      preserved.push({ tag: tagName, type: entry.type ?? 0 });
      seen.add(tagName);
    }
  }

  for (const tagName of nextManagedTags) {
    if (!tagName || seen.has(tagName)) continue;
    preserved.push({ tag: tagName, type: 0 });
    seen.add(tagName);
  }

  if (existing.length === preserved.length && existing.every((entry, i) =>
    entry.tag === preserved[i]?.tag && (entry.type ?? 0) === preserved[i]?.type,
  )) return false;
  item.setTags(preserved);
  return true;
}

function withProtectedValues(
  item: Zotero.Item,
  result: RecognitionResult,
  existing: ExtraReportFields,
  settings: PluginSettings,
): ReportMetadata {
  const locks = existing.lockedFields ?? [];
  const meta = preserveExtraFields(result.normalizedMetadata ?? result.metadata!, existing);
  for (const field of NATIVE_LOCK_FIELDS) {
    if (!locks.includes(field) || field === "authors") continue;
    const value = item.getField(field) || "";
    meta[field] = field === "date" ? normalizeDate(value) || value : value;
  }
  if (locks.includes("authors")) {
    meta.authors = (item.getCreators?.() ?? []).map(creator => ({
      name: [creator.firstName, creator.lastName].filter(Boolean).join(" "),
    }));
  }
  if (!settings.autoExtractAbstract) meta.abstractNote = item.getField("abstractNote") || "";
  return applyTitleRules(meta, parseTitleRules(settings.titleRulesJson).rules,
    settings.customInstitutionAliasesJson, locks);
}

function safeSetField(item: Zotero.Item, field: string, value: string): void {
  try {
    item.setField(field, value);
  } catch {
    // Non-report Zotero item types (e.g. presentation/interview) omit fields like institution/reportType.
  }
}

export class ReportItemWriter {
  readonly inFlightWrites = new Set<number>();
  private readonly createItem: (itemType: string) => Zotero.Item;
  private readonly getItemById: (id: number) => Promise<Zotero.Item | false>;
  private readonly getItemTypeId: (itemType: string) => number | false;
  private readonly getPreviousFilename: ReportItemWriterDeps["getPreviousFilename"];
  private readonly onUserCorrection?: (correction: Omit<UserCorrectionRecord, "id">) => void | Promise<void>;

  constructor(deps: ReportItemWriterDeps = {}) {
    this.createItem = deps.createItem ?? (type => new Zotero.Item(type as "report" | "document" | "presentation" | "interview"));
    this.getItemById = deps.getItemById ?? (id => Zotero.Items.getAsync(id));
    this.getItemTypeId = deps.getItemTypeId
      ?? (itemType => {
        if (itemType === "report" && deps.getReportItemTypeId) {
          return deps.getReportItemTypeId();
        }
        return typeof Zotero !== "undefined" ? Zotero.ItemTypes.getID(itemType) : false;
      });
    this.onUserCorrection = deps.onUserCorrection;
    this.getPreviousFilename = deps.getPreviousFilename;
  }

  async applyRecognitionResult(
    attachment: Zotero.Item,
    result: RecognitionResult,
    settings: PluginSettings,
    options: { forceOverwrite?: boolean } = {},
  ): Promise<ApplyRecognitionResultOutput> {
    if (
      result.outcome === "skipped_academic"
      || result.outcome === "skipped_locked"
      || result.outcome === "skipped_excluded"
      || result.outcome === "skipped_unchanged"
    ) {
      return {};
    }

    if (result.outcome === "failed") {
      return await this.markFailed(attachment, result.metadata, options);
    }

    let meta = result.metadata;
    if (!meta) return {};

    const idsToGuard = new Set<number>();
    if (typeof attachment.id === "number") idsToGuard.add(attachment.id);

    try {
      let parentItem: Zotero.Item | undefined;
      let isNewParent = false;

      if (typeof attachment.parentItemID === "number" && attachment.parentItemID > 0) {
        const loaded = await this.getItemById(attachment.parentItemID);
        if (loaded) {
          parentItem = loaded;
          if (typeof parentItem.id === "number") idsToGuard.add(parentItem.id);
        }
      }

      for (const id of idsToGuard) this.inFlightWrites.add(id);

      const templates = resolveCategoryTemplates(settings.customCategoryTemplatesJson);
      const existing = parseExtraReportFields(parentItem?.getField("extra") || "");
      if (existing.status === "locked" && !options.forceOverwrite) return { parentItem };
      const locks = existing.lockedFields ?? [];
      if (parentItem && (locks.length || !settings.autoExtractAbstract)) {
        meta = withProtectedValues(parentItem, result, existing, settings);
      }
      const matchedTemplate = findCategoryTemplate(meta.category, templates);
      const desiredItemType = matchedTemplate?.zoteroItemType ?? "report";

      if (parentItem) {
        // Changing item type can silently discard native fields that the new type lacks.
        if (!NATIVE_LOCK_FIELDS.some(key => locks.includes(key))
          && ["document", "report", "presentation", "interview"].includes(parentItem.itemType)
          && parentItem.itemType !== desiredItemType) {
          const targetTypeId = this.getItemTypeId(desiredItemType) || this.getItemTypeId("report");
          if (typeof targetTypeId === "number") {
            parentItem.setType(targetTypeId);
          }
        }
      } else {
        try {
          parentItem = this.createItem(desiredItemType);
        } catch {
          parentItem = this.createItem("report");
        }
        parentItem.libraryID = attachment.libraryID;
        const attachmentCollections = attachment.getCollections?.() ?? [];
        if (attachmentCollections.length > 0) {
          parentItem.setCollections(attachmentCollections);
        }
        isNewParent = true;
      }

      this.populateReportFields(parentItem, meta, settings, templates, locks);

      if (typeof parentItem.id === "number") {
        idsToGuard.add(parentItem.id);
        this.inFlightWrites.add(parentItem.id);
      }

      // Avoid a second, asynchronous rename from Zotero's parent-modify observer.
      await parentItem.saveTx({ notifierData: { skipRenameFile: true } });

      if (typeof parentItem.id === "number") {
        idsToGuard.add(parentItem.id);
        this.inFlightWrites.add(parentItem.id);
      }

      if (isNewParent && typeof parentItem.id === "number") {
        attachment.parentID = parentItem.id;
        await attachment.saveTx();
      }

      const output = { parentItem, displayMetadata: meta };
      if (meta.status === "locked" || meta.status === "failed") return output;
      try {
        if (settings.renameMode === "off" || !await isPrimaryPdf(parentItem, attachment)) return output;
        const renamedTo = await namePrimaryPdf(
          parentItem, attachment, meta, settings, isNewParent ? undefined : this.getPreviousFilename,
        );
        return { ...output, ...(renamedTo ? { renamedTo } : {}) };
      } catch (error) {
        // The metadata was saved successfully even if the file was missing or in use.
        return { ...output, namingError: error instanceof Error ? error : new Error(String(error)) };
      }
    } finally {
      for (const id of idsToGuard) {
        this.inFlightWrites.delete(id);
      }
    }
  }

  async applySavedNamingRules(
    attachment: Zotero.Item,
    settings: PluginSettings,
    replay?: ReportMetadata,
  ): Promise<boolean> {
    if (!attachment.parentItemID) return false;
    const parent = await this.getItemById(attachment.parentItemID);
    if (!parent || parent.deleted) return false;
    const extra = parseExtraReportFields(parent.getField("extra") || "");
    if (!extra.category || extra.status === "locked" || extra.status === "failed") return false;
    if (!await isPrimaryPdf(parent, attachment)) return false;
    const { rules, error } = parseTitleRules(settings.titleRulesJson);
    if (error) throw new Error(`Invalid title rules: ${error}`);
    const fields: NamingFields = {
      ...extra,
      category: extra.category,
      subtype: extra.subtype ?? "",
      title: parent.getField("title") || "",
      shortTitle: parent.getField("shortTitle") || "",
      institution: parent.getField("institution") || "",
      date: normalizeDate(parent.getField("date") || ""),
      seriesTitle: parent.getField("seriesTitle") || "",
      reportNumber: parent.getField("reportNumber") || "",
    };
    const locks = extra.lockedFields ?? [];
    const source = { ...fields };
    if (replay) {
      // Only reprocess naming and normalization. Keep manually edited subjects, dates,
      // creators, custom fields and classification as the source for the current item.
      for (const key of ["title", "shortTitle", "institution", "sector", "rating"] as const) {
        const value = replay[key];
        if (!locks.includes(key) && value) source[key] = value;
      }
    }
    const next = applyTitleRules(source, rules, settings.customInstitutionAliasesJson, locks);
    this.inFlightWrites.add(parent.id);
    this.inFlightWrites.add(attachment.id);
    try {
      let changed = false;
      for (const key of ["title", "shortTitle", "institution"] as const) {
        if (next[key] === fields[key]) continue;
        safeSetField(parent, key, next[key]);
        changed = true;
      }
      if (next.sector !== fields.sector || next.rating !== fields.rating) {
        parent.setField("extra", mergeExtraReportFields(parent.getField("extra"), {
          ...extra, sector: next.sector, rating: next.rating,
        }));
        changed = true;
      }
      if (replay && settings.autoTaggingEnabled) {
        const { managedTags, statusTags } = buildReportTags({
          ...next, status: extra.status ?? replay.status,
        }, resolveCategoryTemplates(settings.customCategoryTemplatesJson));
        changed = syncItemTags(parent, [...managedTags, ...statusTags]) || changed;
      }
      if (changed) await parent.saveTx({ notifierData: { skipRenameFile: true } });
      const attachmentTitle = attachment.getField("title");
      const renamed = await namePrimaryPdf(parent, attachment, next, settings, this.getPreviousFilename);
      return changed || Boolean(renamed) || attachment.getField("title") !== attachmentTitle;
    } finally {
      this.inFlightWrites.delete(parent.id);
      this.inFlightWrites.delete(attachment.id);
    }
  }

  async toggleLock(item: Zotero.Item): Promise<boolean> {
    const target = await this.resolveMetadataTarget(item);
    const idsToGuard = new Set<number>();
    if (typeof item.id === "number") idsToGuard.add(item.id);
    if (typeof target.id === "number") idsToGuard.add(target.id);
    for (const id of idsToGuard) this.inFlightWrites.add(id);

    try {
      const existingExtra = target.getField("extra") || "";
      const existingFields = parseExtraReportFields(existingExtra);
      const nextLocked = !isLockedInExtra(existingExtra);
      const nextExtra = mergeExtraReportFields(existingExtra, {
        ...existingFields,
        status: nextLocked ? "locked" : "ok",
      });
      target.setField("extra", nextExtra);

      syncItemTags(
        target,
        nextLocked ? [LOCKED_STATUS_TAG] : [OK_STATUS_TAG],
        { preserveNonStatusManaged: true },
      );

      await target.saveTx();
      return nextLocked;
    } finally {
      for (const id of idsToGuard) this.inFlightWrites.delete(id);
    }
  }

  async updateExtraFieldsFromPane(
    item: Zotero.Item,
    patch: Partial<ExtraReportFields>,
    settings?: Pick<PluginSettings, "customCategoryTemplatesJson" | "autoTaggingEnabled">,
  ): Promise<void> {
    const target = await this.resolveMetadataTarget(item);
    const idsToGuard = new Set<number>();
    if (typeof item.id === "number") idsToGuard.add(item.id);
    if (typeof target.id === "number") idsToGuard.add(target.id);
    for (const id of idsToGuard) this.inFlightWrites.add(id);

    try {
      const existingExtra = target.getField("extra") || "";
      const existingFields = parseExtraReportFields(existingExtra);

      let mergedCustomFields = existingFields.customFields
        ? { ...existingFields.customFields }
        : undefined;
      if (patch.customFields) {
        mergedCustomFields ??= {};
        for (const [key, val] of Object.entries(patch.customFields)) {
          const trimmed = typeof val === "string" ? val.trim() : "";
          if (trimmed) {
            mergedCustomFields[key] = trimmed;
          } else {
            delete mergedCustomFields[key];
          }
        }
        if (Object.keys(mergedCustomFields).length === 0) {
          mergedCustomFields = undefined;
        }
      }

      const mergedPatch: ExtraReportFields = {
        ...existingFields,
        ...patch,
        ...(mergedCustomFields ? { customFields: mergedCustomFields } : {}),
      };
      if (!mergedCustomFields) {
        delete mergedPatch.customFields;
      }

      const nextExtra = mergeExtraReportFields(existingExtra, mergedPatch);
      target.setField("extra", nextExtra);

      if (patch.category) {
        const templates = resolveCategoryTemplates(settings?.customCategoryTemplatesJson);
        const categoryLabel = getCategoryLabelZh(patch.category, templates);
        safeSetField(target, "reportType", categoryLabel);

        if (settings?.autoTaggingEnabled !== false) {
          const nextCategoryPrefix = getCategoryTagPrefix(patch.category, templates);
          const nextSubtype = mergedPatch.subtype;
          const existing = target.getTags?.() ?? [];
          const preserved = existing.filter(entry => !entry.tag.startsWith("研报/"));
          const seen = new Set(preserved.map(t => t.tag));
          for (const tag of [
            nextCategoryPrefix,
            nextSubtype ? `${nextCategoryPrefix}/${nextSubtype}` : "",
          ]) {
            if (tag && !seen.has(tag)) {
              preserved.push({ tag, type: 0 });
              seen.add(tag);
            }
          }
          target.setTags?.(preserved.map(t => ({ tag: t.tag, type: t.type ?? 0 })));
        }
      }

      await target.saveTx();

      if (this.onUserCorrection) {
        const now = new Date().toISOString();
        const category = mergedPatch.category ?? existingFields.category ?? "unknown";
        const diffKeys: Array<keyof ExtraReportFields> = [
          "category",
          "subtype",
          "entity",
          "ticker",
          "market",
          "sector",
          "rating",
          "targetPrice",
          "period",
          "analystsCerts",
        ];
        const stringifyVal = (val: unknown): string => {
          if (Array.isArray(val)) return val.join(", ");
          return typeof val === "string" || typeof val === "number" ? String(val).trim() : "";
        };

        for (const key of diffKeys) {
          if (!(key in patch)) continue;
          const prev = stringifyVal(existingFields[key]);
          const next = stringifyVal(patch[key]);
          if (prev !== next) {
            await this.onUserCorrection({
              itemKey: target.key,
              category,
              fieldKey: key,
              aiValue: prev,
              userValue: next,
              createdAt: now,
            });
          }
        }

        if (patch.customFields) {
          for (const [customKey, nextRaw] of Object.entries(patch.customFields)) {
            const prev = existingFields.customFields?.[customKey] ?? "";
            const next = typeof nextRaw === "string" ? nextRaw.trim() : "";
            if (prev !== next) {
              await this.onUserCorrection({
                itemKey: target.key,
                category,
                fieldKey: `custom:${customKey}`,
                aiValue: prev,
                userValue: next,
                createdAt: now,
              });
            }
          }
        }
      }
    } finally {
      for (const id of idsToGuard) this.inFlightWrites.delete(id);
    }
  }

  private async resolveMetadataTarget(item: Zotero.Item): Promise<Zotero.Item> {
    if (item.isAttachment?.() && typeof item.parentItemID === "number" && item.parentItemID > 0) {
      const parent = await this.getItemById(item.parentItemID);
      if (parent) return parent;
    }
    return item;
  }

  private populateReportFields(
    item: Zotero.Item,
    meta: ReportMetadata,
    settings: PluginSettings,
    templates: readonly CategoryTemplate[],
    locks: string[],
  ): void {
    for (const field of NATIVE_LOCK_FIELDS) {
      if (field === "authors" || locks.includes(field)) continue;
      if (field === "abstractNote" && !settings.autoExtractAbstract) continue;
      if ((field === "title" || field === "shortTitle") && !meta[field]) continue;
      safeSetField(item, field, meta[field] ?? "");
    }
    if (!locks.includes("category")) {
      safeSetField(item, "reportType", getCategoryLabelZh(meta.category, templates) || meta.subtype || "");
    }
    safeSetField(item, "place", meta.place ?? "");
    safeSetField(item, "pages", meta.pages !== undefined ? String(meta.pages) : "");
    safeSetField(item, "language", meta.language || "");
    if (!locks.includes("authors")) item.setCreators(meta.authors.map(toZoteroCreator));

    const existingExtra = item.getField("extra") || "";
    const extraFields = reportMetadataToExtraFields(meta);
    extraFields.lockedFields = locks;
    const mergedExtra = mergeExtraReportFields(existingExtra, extraFields);
    item.setField("extra", mergedExtra);

    const { managedTags, statusTags } = buildReportTags(meta, templates);
    const tagsToApply = settings.autoTaggingEnabled
      ? [...managedTags, ...statusTags]
      : [...statusTags];
    syncItemTags(item, tagsToApply);
  }

  private async markFailed(
    attachment: Zotero.Item,
    meta: ReportMetadata | undefined,
    options: { forceOverwrite?: boolean },
  ): Promise<ApplyRecognitionResultOutput> {
    const idsToGuard = new Set<number>();
    if (typeof attachment.id === "number") idsToGuard.add(attachment.id);

    let parentItem: Zotero.Item | undefined;
    if (typeof attachment.parentItemID === "number" && attachment.parentItemID > 0) {
      const loaded = await this.getItemById(attachment.parentItemID);
      if (loaded) {
        parentItem = loaded;
        if (typeof parentItem.id === "number") idsToGuard.add(parentItem.id);
      }
    }

    for (const id of idsToGuard) this.inFlightWrites.add(id);

    try {
      if (parentItem) {
        const existingExtra = parentItem.getField("extra") || "";
        if (isLockedInExtra(existingExtra) && !options.forceOverwrite) {
          return { parentItem };
        }
        const existingFields = parseExtraReportFields(existingExtra);
        const patch: ExtraReportFields = {
          ...existingFields,
          ...(meta && !existingFields.category && !existingFields.lockedFields?.length
            ? reportMetadataToExtraFields(meta) : {}),
          status: "failed",
        };
        parentItem.setField("extra", mergeExtraReportFields(existingExtra, patch));
        syncItemTags(parentItem, [FAILED_STATUS_TAG], { preserveNonStatusManaged: true });
        await parentItem.saveTx();
        return { parentItem };
      }

      syncItemTags(attachment, [FAILED_STATUS_TAG], { preserveNonStatusManaged: true });
      await attachment.saveTx();
      return {};
    } finally {
      for (const id of idsToGuard) this.inFlightWrites.delete(id);
    }
  }
}
