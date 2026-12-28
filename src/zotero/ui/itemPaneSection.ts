import { parseExtraReportFields } from "../../core/schema/extraCodec";
import { NATIVE_LOCK_FIELDS } from "../../core/schema/fieldLocks";
import {
  BUILT_IN_CATEGORY_TEMPLATES,
  DEFAULT_VISIBLE_FIELDS,
  findCategoryTemplate,
  formatCategoryHighlights,
} from "../../core/schema/categoryTemplates";
import { getCategoryLabelZh } from "../../core/schema/taxonomy";
import type {
  CategoryFieldDefinition,
  CategoryTemplate,
  ExtraReportFields,
  ReportCategory,
  ReportMarket,
} from "../../core/types";

export interface ItemPaneManagerLike {
  registerSection<T extends string>(
    options: _ZoteroTypes.ItemPaneManagerSection.ItemDetailsSectionOptions<T>,
  ): false | string;
  unregisterSection(key: string): boolean;
  registerInfoRow?<T extends string>(
    options: _ZoteroTypes.ItemPaneManagerInfoRow.InfoRowOptions<T>,
  ): false | string;
  unregisterInfoRow?(key: string): boolean;
}

export interface ItemPaneSectionCallbacks {
  getCategoryTemplates?: () => CategoryTemplate[];
  onUpdateExtraFields: (item: Zotero.Item, patch: Partial<ExtraReportFields>) => void | Promise<void>;
  onReRecognize: (item: Zotero.Item) => void | Promise<void>;
  onReRecognizeVlm: (item: Zotero.Item) => void | Promise<void>;
  onReRecognizeWithCategory?: (item: Zotero.Item, categoryId: string) => void | Promise<void>;
  onToggleLock: (item: Zotero.Item) => boolean | void | Promise<boolean | void>;
}

const PANE_ID = "zotero-report-meta-section";
const INFO_ROW_CATEGORY_ID = "zotero-report-meta-info-category";
const INFO_ROW_HIGHLIGHTS_ID = "zotero-report-meta-info-highlights";
const ADDON_FTL = "zotero-report-meta-addon.ftl";
const HTML_NS = "http://www.w3.org/1999/xhtml";
const REPORT_ICON_URI =
  "data:image/svg+xml,"
  + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor">'
    + '<path d="M3 1.5A1.5 1.5 0 0 1 4.5 0h5.586a1.5 1.5 0 0 1 1.06.44l2.415 2.414A1.5 1.5 0 0 1 14 3.914V14.5A1.5 1.5 0 0 1 12.5 16h-8A1.5 1.5 0 0 1 3 14.5v-13zm2 3v1h6v-1H5zm0 3v1h6v-1H5zm0 3v1h4v-1H5z"/>'
    + "</svg>",
  );

function safeGetExtra(item: Zotero.Item): string {
  try {
    return item.getField("extra") || "";
  } catch {
    return "";
  }
}

export function hasReportExtraKeys(extra: string): boolean {
  return /^Report-[A-Za-z0-9_-]+:/m.test(extra);
}

export function isReportPaneEligible(item: Zotero.Item | null | undefined): boolean {
  if (!item) return false;
  if (item.isAttachment?.() || item.isNote?.() || item.isAnnotation?.()) return false;
  if (item.itemType === "report") return true;
  return hasReportExtraKeys(safeGetExtra(item));
}

export class ReportItemPaneSectionController {
  private readonly pluginID: string;
  private readonly itemPaneManager: ItemPaneManagerLike;
  private readonly callbacks: ItemPaneSectionCallbacks;
  private readonly localization = typeof Localization === "undefined"
    ? undefined
    : new Localization([ADDON_FTL], true);
  private readonly bodyCleanups = new WeakMap<Element, () => void>();
  private registeredKey?: string;
  private readonly registeredInfoRowKeys: string[] = [];

  constructor(options: {
    pluginID: string;
    callbacks: ItemPaneSectionCallbacks;
    itemPaneManager?: ItemPaneManagerLike;
  }) {
    this.pluginID = options.pluginID;
    this.callbacks = options.callbacks;
    this.itemPaneManager = options.itemPaneManager ?? Zotero.ItemPaneManager;
  }

