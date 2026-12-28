import { describe, expect, test, vi } from "vitest";
import {
  BUILT_IN_CATEGORY_TEMPLATES,
  PRESET_CUSTOM_TEMPLATES,
} from "../../src/core/schema/categoryTemplates";
import { ReportItemPaneSectionController } from "../../src/zotero/ui/itemPaneSection";
import type { ItemPaneManagerLike } from "../../src/zotero/ui/itemPaneSection";

class FakeElement {
  tagName: string;
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  style: Record<string, string> = {};
  className = "";
  id = "";
  type = "";
  value = "";
  disabled = false;
  checked = false;
  private _textContent = "";

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  get textContent(): string {
    return this._textContent;
  }

  set textContent(v: string) {
    this._textContent = v;
    if (v === "") this.children = [];
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  addEventListener(type: string, listener: (ev: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (ev: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ type });
    }
  }

  findByField(field: string): FakeElement | undefined {
    if (this.attributes.get("data-field") === field) return this;
    for (const child of this.children) {
      const found = child.findByField(field);
      if (found) return found;
    }
    return undefined;
  }

  findByAction(action: string): FakeElement | undefined {
    if (this.attributes.get("data-action") === action) return this;
    for (const child of this.children) {
      const found = child.findByAction(action);
      if (found) return found;
    }
    return undefined;
  }

  findByReadonly(l10nID: string): FakeElement | undefined {
    if (this.attributes.get("data-readonly-field") === l10nID) return this;
    for (const child of this.children) {
      const found = child.findByReadonly(l10nID);
      if (found) return found;
    }
    return undefined;
  }
}

function makeFakeDocument(): Document {
  return {
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  } as unknown as Document;
}

function makeItem(itemType: string, extra = "", isAttachment = false): Zotero.Item {
  return {
    itemType,
    isAttachment: () => isAttachment,
    isNote: () => false,
    isAnnotation: () => false,
    getField: (field: string) => (field === "extra" ? extra : ""),
  } as unknown as Zotero.Item;
}

