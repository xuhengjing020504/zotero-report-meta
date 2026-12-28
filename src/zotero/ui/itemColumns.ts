import {
  BUILT_IN_CATEGORY_TEMPLATES,
  findCategoryTemplate,
} from "../../core/schema/categoryTemplates";
import { parseExtraReportFields } from "../../core/schema/extraCodec";
import { getCategoryLabelZh } from "../../core/schema/taxonomy";
import type { CategoryTemplate } from "../../core/types";

export interface ItemTreeManagerLike {
  registerColumn(options: _ZoteroTypes.ItemTreeManager.ItemTreeCustomColumnOptions): string | false;
  unregisterColumn(dataKey: string): boolean;
}

const ADDON_FTL = "zotero-report-meta-addon.ftl";

function safeGetExtra(item: Zotero.Item): string {
  try {
    return item.getField("extra") || "";
  } catch {
    return "";
  }
}

function safeGetField(item: Zotero.Item, field: string): string {
  try {
    return item.getField(field) || "";
  } catch {
    return "";
  }
}

export class ReportItemColumnsController {
  private readonly pluginID: string;
  private readonly itemTreeManager: ItemTreeManagerLike;
  private readonly getCategoryTemplates: () => CategoryTemplate[];
  private readonly registeredKeys: string[] = [];
  private readonly localization = typeof Localization === "undefined"
    ? undefined
    : new Localization([ADDON_FTL], true);

  constructor(options: {
    pluginID: string;
    itemTreeManager?: ItemTreeManagerLike;
    getCategoryTemplates?: () => CategoryTemplate[];
  }) {
    this.pluginID = options.pluginID;
    this.itemTreeManager = options.itemTreeManager ?? Zotero.ItemTreeManager;
    this.getCategoryTemplates = options.getCategoryTemplates
      ?? (() => [...BUILT_IN_CATEGORY_TEMPLATES]);
  }

  register(): void {
    if (this.registeredKeys.length > 0) return;

    const columns: _ZoteroTypes.ItemTreeManager.ItemTreeCustomColumnOptions[] = [
      {
        dataKey: "reportCategory",
        label: this.resolveLabel("zotero-report-meta-col-category", "Report Category"),
        pluginID: this.pluginID,
        enabledTreeIDs: ["main"],
        zoteroPersist: ["width", "hidden", "sortDirection"],
        dataProvider: item => {
          if (!item || item.isAttachment?.() || item.isNote?.() || item.isAnnotation?.()) return "";
          const parsed = parseExtraReportFields(safeGetExtra(item));
          if (!parsed.category) return "";
          return getCategoryLabelZh(parsed.category, this.getCategoryTemplates());
        },
      },
      {
        dataKey: "reportInstitution",
        label: this.resolveLabel("zotero-report-meta-col-institution", "Institution"),
        pluginID: this.pluginID,
        enabledTreeIDs: ["main"],
        zoteroPersist: ["width", "hidden", "sortDirection"],
        dataProvider: item => {
          if (!item || item.isAttachment?.() || item.isNote?.() || item.isAnnotation?.()) return "";
          const institution = safeGetField(item, "institution").trim();
          if (institution) return institution;
          const extra = safeGetExtra(item);
          const match = extra.match(/^Report-Institution:\s*(.+)$/im);
          return match?.[1]?.trim() ?? "";
        },
      },
      {
        dataKey: "reportSubtype",
        label: this.resolveLabel("zotero-report-meta-col-subtype", "Subtype"),
        pluginID: this.pluginID,
        enabledTreeIDs: ["main"],
        zoteroPersist: ["width", "hidden", "sortDirection"],
        dataProvider: item => {
          if (!item || item.isAttachment?.() || item.isNote?.() || item.isAnnotation?.()) return "";
          const parsed = parseExtraReportFields(safeGetExtra(item));
          return parsed.subtype ?? "";
        },
      },
      {
        dataKey: "reportSubject",
        label: this.resolveLabel("zotero-report-meta-col-entity", "Entity / Subject"),
        pluginID: this.pluginID,
        enabledTreeIDs: ["main"],
        zoteroPersist: ["width", "hidden", "sortDirection"],
        dataProvider: item => {
          if (!item || item.isAttachment?.() || item.isNote?.() || item.isAnnotation?.()) return "";
          const parsed = parseExtraReportFields(safeGetExtra(item));
          if (parsed.entity && parsed.ticker) {
            return `${parsed.entity} (${parsed.ticker})`;
          }
          if (parsed.entity || parsed.ticker || parsed.sector) {
            return parsed.entity || parsed.ticker || parsed.sector || "";
          }
          if (parsed.customFields) {
            const tpl = findCategoryTemplate(parsed.category, this.getCategoryTemplates());
            const firstCustomKey = tpl?.fields.find(f => f.isCustom)?.key;
            if (firstCustomKey && parsed.customFields[firstCustomKey]) {
              return parsed.customFields[firstCustomKey] ?? "";
            }
            const firstVal = Object.values(parsed.customFields)[0];
            if (firstVal) return firstVal;
          }
          return "";
        },
      },
      {
        dataKey: "reportRatingPeriod",
        label: this.resolveLabel("zotero-report-meta-col-rating-period", "Rating / Period"),
        pluginID: this.pluginID,
        enabledTreeIDs: ["main"],
        zoteroPersist: ["width", "hidden", "sortDirection"],
        dataProvider: item => {
          if (!item || item.isAttachment?.() || item.isNote?.() || item.isAnnotation?.()) return "";
          const parsed = parseExtraReportFields(safeGetExtra(item));
          if (parsed.rating && parsed.period) {
            return `${parsed.rating} · ${parsed.period}`;
          }
          return parsed.rating || parsed.period || "";
        },
      },
    ];

    for (const column of columns) {
      const key = this.itemTreeManager.registerColumn(column);
      if (key) {
        this.registeredKeys.push(key);
      }
    }
  }

  unregister(): void {
    const keys = this.registeredKeys.splice(0, this.registeredKeys.length);
    for (const key of keys) {
      this.itemTreeManager.unregisterColumn(key);
    }
  }

  private resolveLabel(l10nID: string, fallback: string): string {
    try {
      const value = this.localization?.formatValueSync(l10nID);
      return value || fallback;
    } catch {
      return fallback;
    }
  }
}