  register(): void {
    if (!this.registeredKey) {
      const registered = this.itemPaneManager.registerSection({
        paneID: PANE_ID,
        pluginID: this.pluginID,
        sidenav: {
          icon: REPORT_ICON_URI,
          l10nID: "zotero-report-meta-pane-header",
        },
        header: {
          icon: REPORT_ICON_URI,
          l10nID: "zotero-report-meta-pane-header",
        },
        onItemChange: ({ item, setEnabled, setSectionButtonStatus }) => {
          const enabled = isReportPaneEligible(item);
          setEnabled(enabled);
          if (!enabled) return;

          const fields = parseExtraReportFields(safeGetExtra(item));
          const isLocked = fields.status === "locked";
          setSectionButtonStatus("re-recognize", { disabled: isLocked });
          setSectionButtonStatus("re-recognize-vlm", { disabled: false });
          setSectionButtonStatus("toggle-lock", { disabled: false });
        },
        onRender: ({ body, doc, item, editable }) => {
          this.renderBody(body, doc, item, editable);
        },
        onDestroy: ({ body }) => {
          this.cleanupBody(body);
        },
        sectionButtons: [
          {
            type: "re-recognize",
            icon: REPORT_ICON_URI,
            l10nID: "zotero-report-meta-pane-btn-recognize",
            onClick: ({ item }) => {
              void this.runAction(() => this.callbacks.onReRecognize(item));
            },
          },
          {
            type: "re-recognize-vlm",
            icon: REPORT_ICON_URI,
            l10nID: "zotero-report-meta-pane-btn-reextract-vlm",
            onClick: ({ item }) => {
              void this.runAction(() => this.callbacks.onReRecognizeVlm(item));
            },
          },
          {
            type: "toggle-lock",
            icon: REPORT_ICON_URI,
            l10nID: "zotero-report-meta-pane-btn-lock",
            onClick: ({ item }) => {
              void this.runAction(() => this.callbacks.onToggleLock(item));
            },
          },
        ],
      });

      if (registered) {
        this.registeredKey = registered;
      }
    }

    if (
      this.registeredInfoRowKeys.length === 0
      && typeof this.itemPaneManager.registerInfoRow === "function"
    ) {
      const catRowKey = this.itemPaneManager.registerInfoRow({
        rowID: INFO_ROW_CATEGORY_ID,
        pluginID: this.pluginID,
        label: { l10nID: "zotero-report-meta-info-category" },
        position: "start",
        editable: false,
        onItemChange: ({ item, setEnabled, setEditable }) => {
          const fields = parseExtraReportFields(safeGetExtra(item));
          const visible = isReportPaneEligible(item) && Boolean(fields.category || fields.subtype);
          setEnabled(visible);
          setEditable(false);
        },
        onGetData: ({ item }) => {
          const fields = parseExtraReportFields(safeGetExtra(item));
          const templates = this.getTemplates();
          const catLabel = fields.category
            ? getCategoryLabelZh(fields.category, templates)
            : "";
          if (catLabel && fields.subtype) {
            return `${catLabel} · ${fields.subtype}`;
          }
          return catLabel || fields.subtype || "";
        },
      });
      if (catRowKey) this.registeredInfoRowKeys.push(catRowKey);

      const highlightsRowKey = this.itemPaneManager.registerInfoRow({
        rowID: INFO_ROW_HIGHLIGHTS_ID,
        pluginID: this.pluginID,
        label: { l10nID: "zotero-report-meta-info-highlights" },
        position: "afterCreators",
        editable: false,
        multiline: true,
        onItemChange: ({ item, setEnabled, setEditable }) => {
          const fields = parseExtraReportFields(safeGetExtra(item));
          const template = findCategoryTemplate(fields.category, this.getTemplates());
          const text = formatCategoryHighlights(fields, template);
          setEnabled(isReportPaneEligible(item) && Boolean(text));
          setEditable(false);
        },
        onGetData: ({ item }) => {
          const fields = parseExtraReportFields(safeGetExtra(item));
          const template = findCategoryTemplate(fields.category, this.getTemplates());
          return formatCategoryHighlights(fields, template);
        },
      });
      if (highlightsRowKey) this.registeredInfoRowKeys.push(highlightsRowKey);
    }
  }

  unregister(): void {
    const key = this.registeredKey;
    this.registeredKey = undefined;
    if (key) {
      this.itemPaneManager.unregisterSection(key);
    }

    const rowKeys = this.registeredInfoRowKeys.splice(0, this.registeredInfoRowKeys.length);
    if (typeof this.itemPaneManager.unregisterInfoRow === "function") {
      for (const rowKey of rowKeys) {
        this.itemPaneManager.unregisterInfoRow(rowKey);
      }
    }
  }