describe("ReportItemPaneSectionController", () => {
  test("enables only for report items or Report-* extra items, renders grid, handles edits & buttons", () => {
    let capturedOptions:
      | _ZoteroTypes.ItemPaneManagerSection.ItemDetailsSectionOptions<string>
      | undefined;
    const itemPaneManager: ItemPaneManagerLike = {
      registerSection: vi.fn(options => {
        capturedOptions = options;
        return options.paneID;
      }),
      unregisterSection: vi.fn(() => true),
    };

    const callbacks = {
      onUpdateExtraFields: vi.fn(),
      onReRecognize: vi.fn(),
      onReRecognizeVlm: vi.fn(),
      onToggleLock: vi.fn(),
    };

    const controller = new ReportItemPaneSectionController({
      pluginID: "zotero-report-meta@zotero.local",
      callbacks,
      itemPaneManager,
    });
    controller.register();

    expect(capturedOptions?.paneID).toBe("zotero-report-meta-section");
    expect(capturedOptions?.sectionButtons?.map(b => b.type)).toEqual([
      "re-recognize",
      "re-recognize-vlm",
      "toggle-lock",
    ]);

    const setEnabled = vi.fn();
    const setSectionButtonStatus = vi.fn();
    const baseHookArgs = {
      paneID: "zotero-report-meta-section",
      doc: makeFakeDocument(),
      body: new FakeElement("div") as unknown as HTMLDivElement,
      tabType: "library",
      editable: true,
      setL10nArgs: vi.fn(),
      setEnabled,
      setSectionButtonStatus,
      setSectionSummary: vi.fn(),
    };

    // Academic paper without Report-* keys -> hidden
    const journalPaper = makeItem("journalArticle", "DOI: 10.1234/abc");
    capturedOptions?.onItemChange?.({ ...baseHookArgs, item: journalPaper } as never);
    expect(setEnabled).toHaveBeenLastCalledWith(false);

    // Document with Report-* keys -> enabled
    const docWithExtra = makeItem("document", "Report-Category: consulting\nReport-Status: ok");
    capturedOptions?.onItemChange?.({ ...baseHookArgs, item: docWithExtra } as never);
    expect(setEnabled).toHaveBeenLastCalledWith(true);

    // Report item -> enabled, render grid and trigger field update
    const reportItem = makeItem(
      "report",
      [
        "Report-Category: sellside_cn",
        "Report-Subtype: earnings_review",
        "Report-Entity: 宁德时代",
        "Report-Ticker: 300750.SZ",
        "Report-Market: CN-A",
        "Report-Sector: 新能源",
        "Report-Rating: 买入",
        "Report-Target-Price: 280 CNY",
        "Report-Period: 2025Q3",
        "Report-Confidence: 0.91",
        "Report-Method: text-llm",
        "Report-Status: ok",
      ].join("\n"),
    );

    const body = new FakeElement("div");
    capturedOptions?.onRender?.({
      ...baseHookArgs,
      body: body as unknown as HTMLDivElement,
      item: reportItem,
    } as never);

    const ratingInput = body.findByField("rating");
    expect(ratingInput?.value).toBe("买入");
    expect(body.findByReadonly("zotero-report-meta-pane-field-confidence")?.textContent).toBe("0.91");
    expect(body.findByReadonly("zotero-report-meta-pane-field-method")?.textContent).toBe("text-llm");

    if (!ratingInput) throw new Error("Missing rating input");
    ratingInput.value = "强烈推荐";
    ratingInput.dispatchEvent("change");
    expect(callbacks.onUpdateExtraFields).toHaveBeenCalledWith(reportItem, { rating: "强烈推荐" });

    const titleLock = body.findByField("lock:title")!;
    const ratingLock = body.findByField("lock:rating")!;
    titleLock.checked = true;
    titleLock.dispatchEvent("change");
    ratingLock.checked = true;
    ratingLock.dispatchEvent("change");
    expect(callbacks.onUpdateExtraFields).toHaveBeenLastCalledWith(reportItem, { lockedFields: ["title", "rating"] });
    expect(ratingInput.disabled).toBe(false);
    titleLock.checked = false;
    titleLock.dispatchEvent("change");
    expect(callbacks.onUpdateExtraFields).toHaveBeenLastCalledWith(reportItem, { lockedFields: ["rating"] });

    // Locked item disables editable fields and re-recognize button
    const lockedItem = makeItem("report", "Report-Status: locked");
    capturedOptions?.onItemChange?.({ ...baseHookArgs, item: lockedItem } as never);
    expect(setSectionButtonStatus).toHaveBeenCalledWith("re-recognize", { disabled: true });

    capturedOptions?.onRender?.({
      ...baseHookArgs,
      body: body as unknown as HTMLDivElement,
      item: lockedItem,
    } as never);
    expect(body.findByField("entity")?.disabled).toBe(true);
    expect(body.findByField("lock:title")?.disabled).toBe(true);

    // Trigger section buttons
    const eventArgs = { ...baseHookArgs, item: reportItem, event: {} } as never;
    capturedOptions?.sectionButtons?.[0]?.onClick(eventArgs);
    capturedOptions?.sectionButtons?.[1]?.onClick(eventArgs);
    capturedOptions?.sectionButtons?.[2]?.onClick(eventArgs);
    expect(callbacks.onReRecognize).toHaveBeenCalledWith(reportItem);
    expect(callbacks.onReRecognizeVlm).toHaveBeenCalledWith(reportItem);
    expect(callbacks.onToggleLock).toHaveBeenCalledWith(reportItem);

    controller.unregister();
    expect(itemPaneManager.unregisterSection).toHaveBeenCalledWith("zotero-report-meta-section");
  });

  test("dynamically switches fields per category, edits customFields, registers Info rows, and triggers category re-extract", () => {
    let capturedOptions:
      | _ZoteroTypes.ItemPaneManagerSection.ItemDetailsSectionOptions<string>
      | undefined;
    const capturedInfoRows: _ZoteroTypes.ItemPaneManagerInfoRow.InfoRowOptions<string>[] = [];

    const itemPaneManager: ItemPaneManagerLike = {
      registerSection: vi.fn(options => {
        capturedOptions = options;
        return options.paneID;
      }),
      unregisterSection: vi.fn(() => true),
      registerInfoRow: vi.fn(options => {
        capturedInfoRows.push(options);
        return `row-${options.rowID}`;
      }),
      unregisterInfoRow: vi.fn(() => true),
    };

    const callbacks = {
      getCategoryTemplates: () => [
        ...BUILT_IN_CATEGORY_TEMPLATES,
        ...PRESET_CUSTOM_TEMPLATES,
      ],
      onUpdateExtraFields: vi.fn(),
      onReRecognize: vi.fn(),
      onReRecognizeVlm: vi.fn(),
      onReRecognizeWithCategory: vi.fn(),
      onToggleLock: vi.fn(),
    };

    const controller = new ReportItemPaneSectionController({
      pluginID: "zotero-report-meta@zotero.local",
      callbacks,
      itemPaneManager,
    });
    controller.register();

    expect(capturedInfoRows).toHaveLength(2);

    const expertItem = makeItem(
      "report",
      [
        "Report-Category: expert_call",
        "Report-Subtype: expert_interview",
        "Report-Entity: 台积电",
        "Report-Sector: 半导体",
        "Report-Field-speaker: 王总监",
        "Report-Field-channel: 凯盛专家网络",
        "Report-Status: ok",
      ].join("\n"),
    );

    const baseHookArgs = {
      paneID: "zotero-report-meta-section",
      doc: makeFakeDocument(),
      body: new FakeElement("div") as unknown as HTMLDivElement,
      tabType: "library",
      editable: true,
      setL10nArgs: vi.fn(),
      setEnabled: vi.fn(),
      setSectionButtonStatus: vi.fn(),
      setSectionSummary: vi.fn(),
    };

    // Info row formatting
    const catRow = capturedInfoRows[0]!;
    const hlRow = capturedInfoRows[1]!;
    expect(catRow.onGetData({ rowID: catRow.rowID, item: expertItem, tabType: "library", editable: false })).toBe(
      "专家访谈/调研纪要 · expert_interview",
    );
    expect(hlRow.onGetData({ rowID: hlRow.rowID, item: expertItem, tabType: "library", editable: false })).toContain(
      "受访嘉宾/专家: 王总监",
    );

    // Dynamic pane renders expert_call fields (speaker/channel/topic), NOT sell-side rating/targetPrice
    const body = new FakeElement("div");
    capturedOptions?.onRender?.({
      ...baseHookArgs,
      body: body as unknown as HTMLDivElement,
      item: expertItem,
    } as never);

    expect(body.findByField("rating")).toBeUndefined();
    expect(body.findByField("targetPrice")).toBeUndefined();
    const speakerInput = body.findByField("custom:speaker");
    expect(speakerInput?.value).toBe("王总监");

    speakerInput!.value = "李总（封装厂厂长）";
    speakerInput!.dispatchEvent("change");
    expect(callbacks.onUpdateExtraFields).toHaveBeenCalledWith(expertItem, {
      customFields: { speaker: "李总（封装厂厂长）" },
    });

    // Switching category in select live-rerenders fields to sellside_cn
    const categorySelect = body.findByField("category")!;
    categorySelect.value = "sellside_cn";
    categorySelect.dispatchEvent("change");
    expect(callbacks.onUpdateExtraFields).toHaveBeenCalledWith(expertItem, { category: "sellside_cn" });
    expect(body.findByField("rating")).toBeDefined();
    expect(body.findByField("custom:speaker")).toBeUndefined();

    // Trigger inline "re-recognize with current category"
    const reExtractBtn = body.findByAction("re-recognize-category")!;
    reExtractBtn.dispatchEvent("click");
    expect(callbacks.onReRecognizeWithCategory).toHaveBeenCalledWith(expertItem, "sellside_cn");

    controller.unregister();
    expect(itemPaneManager.unregisterInfoRow).toHaveBeenCalledTimes(2);
    expect(itemPaneManager.unregisterInfoRow).toHaveBeenCalledWith("row-zotero-report-meta-info-category");
    expect(itemPaneManager.unregisterInfoRow).toHaveBeenCalledWith("row-zotero-report-meta-info-highlights");
  });
});