  private getTemplates(): CategoryTemplate[] {
    const resolved = this.callbacks.getCategoryTemplates?.();
    return resolved && resolved.length > 0 ? resolved : [...BUILT_IN_CATEGORY_TEMPLATES];
  }

  private renderBody(
    body: HTMLDivElement,
    doc: Document,
    item: Zotero.Item,
    editable: boolean,
    categoryOverride?: ReportCategory,
  ): void {
    this.cleanupBody(body);
    body.textContent = "";

    const templates = this.getTemplates();
    const fields = parseExtraReportFields(safeGetExtra(item));
    const activeCategory = categoryOverride ?? fields.category;
    const activeTemplate = findCategoryTemplate(activeCategory, templates);
    const locked = fields.status === "locked";
    const canEdit = editable && !locked;

    const removeListeners: Array<() => void> = [];
    const listen = (target: EventTarget, type: string, listener: EventListener) => {
      target.addEventListener(type, listener);
      removeListeners.push(() => target.removeEventListener(type, listener));
    };

    const grid = doc.createElementNS(HTML_NS, "div") as HTMLElement;
    grid.className = "zrm-pane-grid";
    grid.style.display = "grid";
    grid.style.gridTemplateColumns = "auto 1fr";
    grid.style.gap = "4px 8px";
    grid.style.alignItems = "center";

    const addRow = (l10nID: string, fallbackLabel: string, control: HTMLElement) => {
      const label = doc.createElementNS(HTML_NS, "label") as HTMLElement;
      label.textContent = l10nID ? this.label(l10nID, fallbackLabel) : fallbackLabel;
      label.style.fontSize = "12px";
      label.style.opacity = "0.85";
      grid.append(label, control);
    };

    const commitPatch = (patch: Partial<ExtraReportFields>) => {
      void this.runAction(() => this.callbacks.onUpdateExtraFields(item, patch));
    };

    // Category select
    const categorySelect = doc.createElementNS(HTML_NS, "select") as HTMLSelectElement;
    categorySelect.setAttribute("data-field", "category");
    categorySelect.disabled = !canEdit;
    const emptyCatOption = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
    emptyCatOption.value = "";
    emptyCatOption.textContent = "—";
    categorySelect.append(emptyCatOption);
    for (const tpl of templates) {
      const opt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
      opt.value = tpl.id;
      opt.textContent = `${tpl.label} (${tpl.id})`;
      categorySelect.append(opt);
    }
    if (activeCategory && !templates.some(t => t.id === activeCategory)) {
      const customOpt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
      customOpt.value = activeCategory;
      customOpt.textContent = activeCategory;
      categorySelect.append(customOpt);
    }
    categorySelect.value = activeCategory ?? "";

    // Subtype input + datalist
    const subtypeListId = "zrm-subtype-suggestions";
    const subtypeDatalist = doc.createElementNS(HTML_NS, "datalist") as HTMLDataListElement;
    subtypeDatalist.id = subtypeListId;
    for (const st of activeTemplate?.subtypes ?? []) {
      const opt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
      opt.value = st;
      subtypeDatalist.append(opt);
    }

    listen(categorySelect, "change", () => {
      const value = categorySelect.value as ReportCategory | "";
      commitPatch({ category: value || undefined });
      this.renderBody(body, doc, item, editable, value || undefined);
    });
    addRow("zotero-report-meta-pane-field-category", "Category", categorySelect);

    const subtypeWrap = doc.createElementNS(HTML_NS, "div") as HTMLElement;
    const subtypeInput = this.createTextInput(doc, "subtype", fields.subtype ?? "", canEdit);
    subtypeInput.setAttribute("list", subtypeListId);
    listen(subtypeInput, "change", () => {
      commitPatch({ subtype: subtypeInput.value.trim() || undefined });
    });
    subtypeWrap.append(subtypeInput, subtypeDatalist);
    addRow("zotero-report-meta-pane-field-subtype", "Subtype", subtypeWrap);

    // Dynamic fields strictly driven by active template (or fallback defaults)
    const activeFields: readonly CategoryFieldDefinition[] = activeTemplate
      ? activeTemplate.fields
      : DEFAULT_VISIBLE_FIELDS;

    for (const fieldDef of activeFields) {
      const control = this.createDynamicFieldControl(
        doc,
        fieldDef,
        fields,
        canEdit,
        listen,
        commitPatch,
      );
      const l10nID = fieldDef.isCustom ? "" : this.builtInFieldL10nId(fieldDef.key);
      addRow(l10nID, fieldDef.label, control);
    }

    // Read-only status, confidence, method
    const readonlyFields: Array<[string, string, string]> = [
      ["zotero-report-meta-pane-field-status", "Status", fields.status ?? "—"],
      [
        "zotero-report-meta-pane-field-confidence",
        "Confidence",
        fields.confidence !== undefined ? fields.confidence.toFixed(2) : "—",
      ],
      ["zotero-report-meta-pane-field-method", "Method", fields.method ?? "—"],
    ];
    for (const [l10nID, fallback, value] of readonlyFields) {
      const span = doc.createElementNS(HTML_NS, "span") as HTMLElement;
      span.setAttribute("data-readonly-field", l10nID);
      span.textContent = value;
      span.style.fontSize = "12px";
      addRow(l10nID, fallback, span);
    }

    body.append(grid);

    const protection = doc.createElementNS(HTML_NS, "details") as HTMLDetailsElement;
    protection.style.marginTop = "8px";
    const summary = doc.createElementNS(HTML_NS, "summary") as HTMLElement;
    const protectedKeys = new Set(fields.lockedFields ?? []);
    const updateSummary = () => {
      summary.textContent = `${this.label("zotero-report-meta-pane-locks", "Protected fields")} (${protectedKeys.size})`;
    };
    updateSummary();
    const hint = doc.createElementNS(HTML_NS, "p") as HTMLElement;
    hint.textContent = this.label("zotero-report-meta-pane-locks-hint", "Checked fields keep their values during recognition and local processing.");
    hint.style.fontSize = "12px";
    const choices = doc.createElementNS(HTML_NS, "div") as HTMLElement;
    choices.style.display = "grid";
    choices.style.gridTemplateColumns = "repeat(auto-fit, minmax(110px, 1fr))";
    const labels = new Map<string, string>();
    for (const key of [...NATIVE_LOCK_FIELDS, "category", "subtype"]) {
      labels.set(key, this.label(`zotero-report-meta-pane-field-${key}`, key));
    }
    for (const field of activeFields) {
      const key = field.isCustom ? `custom:${field.key}` : field.key;
      labels.set(key, field.isCustom ? field.label : this.label(this.builtInFieldL10nId(key), field.label));
    }
    // Keep locks from a previous category visible so the user can release them.
    for (const key of protectedKeys) if (!labels.has(key)) labels.set(key, key);
    for (const [key, name] of labels) {
      const label = doc.createElementNS(HTML_NS, "label") as HTMLLabelElement;
      const checkbox = doc.createElementNS(HTML_NS, "input") as HTMLInputElement;
      checkbox.type = "checkbox";
      checkbox.setAttribute("data-field", `lock:${key}`);
      checkbox.checked = protectedKeys.has(key);
      checkbox.disabled = !canEdit;
      listen(checkbox, "change", () => {
        if (checkbox.checked) protectedKeys.add(key);
        else protectedKeys.delete(key);
        updateSummary();
        commitPatch({ lockedFields: [...protectedKeys] });
      });
      const caption = doc.createElementNS(HTML_NS, "span") as HTMLElement;
      caption.textContent = name;
      label.append(checkbox, caption);
      choices.append(label);
    }
    protection.append(summary, hint, choices);
    body.append(protection);

    if (activeCategory && this.callbacks.onReRecognizeWithCategory) {
      const actionBar = doc.createElementNS(HTML_NS, "div") as HTMLElement;
      actionBar.style.marginTop = "6px";
      actionBar.style.display = "flex";
      actionBar.style.justifyContent = "flex-end";

      const reExtractBtn = doc.createElementNS(HTML_NS, "button") as HTMLButtonElement;
      reExtractBtn.type = "button";
      reExtractBtn.setAttribute("data-action", "re-recognize-category");
      reExtractBtn.disabled = locked;
      reExtractBtn.textContent = this.label(
        "zotero-report-meta-pane-btn-reextract-category",
        "按当前类目重新识别",
      );
      listen(reExtractBtn, "click", () => {
        void this.runAction(() => this.callbacks.onReRecognizeWithCategory?.(item, activeCategory));
      });
      actionBar.append(reExtractBtn);
      body.append(actionBar);
    }

    this.bodyCleanups.set(body, () => {
      for (const remove of removeListeners) remove();
    });
  }

  private createDynamicFieldControl(
    doc: Document,
    fieldDef: CategoryFieldDefinition,
    fields: Partial<ExtraReportFields>,
    canEdit: boolean,
    listen: (target: EventTarget, type: string, listener: EventListener) => void,
    commitPatch: (patch: Partial<ExtraReportFields>) => void,
  ): HTMLElement {
    const dataFieldAttr = fieldDef.isCustom ? `custom:${fieldDef.key}` : fieldDef.key;
    const currentValue = this.readFieldValue(fieldDef, fields);

    if (fieldDef.type === "select" && fieldDef.options && fieldDef.options.length > 0) {
      const select = doc.createElementNS(HTML_NS, "select") as HTMLSelectElement;
      select.setAttribute("data-field", dataFieldAttr);
      select.disabled = !canEdit;
      const emptyOpt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
      emptyOpt.value = "";
      emptyOpt.textContent = "—";
      select.append(emptyOpt);
      for (const optVal of fieldDef.options) {
        const opt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
        opt.value = optVal;
        opt.textContent = optVal;
        select.append(opt);
      }
      if (currentValue && !fieldDef.options.includes(currentValue)) {
        const extraOpt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
        extraOpt.value = currentValue;
        extraOpt.textContent = currentValue;
        select.append(extraOpt);
      }
      select.value = currentValue;
      listen(select, "change", () => {
        this.commitDynamicFieldValue(fieldDef, select.value, commitPatch);
      });
      return select;
    }

    const input = this.createTextInput(
      doc,
      dataFieldAttr,
      currentValue,
      canEdit,
      fieldDef.type === "date" ? "date" : "text",
    );
    listen(input, "change", () => {
      this.commitDynamicFieldValue(fieldDef, input.value, commitPatch);
    });
    return input;
  }

  private readFieldValue(
    fieldDef: CategoryFieldDefinition,
    fields: Partial<ExtraReportFields>,
  ): string {
    if (fieldDef.isCustom) {
      return fields.customFields?.[fieldDef.key] ?? "";
    }
    if (fieldDef.key === "analystsCerts") {
      return fields.analystsCerts?.join(", ") ?? "";
    }
    const val = fields[fieldDef.key as keyof ExtraReportFields];
    return typeof val === "string" || typeof val === "number" ? String(val) : "";
  }

  private commitDynamicFieldValue(
    fieldDef: CategoryFieldDefinition,
    rawValue: string,
    commitPatch: (patch: Partial<ExtraReportFields>) => void,
  ): void {
    const trimmed = rawValue.trim();
    if (fieldDef.isCustom) {
      commitPatch({
        customFields: {
          [fieldDef.key]: trimmed,
        },
      });
      return;
    }

    if (fieldDef.key === "analystsCerts") {
      const certs = trimmed
        .split(/[,，;\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
      commitPatch({ analystsCerts: certs.length > 0 ? certs : undefined });
      return;
    }

    if (fieldDef.key === "market") {
      commitPatch({ market: (trimmed || undefined) as ReportMarket | undefined });
      return;
    }

    commitPatch({ [fieldDef.key]: trimmed || undefined } as Partial<ExtraReportFields>);
  }

  private builtInFieldL10nId(key: string): string {
    const map: Record<string, string> = {
      entity: "zotero-report-meta-pane-field-entity",
      ticker: "zotero-report-meta-pane-field-ticker",
      market: "zotero-report-meta-pane-field-market",
      sector: "zotero-report-meta-pane-field-sector",
      rating: "zotero-report-meta-pane-field-rating",
      targetPrice: "zotero-report-meta-pane-field-target-price",
      period: "zotero-report-meta-pane-field-period",
      analystsCerts: "zotero-report-meta-pane-field-analysts-certs",
    };
    return map[key] ?? "";
  }

  private createTextInput(
    doc: Document,
    field: string,
    value: string,
    canEdit: boolean,
    inputType: "text" | "date" = "text",
  ): HTMLInputElement {
    const input = doc.createElementNS(HTML_NS, "input") as HTMLInputElement;
    input.type = inputType;
    input.setAttribute("data-field", field);
    input.value = value;
    input.disabled = !canEdit;
    input.style.width = "100%";
    input.style.boxSizing = "border-box";
    return input;
  }

  private cleanupBody(body: Element): void {
    const dispose = this.bodyCleanups.get(body);
    if (dispose) {
      this.bodyCleanups.delete(body);
      dispose();
    }
  }

  private label(l10nID: string, fallback: string): string {
    try {
      return this.localization?.formatValueSync(l10nID) ?? fallback;
    } catch {
      return fallback;
    }
  }

  private async runAction(action: () => boolean | void | Promise<boolean | void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (typeof Zotero !== "undefined") {
        Zotero.logError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }
}
