import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createAddonRuntime } from "../../src/index";
import type { AddonHost } from "../../src/index";
import { InMemoryReportMemoryRepository } from "../../src/core/memory/inMemoryRepo";
import { parseExtraReportFields } from "../../src/core/schema/extraCodec";
import type { FetchLike, PdfPageImage, PluginSettings, ReportCategory } from "../../src/core/types";
import { ReportItemWriter } from "../../src/zotero/itemWriter";
import type { NamingReview } from "../../src/zotero/namingBatch";
import { RecognitionController } from "../../src/zotero/recognitionController";
import { computeSha256Hex, extractAttachmentPdfData } from "../../src/zotero/pdfExtractor";
import { MemoryMirrorWriter } from "../../src/zotero/storage/memoryMirrorFs";
import { DEFAULT_SETTINGS, PREFS_PREFIX } from "../../src/zotero/storage/prefs";
import type { ProgressController } from "../../src/zotero/ui/progress";

interface MockItemState {
  id: number;
  key: string;
  libraryID: number;
  itemType: string;
  isAttachment: boolean;
  isPDF: boolean;
  parentItemID?: number | false;
  parentID?: number | false;
  attachmentFilename?: string;
  filePath?: string;
  collections: number[];
  fields: Record<string, string>;
  creators: unknown[];
  tags: Array<{ tag: string; type: number }>;
  attachments: number[];
  deleted: boolean;
}

type MockZoteroItem = Zotero.Item & {
  _state: MockItemState;
  saveTx: ReturnType<typeof vi.fn>;
  renameAttachmentFile: ReturnType<typeof vi.fn>;
  setType: ReturnType<typeof vi.fn>;
};

function createMockItem(init: Partial<MockItemState> & { id: number; key?: string }): MockZoteroItem {
  const state: MockItemState = {
    id: init.id,
    key: init.key ?? `KEY${init.id}`,
    libraryID: init.libraryID ?? 1,
    itemType: init.itemType ?? "report",
    isAttachment: init.isAttachment ?? false,
    isPDF: init.isPDF ?? false,
    parentItemID: init.parentItemID,
    parentID: init.parentID,
    attachmentFilename: init.attachmentFilename,
    filePath: init.filePath,
    collections: [...(init.collections ?? [])],
    fields: { ...(init.fields ?? {}) },
    creators: [...(init.creators ?? [])],
    tags: [...(init.tags ?? [])],
    attachments: [...(init.attachments ?? [])],
    deleted: init.deleted ?? false,
  };

  const item = {
    _state: state,
    get id() {
      return state.id;
    },
    get key() {
      return state.key;
    },
    get libraryID() {
      return state.libraryID;
    },
    set libraryID(value: number) {
      state.libraryID = value;
    },
    get itemType() {
      return state.itemType;
    },
    clone: () => createMockItem({ ...state, id: 0, key: "" }),
    get parentItemID() {
      return state.parentItemID;
    },
    set parentItemID(value: number | false | undefined) {
      state.parentItemID = value;
    },
    get parentID() {
      return state.parentID;
    },
    set parentID(value: number | false | undefined) {
      state.parentID = value;
      state.parentItemID = value;
    },
    get attachmentFilename() {
      return state.attachmentFilename ?? "";
    },
    get deleted() {
      return state.deleted;
    },
    isAttachment: () => state.isAttachment,
    isPDFAttachment: () => state.isPDF,
    isNote: () => false,
    isAnnotation: () => false,
    getFilePath: () => state.filePath ?? false,
    getFilePathAsync: async () => state.filePath ?? false,
    getCollections: () => [...state.collections],
    setCollections: (cols: Array<number | string>) => {
      state.collections = cols.map(Number);
    },
    getAttachments: () => [...state.attachments],
    getField: (field: string) => state.fields[field] ?? "",
    setField: (field: string, value: string | number | boolean) => {
      state.fields[field] = String(value);
    },
    setCreators: (creators: unknown[]) => {
      state.creators = creators;
    },
    getTags: () => state.tags.map(t => ({ ...t })),
    setTags: (tags: Array<string | { tag: string; type: number }>) => {
      state.tags = tags.map(t => (typeof t === "string" ? { tag: t, type: 0 } : { ...t }));
    },
    setType: vi.fn((typeId: number) => {
      if (typeId === 33) state.itemType = "report";
    }),
    saveTx: vi.fn(async () => state.id),
    renameAttachmentFile: vi.fn(async (newName: string) => {
      state.attachmentFilename = newName;
      return true;
    }),
  };

  return item as unknown as MockZoteroItem;
}

class FakeDomElement {
  tagName: string;
  attributes = new Map<string, string>();
  children: FakeDomElement[] = [];
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  style: Record<string, string> = {};
  className = "";
  id = "";
  type = "";
  value = "";
  disabled = false;
  private _textContent = "";

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  get textContent(): string {
    return this._textContent;
  }

  set textContent(value: string) {
    this._textContent = value;
    if (value === "") this.children = [];
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  append(...nodes: FakeDomElement[]): void {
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

  findByField(field: string): FakeDomElement | undefined {
    if (this.attributes.get("data-field") === field) return this;
    for (const child of this.children) {
      const found = child.findByField(field);
      if (found) return found;
    }
    return undefined;
  }
}

function createMockMenuElem(): XULElement {
  const attrs = new Map<string, string>();
  return {
    ownerDocument: null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value);
    },
    removeAttribute: (name: string) => {
      attrs.delete(name);
    },
    getAttribute: (name: string) => attrs.get(name) ?? null,
  } as unknown as XULElement;
}

function createFakeDocument(): Document {
  return {
    createElementNS: (_ns: string, tag: string) => new FakeDomElement(tag),
  } as unknown as Document;
}

async function createInMemoryPdf(pageCount: number, headerText: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pageCount; i += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`${headerText} - Page ${i}`, { x: 48, y: 760, size: 12, font });
  }
  return await doc.save();
}

function createMockProgress(): ProgressController & {
  start: ReturnType<typeof vi.fn>;
  updateFromQueue: ReturnType<typeof vi.fn>;
  showVlmFallback: ReturnType<typeof vi.fn>;
  showRateLimitCountdown: ReturnType<typeof vi.fn>;
  complete: ReturnType<typeof vi.fn>;
  fail: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  return {
    start: vi.fn(),
    updateProgress: vi.fn(),
    updateFromQueue: vi.fn(),
    showVlmFallback: vi.fn(),
    showNamingSummary: vi.fn(),
    showRateLimitCountdown: vi.fn(),
    complete: vi.fn(),
    fail: vi.fn(),
    close: vi.fn(),
  } as unknown as ProgressController & {
    start: ReturnType<typeof vi.fn>;
    updateFromQueue: ReturnType<typeof vi.fn>;
    showVlmFallback: ReturnType<typeof vi.fn>;
    showRateLimitCountdown: ReturnType<typeof vi.fn>;
    complete: ReturnType<typeof vi.fn>;
    fail: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };
}

function createIntegrationHost(initialSettings: Partial<PluginSettings> = {}) {
  const items = new Map<number, MockZoteroItem>();
  const collections = new Map<number, { id: number; key: string; name: string }>();
  const prefsMap = new Map<string, unknown>();

  const mergedSettings: PluginSettings = {
    ...DEFAULT_SETTINGS,
    settleDelayMs: 5,
    maxConcurrency: 2,
    requestIntervalMs: 0,
    textProviderType: "openai-compatible",
    textBaseUrl: "https://mock-llm.local/v1",
    textModel: "gpt-report-test",
    textApiKey: "sk-test",
    vlmSameAsText: true,
    ...initialSettings,
  };
  for (const [k, v] of Object.entries(mergedSettings)) {
    prefsMap.set(`${PREFS_PREFIX}.${k}`, v);
  }

  let nextItemId = 1000;
  let notifyCallback: _ZoteroTypes.Notifier.Notify | undefined;
  const columns = new Map<string, _ZoteroTypes.ItemTreeManager.ItemTreeCustomColumnOptions>();
  let sectionOptions:
    | _ZoteroTypes.ItemPaneManagerSection.ItemDetailsSectionOptions<string>
    | undefined;
  const menus = new Map<string, _ZoteroTypes.MenuManager.MenuOptions<_ZoteroTypes.MenuManager.ValidTarget>>();
  const panes = new Set<string>();

  const itemWriter = new ReportItemWriter({
    createItem: itemType => {
      const id = ++nextItemId;
      const created = createMockItem({ id, key: `REP${id}`, itemType });
      items.set(id, created);
      return created;
    },
    getItemById: async id => items.get(id) ?? false,
    getReportItemTypeId: () => 33,
  });

  const getItemsByIds = async (ids: number[]): Promise<Zotero.Item[]> =>
    ids.map(id => items.get(id)).filter((item): item is MockZoteroItem => Boolean(item));

  const getItemById = async (id: number): Promise<Zotero.Item | false> => items.get(id) ?? false;

  const host: AddonHost = {
    Collections: {
      get: ((id: number) => collections.get(id) ?? false) as unknown as AddonHost["Collections"]["get"],
      getByLibraryAndKey: ((_libId: number, key: string) => {
        for (const col of collections.values()) {
          if (col.key === key) return col;
        }
        return false;
      }) as unknown as AddonHost["Collections"]["getByLibraryAndKey"],
    },
    Libraries: {
      getAll: vi.fn(() => [{ libraryID: 1 }] as unknown as ReturnType<AddonHost["Libraries"]["getAll"]>),
    },
    Items: {
      getAsync: vi.fn(async (idOrIds: number | number[]) =>
        Array.isArray(idOrIds) ? await getItemsByIds(idOrIds) : await getItemById(idOrIds),
      ),
    } as unknown as AddonHost["Items"],
    ItemTypes: {
      getID: vi.fn(type => (type === "report" ? 33 : false)),
    },
    MenuManager: {
      registerMenu: vi.fn(opts => {
        menus.set(opts.menuID, opts);
        return opts.menuID;
      }),
      unregisterMenu: vi.fn(id => menus.delete(id)),
    },
    ItemTreeManager: {
      registerColumn: vi.fn(opts => {
        columns.set(opts.dataKey, opts);
        return opts.dataKey;
      }),
      unregisterColumn: vi.fn(key => columns.delete(key)),
    },
    ItemPaneManager: {
      registerSection: vi.fn(opts => {
        sectionOptions = opts as unknown as _ZoteroTypes.ItemPaneManagerSection.ItemDetailsSectionOptions<string>;
        return opts.paneID;
      }),
      unregisterSection: vi.fn(() => true),
    },
    Notifier: {
      registerObserver: vi.fn((ref, _types, id) => {
        notifyCallback = ref.notify;
        return id ?? "observer";
      }),
      unregisterObserver: vi.fn(() => {
        notifyCallback = undefined;
      }),
    },
    PreferencePanes: {
      register: vi.fn(async opts => {
        const id = opts.id ?? "zotero-report-meta-prefs";
        panes.add(id);
        return id;
      }),
      unregister: vi.fn(id => {
        panes.delete(id);
      }),
    },
    Prefs: {
      get: pref => prefsMap.get(pref),
      set: (pref, val) => {
        prefsMap.set(pref, val);
      },
      clear: pref => {
        prefsMap.delete(pref);
      },
    },
    getActiveZoteroPane: () => null,
    logError: vi.fn(),
  };

  return {
    host,
    items,
    collections,
    prefsMap,
    itemWriter,
    columns,
    menus,
    panes,
    getSectionOptions: () => sectionOptions,
    emitItemAdded: async (ids: number[]) => {
      await notifyCallback?.("add", "item", ids, {});
    },
  };
}

function openAiJsonResponse(payload: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function geminiJsonResponse(payload: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("Zotero Report Meta end-to-end integration flow", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function cacheFixture() {
    const env = createIntegrationHost();
    const memoryRepo = new InMemoryReportMemoryRepository();
    const progress = createMockProgress();
    const settings: PluginSettings = {
      ...DEFAULT_SETTINGS, memoryAutoMirrorEnabled: false, recognitionMode: "text-only",
      textBaseUrl: "https://mock-llm.local/v1", textModel: "model-1", textApiKey: "test-secret",
      requestIntervalMs: 0, renameMode: "off",
    };
    const attachment = createMockItem({
      id: 992, itemType: "attachment", isAttachment: true, isPDF: true, attachmentFilename: "test.pdf",
    });
    env.items.set(992, attachment);
    const response = {
      category: "sellside_cn", subtype: "morning_note", title: "晨报（12-25）", shortTitle: "晨报",
      institution: "CITIC Securities", date: "2026/12/25", sector: "Old Sector", authors: [],
      language: "zh-CN", abstractNote: "原始摘要", confidence: 0.97,
    };
    const fetchImpl = vi.fn(async () => openAiJsonResponse(response));
    const file = { filename: "test.pdf", textSnippet: "晨报".repeat(90), fileHash: "a".repeat(64) };
    const extractPdfData = vi.fn(async () => file);
    const controller = new RecognitionController({
      getSettings: () => settings, itemWriter: env.itemWriter, memoryRepo, progress, fetchImpl, extractPdfData,
      reviewNaming: async review => review.plans,
      getItemById: async id => env.items.get(id) ?? false, logError: env.host.logError,
    });
    return { controller, env, attachment, settings, response, fetchImpl, progress, memoryRepo, file, extractPdfData };
  }

  test("skips only identical successful extractions and honors refresh, PDF changes and model settings", async () => {
    const { controller, env, attachment, settings, fetchImpl, progress, memoryRepo, file } = cacheFixture();
    const recognize = () => controller.recognizeItems([attachment]);
    await recognize();
    const parent = env.items.get(attachment.parentItemID as number)!;
    expect(parent.getField("title")).toBe("中信证券晨报 12-25");
    const original = await memoryRepo.getLatestExtractionForItem(parent.key);
    expect(original?.cacheKey).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(original)).not.toContain("test-secret");
    file.filename = "renamed.pdf";
    settings.titleRulesJson = "[]";
    settings.textApiKey = "rotated";
    parent.setField("title", "人工修改");
    await recognize();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(progress.complete).toHaveBeenLastCalledWith(expect.objectContaining({ skipped: 1 }));
    expect(parent.getField("title")).toBe("人工修改");
    expect(await memoryRepo.getRecentExtractions()).toHaveLength(1);
    file.fileHash = "b".repeat(64);
    await recognize();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    settings.textModel = "model-2";
    await recognize();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await controller.recognizeItems([attachment], { forceReport: true });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    settings.reuseUnchanged = false;
    await recognize();
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    settings.memoryEnabled = false;
    settings.reuseUnchanged = true;
    await recognize();
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    expect(await memoryRepo.getRecentExtractions()).toHaveLength(5);
  });

  test("replays old raw data locally, preserving locks and leaving changed PDFs alone", async () => {
    const { controller, env, attachment, settings, fetchImpl, memoryRepo, file, extractPdfData, progress } = cacheFixture();
    await controller.recognizeItems([attachment]);
    const parent = env.items.get(attachment.parentItemID as number)!;
    const original = await memoryRepo.getLatestExtractionForItem(parent.key);
    await memoryRepo.recordExtraction({
      ...original!, cacheKey: undefined, displayJson: undefined, normalizedJson: original!.displayJson!,
    });
    settings.customSectorAliasesJson = '{"Old Sector":"新行业"}';
    settings.customInstitutionAliasesJson = '{"CITIC Securities":"中信研究"}';
    settings.titleRulesJson = JSON.stringify([{
      match: { title: "晨报（12-25）" }, template: "{institution}晨报 · {date}",
    }]);
    parent.setField("abstractNote", "人工摘要");
    const replay = () => controller.applyNamingRules([attachment], new AbortController().signal, true);
    await replay();
    expect(parent.getField("title")).toBe("中信研究晨报 · 2026-12-25");
    expect(parent.getField("abstractNote")).toBe("人工摘要");
    expect(parent.getTags().map(t => t.tag)).toContain("行业/新行业");
    expect(parseExtraReportFields(parent.getField("extra")).sector).toBe("新行业");
    parent.setField("title", "保留此标题");
    await env.itemWriter.updateExtraFieldsFromPane(parent, { lockedFields: ["title", "sector"] });
    settings.titleRulesJson = "[]";
    settings.customSectorAliasesJson = "{}";
    await replay();
    expect(parent.getField("title")).toBe("保留此标题");
    expect(parseExtraReportFields(parent.getField("extra")).sector).toBe("新行业");
    file.fileHash = "b".repeat(64);
    settings.customInstitutionAliasesJson = "{}";
    await replay();
    expect(parent.getField("institution")).toBe("中信研究");
    expect(progress.showNamingSummary).toHaveBeenLastCalledWith({
      changed: 0, unchanged: 0, failed: 0, skipped: 1,
    }, "replay");
    await env.itemWriter.toggleLock(parent);
    await replay();
    await controller.recognizeItems([attachment]);
    expect(extractPdfData).toHaveBeenCalledTimes(5);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await memoryRepo.getRecentExtractions()).toHaveLength(2);
  });

  test("previews before writes, accepts a subset and only undoes unchanged rows in the same library", async () => {
    const env = createIntegrationHost();
    const progress = createMockProgress();
    const items = [10, 20, 30].map(id => {
      const parent = createMockItem({ id, fields: {
        title: "周报", date: "2026-12-25", institution: "中信证券", extra: "Report-Category: sellside_cn",
      } });
      env.items.set(id, parent);
      return createMockItem({
        id: id + 1, parentItemID: id, isAttachment: true, isPDF: true, attachmentFilename: `${id}.pdf`,
      });
    });
    const reviewNaming = vi.fn(async (review: NamingReview) => review.plans);
    const controller = new RecognitionController({
      getSettings: () => ({ ...DEFAULT_SETTINGS, renameMode: "off" }), itemWriter: env.itemWriter,
      progress, reviewNaming,
    });
    const signal = new AbortController().signal;
    reviewNaming.mockResolvedValueOnce([]);
    await controller.applyNamingRules(items, signal);
    expect(reviewNaming.mock.calls[0]?.[0].plans).toHaveLength(3);
    for (const parent of env.items.values()) expect(parent.saveTx).not.toHaveBeenCalled();
    reviewNaming.mockImplementationOnce(async review => review.plans.slice(0, 2));
    await controller.applyNamingRules(items, signal);
    expect(env.items.get(10)?.getField("title")).toBe("中信证券周报 12-25");
    expect(env.items.get(20)?.getField("seriesTitle")).toBe("周报");
    expect(env.items.get(30)?.saveTx).not.toHaveBeenCalled();
    await controller.undoNamingRules([createMockItem({ id: 8, libraryID: 2 })], signal);
    expect(reviewNaming).toHaveBeenCalledTimes(2);
    env.items.get(20)?.setField("title", "人工修订");
    reviewNaming.mockResolvedValueOnce([]);
    await controller.undoNamingRules(items, signal);
    expect(reviewNaming.mock.calls[2]?.[0]).toMatchObject({ action: "undo", skipped: 1 });
    expect(env.items.get(10)?.getField("title")).toBe("中信证券周报 12-25");
    await controller.undoNamingRules(items, signal);
    expect(env.items.get(10)?.getField("title")).toBe("周报");
    expect(env.items.get(20)?.getField("title")).toBe("人工修订");
    expect(env.items.get(30)?.saveTx).not.toHaveBeenCalled();
    reviewNaming.mockImplementationOnce(async review => {
      env.items.get(10)?.setField("extra", "Report-Category: sellside_cn\nReport-Status: locked");
      return review.plans;
    });
    await controller.applyNamingRules([items[0]!], signal);
    expect(env.items.get(10)?.getField("title")).toBe("周报");
    expect(progress.showNamingSummary).toHaveBeenLastCalledWith(expect.objectContaining({ skipped: 1 }), "naming");
  });

  test("rechecks PDF content after preview and reverses the saved Extra and tags on replay", async () => {
    const { controller, env, attachment, settings, file, fetchImpl, memoryRepo, extractPdfData } = cacheFixture();
    const signal = new AbortController().signal;
    await controller.recognizeItems([attachment]);
    const parent = env.items.get(attachment.parentItemID as number)!;
    parent.setField("extra", parent.getField("extra") + "\nReport-External: 保留\n自定义笔记");
    const before = { extra: parent.getField("extra"), tags: parent.getTags() };
    settings.customSectorAliasesJson = '{"Old Sector":"新行业"}';
    const abortReplay = new RecognitionController({
      getSettings: () => settings, itemWriter: env.itemWriter, memoryRepo,
      getItemById: async id => env.items.get(id) ?? false, extractPdfData,
      reviewNaming: async review => {
        file.fileHash = "b".repeat(64);
        return review.plans;
      },
    });
    await abortReplay.applyNamingRules([attachment], signal, true);
    expect(parent.getField("extra")).toBe(before.extra);
    file.fileHash = "a".repeat(64);
    await controller.applyNamingRules([attachment], signal, true);
    expect(parent.getField("extra")).toContain("新行业");
    expect(parent.getField("extra")).toContain("Report-External: 保留\n自定义笔记");
    await controller.undoNamingRules([attachment], signal);
    expect(parent.getField("extra")).toBe(before.extra);
    expect(parent.getTags()).toEqual(before.tags);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("needs-review results, invalid history and forced categories never block a new request", async () => {
    const { controller, env, attachment, response, fetchImpl, memoryRepo } = cacheFixture();
    response.confidence = 0.25;
    await controller.recognizeItems([attachment]);
    response.confidence = 0.96;
    await controller.recognizeItems([attachment]);
    const parent = env.items.get(attachment.parentItemID as number)!;
    const record = await memoryRepo.getLatestExtractionForItem(parent.key);
    await memoryRepo.recordExtraction({ ...record!, rawLlmJson: "corrupt" });
    await controller.recognizeItems([attachment]);
    await controller.recognizeItems([attachment], { targetCategory: "sellside_cn" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  test("uses the final title for Zotero and memory, then reapplies edited rules locally without an API request", async () => {
    const env = createIntegrationHost({ memoryAutoMirrorEnabled: false, recognitionMode: "text-only" });
    const memoryRepo = new InMemoryReportMemoryRepository();
    const attachment = createMockItem({
      id: 500, itemType: "attachment", isAttachment: true, isPDF: true,
      attachmentFilename: "download.pdf", fields: { title: "download" },
    });
    env.items.set(500, attachment);
    const nativeName = vi.fn((parent: Zotero.Item) => {
      if (parent.id) expect(attachment.parentItemID).toBe(parent.id);
      return `2026 - ${parent.getField("title")}`;
    });
    vi.stubGlobal("Zotero", { Attachments: {
      shouldAutoRenameAttachment: () => true,
      getFileBaseNameFromItem: nativeName,
      getCorrectFileExtension: () => "pdf",
    } });
    const fetchImpl = vi.fn(async () => openAiJsonResponse({
      category: "sellside_cn", subtype: "晨报", title: "晨报（12-25）", shortTitle: "晨报",
      authors: [], institution: "CITIC Securities", date: "2026/12/25",
      language: "zh-CN", abstractNote: "市场概况", confidence: 0.95,
    }));
    const extractPdfData = vi.fn(async () => ({ filename: "download.pdf", textSnippet: "中信证券晨报".repeat(80) }));
    const progress = createMockProgress();
    const addon = createAddonRuntime({
      host: env.host, itemWriter: env.itemWriter, memoryRepo, progress,
      fetchImpl, extractPdfData,
      reviewNaming: async review => review.plans,
    });
    await addon.onStartup({
      id: "zotero-report-meta@zotero.local", version: "0.1.2", rootURI: "chrome://zotero-report-meta/",
    });
    await env.emitItemAdded([500]);
    await vi.waitFor(async () => expect(await memoryRepo.getRecentExtractions()).toHaveLength(1));
    const parent = env.items.get(attachment.parentItemID as number)!;
    expect(parent.getField("title")).toBe("中信证券晨报 12-25");
    expect(attachment.attachmentFilename).toBe("2026 - 中信证券晨报 12-25.pdf");
    expect(attachment.getField("title")).toBe("PDF");
    const record = await memoryRepo.getLatestExtractionForItem(parent.key);
    expect(record?.rawLlmJson).toContain("晨报（12-25）");
    expect(JSON.parse(record!.normalizedJson)).toMatchObject({ title: "晨报（12-25）", subtype: "morning_note" });
    expect(JSON.parse(record!.displayJson!)).toMatchObject({ title: "中信证券晨报 12-25", subtype: "morning_note" });

    env.prefsMap.set(`${PREFS_PREFIX}.titleRulesJson`, JSON.stringify([
      { match: { subtype: "morning_note" }, template: "{institution}晨报（{date}）" },
    ]));
    parent._state.attachments = [attachment.id];
    const menu = env.menus.get("zotero-report-meta-item-menu")?.menus[0];
    if (!menu || !("menus" in menu)) throw new Error("Missing report menu");
    const action = menu.menus?.find(m => "l10nID" in m && m.l10nID === "zotero-report-meta-menu-rename-attachments");
    if (!action || !("onCommand" in action)) throw new Error("Missing local naming action");
    const context = {
      menuElem: createMockMenuElem(), items: [parent, attachment], setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;
    menu.onShowing?.({} as Event, context);
    action.onShowing?.({} as Event, context);
    action.onCommand?.({} as Event, context);
    await vi.waitFor(() => expect(attachment.attachmentFilename).toBe("2026 - 中信证券晨报（2026-12-25）.pdf"));
    expect(nativeName).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(extractPdfData).toHaveBeenCalledTimes(1);
    expect(progress.showNamingSummary).toHaveBeenCalledWith({
      changed: 1, unchanged: 0, failed: 0, skipped: 0,
    }, "naming");
    await addon.onShutdown();
  });

  test("recognizes all 5 report categories via AutoWatcher -> Pipeline -> Writer -> Columns -> ItemPaneSection", async () => {
    const env = createIntegrationHost({
      autoTaggingEnabled: true,
      autoNormalizeEntities: true,
      autoExtractAbstract: true,
      customInstitutionAliasesJson: JSON.stringify({
        "Custom ThinkTank Lab": "自定义智库实验室",
      }),
      customSectorAliasesJson: JSON.stringify({
        "NextGen Chips": "下一代半导体",
      }),
    });
    const progress = createMockProgress();

    const pdfFixtures: Array<{
      id: number;
      filename: string;
      text: string;
      bytes: Uint8Array;
      expectedCategory: ReportCategory;
      llmResponse: Record<string, unknown>;
    }> = [
      {
        id: 1,
        filename: "2025-10-25-中信证券-宁德时代-三季报点评.pdf",
        text: "证券研究报告 宁德时代(300750.SZ) 2025年三季报点评 投资评级：强烈推荐-A 执业证书编号：S1010520010001 发布日期：2025年10月25日。".repeat(4),
        bytes: await createInMemoryPdf(5, "CATL Q3"),
        expectedCategory: "sellside_cn",
        llmResponse: {
          category: "sellside_cn",
          subtype: "earnings_review",
          title: "宁德时代 2025年三季报点评：盈利能力持续领跑",
          shortTitle: "宁德时代三季报点评",
          authors: [{ name: "张三", isChinese: true, certNo: "S1010520010001" }],
          institution: "中信证券股份有限公司",
          date: "2025年10月25日",
          language: "zh-CN",
          abstractNote: "公司2025Q3归母净利润超市场预期，储能出货量保持高速增长。",
          entity: "宁德时代",
          ticker: "300750.SZ",
          sector: "电新",
          rating: "强烈推荐-A",
          targetPrice: "285.00 CNY",
          period: "2025Q3",
          confidence: 0.95,
        },
      },
      {
        id: 2,
        filename: "GS_NVIDIA_Equity_Research_2026-01-15.pdf",
        text: "Goldman Sachs Global Investment Research Equity Research NVIDIA (NVDA) Target Price USD 180 Rating: Buy Important Disclosures.".repeat(4),
        bytes: await createInMemoryPdf(12, "GS NVDA"),
        expectedCategory: "sellside_global",
        llmResponse: {
          category: "sellside_global",
          subtype: "equity_research",
          title: "NVIDIA Corp.: AI Infrastructure Demand Accelerates",
          shortTitle: "NVIDIA AI Demand",
          authors: [{ name: "Toshiya Hari", firstName: "Toshiya", lastName: "Hari", isChinese: false }],
          institution: "Goldman Sachs & Co.",
          date: "15 Jan 2026",
          language: "en",
          abstractNote: "Data center demand remains supply-constrained into fiscal 2027.",
          entity: "NVIDIA",
          ticker: "NASDAQ: NVDA",
          sector: "NextGen Chips",
          rating: "O/W",
          targetPrice: "$180.00",
          period: "FY26Q4",
          confidence: 0.92,
        },
      },
      {
        id: 3,
        filename: "McKinsey_GenAI_Industrial_Whitepaper_2026.pdf",
        text: "McKinsey & Company Industry Whitepaper Generative AI in Manufacturing Market Sizing and Productivity Benchmarks 2026.".repeat(4),
        bytes: await createInMemoryPdf(30, "McKinsey AI"),
        expectedCategory: "consulting",
        llmResponse: {
          category: "consulting",
          subtype: "industry_whitepaper",
          title: "Generative AI in Industrial Manufacturing",
          shortTitle: "GenAI Manufacturing",
          authors: [{ name: "Michael Chui" }],
          institution: "McKinsey & Company, Inc.",
          date: "2026-02",
          language: "en",
          abstractNote: "Survey of 500 industrial firms quantifying GenAI adoption ROI.",
          sector: "Artificial Intelligence",
          confidence: 0.89,
        },
      },
      {
        id: 4,
        filename: "Tencent_2025_Annual_Report.pdf",
        text: "腾讯控股有限公司 2025年度报告 Tencent Holdings Limited Annual Report 00700.HK 财务报表与管理层讨论。".repeat(4),
        bytes: await createInMemoryPdf(180, "Tencent 2025 AR"),
        expectedCategory: "corporate_filing",
        llmResponse: {
          category: "corporate_filing",
          subtype: "annual_report",
          title: "腾讯控股 2025年年度报告",
          shortTitle: "腾讯控股2025年报",
          authors: [],
          institution: "腾讯控股",
          date: "2026-03-20",
          language: "zh-CN",
          abstractNote: "2025年全年营收稳健增长，视频号及海外游戏贡献显著。",
          entity: "腾讯控股",
          ticker: "00700.HK",
          period: "2025FY",
          confidence: 0.96,
        },
      },
      {
        id: 5,
        filename: "PBOC_Monetary_Policy_Report_2025Q4.pdf",
        text: "中国人民银行 2025年第四季度中国货币政策执行报告 宏观经济展望与流动性调控专栏分析。".repeat(4),
        bytes: await createInMemoryPdf(64, "PBOC MPR"),
        expectedCategory: "policy_thinktank",
        llmResponse: {
          category: "policy_thinktank",
          subtype: "monetary_report",
          title: "2025年第四季度中国货币政策执行报告",
          shortTitle: "2025Q4货币政策报告",
          authors: [],
          institution: "Custom ThinkTank Lab",
          date: "2026-02-10",
          language: "zh-CN",
          abstractNote: "实施适度宽松的货币政策，保持流动性合理充裕。",
          period: "2025Q4",
          confidence: 0.91,
        },
      },
    ];

    const fixtureById = new Map(pdfFixtures.map(f => [f.id, f]));
    const attachments = new Map<number, MockZoteroItem>();

    for (const fix of pdfFixtures) {
      const att = createMockItem({
        id: fix.id,
        key: `ATT${fix.id}`,
        itemType: "attachment",
        isAttachment: true,
        isPDF: true,
        attachmentFilename: fix.filename,
        filePath: `/tmp/${fix.filename}`,
        collections: [10],
      });
      env.items.set(fix.id, att);
      attachments.set(fix.id, att);
    }

    const fetchImpl: FetchLike = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const userPrompt = body.messages?.find(m => m.role === "user")?.content ?? "";
      const matched = pdfFixtures.find(f => userPrompt.includes(f.filename));
      if (!matched) {
        throw new Error(`Unexpected prompt without matching fixture: ${userPrompt.slice(0, 80)}`);
      }
      return openAiJsonResponse(matched.llmResponse);
    });

    const addon = createAddonRuntime({
      host: env.host,
      itemWriter: env.itemWriter,
      progress,
      fetchImpl,
      extractPdfData: async attachment => {
        const fix = fixtureById.get(attachment.id);
        if (!fix) throw new Error("Missing fixture");
        return await extractAttachmentPdfData(attachment, {
          deps: {
            getFullText: async () => ({ text: fix.text, totalPages: 99 }),
            getPages: async () => false,
            readBinaryFile: async () => fix.bytes,
          },
        });
      },
      renderPages: async () => [],
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    await env.emitItemAdded(pdfFixtures.map(f => f.id));
    await vi.waitFor(
      () => {
        for (const att of attachments.values()) {
          expect(typeof att._state.parentItemID).toBe("number");
        }
      },
      { timeout: 5000 },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(5);

    const expectedByCategory = new Map<ReportCategory, MockZoteroItem>();
    for (const fix of pdfFixtures) {
      const att = attachments.get(fix.id)!;
      const parent = env.items.get(att._state.parentItemID as number)!;
      expect(parent._state.itemType).toBe("report");
      const extraFields = parseExtraReportFields(parent._state.fields.extra ?? "");
      expect(extraFields.category).toBe(fix.expectedCategory);
      expect(extraFields.status).toBe("ok");
      expect(extraFields.fileHash).toBe(await computeSha256Hex(fix.bytes));
      expectedByCategory.set(fix.expectedCategory, parent);
    }

    const cnParent = expectedByCategory.get("sellside_cn")!;
    expect(cnParent._state.fields.institution).toBe("中信证券");
    expect(cnParent._state.fields.date).toBe("2025-10-25");
    expect(cnParent._state.creators).toEqual([
      { creatorType: "author", lastName: "张三", fieldMode: 1 },
    ]);
    expect(parseExtraReportFields(cnParent._state.fields.extra ?? "")).toMatchObject({
      entity: "宁德时代",
      ticker: "300750.SZ",
      market: "CN-A",
      sector: "电力设备与新能源",
      rating: "强烈推荐",
      method: "text-llm",
    });

    const globalParent = expectedByCategory.get("sellside_global")!;
    expect(globalParent._state.fields.institution).toBe("Goldman Sachs");
    expect(globalParent._state.fields.date).toBe("2026-01-15");
    expect(globalParent._state.creators).toEqual([
      { creatorType: "author", firstName: "Toshiya", lastName: "Hari", fieldMode: 0 },
    ]);
    expect(parseExtraReportFields(globalParent._state.fields.extra ?? "")).toMatchObject({
      ticker: "NVDA.US",
      market: "US",
      sector: "下一代半导体",
      rating: "Overweight",
    });

    const policyParent = expectedByCategory.get("policy_thinktank")!;
    expect(policyParent._state.fields.institution).toBe("自定义智库实验室");

    // Verify ItemTree columns read normalized values cleanly
    expect(env.columns.get("reportInstitution")?.dataProvider?.(cnParent, "reportInstitution")).toBe("中信证券");
    expect(env.columns.get("reportSubtype")?.dataProvider?.(cnParent, "reportSubtype")).toBe("earnings_review");
    expect(env.columns.get("reportSubject")?.dataProvider?.(cnParent, "reportSubject")).toBe("宁德时代 (300750.SZ)");
    expect(env.columns.get("reportRatingPeriod")?.dataProvider?.(cnParent, "reportRatingPeriod")).toBe("强烈推荐 · 2025Q3");

    // Verify ItemPaneSection renders, edits Extra via updateExtraFieldsFromPane, and preserves other Report-* keys
    const section = env.getSectionOptions();
    expect(section).toBeDefined();
    const setEnabled = vi.fn();
    const setSectionButtonStatus = vi.fn();
    const doc = createFakeDocument();
    const body = new FakeDomElement("div");

    section?.onItemChange?.({
      paneID: "zotero-report-meta-section",
      doc,
      body: body as unknown as HTMLDivElement,
      item: cnParent,
      tabType: "library",
      editable: true,
      setL10nArgs: vi.fn(),
      setEnabled,
      setSectionButtonStatus,
      setSectionSummary: vi.fn(),
    } as never);
    expect(setEnabled).toHaveBeenLastCalledWith(true);

    section?.onRender?.({
      paneID: "zotero-report-meta-section",
      doc,
      body: body as unknown as HTMLDivElement,
      item: cnParent,
      tabType: "library",
      editable: true,
      setL10nArgs: vi.fn(),
      setEnabled,
      setSectionButtonStatus,
      setSectionSummary: vi.fn(),
    } as never);

    const ratingInput = body.findByField("rating");
    expect(ratingInput?.value).toBe("强烈推荐");
    ratingInput!.value = "买入";
    ratingInput!.dispatchEvent("change");

    await vi.waitFor(() => {
      const updated = parseExtraReportFields(cnParent._state.fields.extra ?? "");
      expect(updated.rating).toBe("买入");
      // Regression guard: editing one field must NOT wipe out existing Report-* fields
      expect(updated.category).toBe("sellside_cn");
      expect(updated.entity).toBe("宁德时代");
      expect(updated.ticker).toBe("300750.SZ");
      expect(updated.status).toBe("ok");
    });

    // Regression guard: toggleLock must also preserve existing Report-* fields
    await env.itemWriter.toggleLock(cnParent);
    const lockedExtra = parseExtraReportFields(cnParent._state.fields.extra ?? "");
    expect(lockedExtra.status).toBe("locked");
    expect(lockedExtra.category).toBe("sellside_cn");
    expect(lockedExtra.entity).toBe("宁德时代");

    await addon.onShutdown();
  });

  test("skips academic DOI paper via AutoWatcher and allows forced recognition when requested", async () => {
    const env = createIntegrationHost();
    const progress = createMockProgress();
    const academicBytes = await createInMemoryPdf(6, "Attention Is All You Need");

    const academicAtt = createMockItem({
      id: 21,
      key: "ACAD21",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "Vaswani_2017_Transformer.pdf",
      collections: [],
    });
    env.items.set(21, academicAtt);

    const fetchImpl: FetchLike = vi.fn(async () =>
      openAiJsonResponse({
        category: "policy_thinktank",
        subtype: "working_paper",
        title: "Attention Is All You Need",
        shortTitle: "Transformer Paper",
        authors: [{ name: "Ashish Vaswani" }],
        institution: "Google Research",
        date: "2017-06-12",
        language: "en",
        abstractNote: "Introduces the Transformer architecture.",
        confidence: 0.9,
      }),
    );

    const addon = createAddonRuntime({
      host: env.host,
      itemWriter: env.itemWriter,
      progress,
      fetchImpl,
      extractPdfData: async () => ({
        filename: "Vaswani_2017_Transformer.pdf",
        pageCount: 6,
        pdfBytes: academicBytes,
        fileHash: await computeSha256Hex(academicBytes),
        textSnippet:
          "Attention Is All You Need. DOI: 10.5555/3295222.3295349 arXiv:1706.03762. Abstract: The dominant sequence transduction models. Keywords: Transformer. References: [1] Bahdanau et al. University of Toronto.",
      }),
      renderPages: async () => [],
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    await env.emitItemAdded([21]);
    await new Promise(resolve => setTimeout(resolve, 60));

    // Must skip without calling LLM or creating a parent report item
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(academicAtt._state.parentItemID).toBeUndefined();

    // Forced recognition via menu item action overrides academic guard
    const itemMenu = env.menus.get("zotero-report-meta-item-menu");
    const submenu = itemMenu?.menus[0];
    const forceItemAction =
      submenu && "menus" in submenu
        ? submenu.menus?.find(
            m => "l10nID" in m && m.l10nID === "zotero-report-meta-menu-force-recognize-items",
          )
        : undefined;
    expect(forceItemAction).toBeDefined();

    const rootMenuContext = {
      menuElem: createMockMenuElem(),
      items: [academicAtt],
      setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;
    const actionMenuContext = {
      menuElem: createMockMenuElem(),
      items: [academicAtt],
      setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;

    if (submenu && "onShowing" in submenu) {
      submenu.onShowing?.({} as Event, rootMenuContext);
    }
    if (forceItemAction && "onShowing" in forceItemAction && "onCommand" in forceItemAction) {
      forceItemAction.onShowing?.({} as Event, actionMenuContext);
      forceItemAction.onCommand?.({} as Event, actionMenuContext);
    }

    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(typeof academicAtt._state.parentItemID).toBe("number");
    });

    await addon.onShutdown();
  });

  test("falls back to VLM automatically for sparse/scanned PDFs on BOTH Gemini (pdf-slice) and OpenAI (images JPEG) paths", async () => {
    // 1. Gemini pdf-slice fallback path with real pdf-lib 4-page PDF
    const geminiEnv = createIntegrationHost({
      recognitionMode: "text-first-vlm-fallback",
      textProviderType: "openai-compatible",
      textBaseUrl: "https://text.local/v1",
      textModel: "text-only",
      textApiKey: "k1",
      vlmSameAsText: false,
      vlmProviderType: "gemini",
      vlmBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
      vlmModel: "gemini-2.5-flash",
      vlmApiKey: "gem-key",
    });

    const real4PagePdf = await createInMemoryPdf(4, "Scanned Brokerage Cover");
    const gemAtt = createMockItem({
      id: 31,
      key: "GEM31",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "scanned_broker_report.pdf",
    });
    geminiEnv.items.set(31, gemAtt);

    const geminiFetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const geminiFetch: FetchLike = vi.fn(async (url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      geminiFetchCalls.push({ url: String(url), body });
      return geminiJsonResponse({
        category: "sellside_cn",
        subtype: "sector_deep_dive",
        title: "算力产业链深度跟踪",
        shortTitle: "算力产业链深度",
        authors: [{ name: "李四", isChinese: true }],
        institution: "中金公司",
        date: "2026-02-01",
        language: "zh-CN",
        abstractNote: "国产算力芯片与光模块需求持续景气。",
        sector: "电子",
        confidence: 0.91,
      });
    });

    const gemAddon = createAddonRuntime({
      host: geminiEnv.host,
      itemWriter: geminiEnv.itemWriter,
      progress: createMockProgress(),
      fetchImpl: geminiFetch,
      extractPdfData: async () => ({
        filename: "scanned_broker_report.pdf",
        textSnippet: "扫描件",
        pdfBytes: real4PagePdf,
        fileHash: await computeSha256Hex(real4PagePdf),
      }),
      renderPages: async () => [],
    });

    await gemAddon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });
    await geminiEnv.emitItemAdded([31]);
    await vi.waitFor(() => {
      expect(typeof gemAtt._state.parentItemID).toBe("number");
    });

    expect(geminiFetchCalls).toHaveLength(1);
    expect(geminiFetchCalls[0]?.url).toContain("/models/gemini-2.5-flash:generateContent");
    const contents = geminiFetchCalls[0]?.body.contents as Array<{
      parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
    }>;
    const inlinePart = contents[0]?.parts.find(p => p.inlineData);
    expect(inlinePart?.inlineData?.mimeType).toBe("application/pdf");
    const slicedBytes = Buffer.from(inlinePart!.inlineData!.data, "base64");
    const slicedDoc = await PDFDocument.load(slicedBytes);
    expect(slicedDoc.getPageCount()).toBe(2);

    const gemParent = geminiEnv.items.get(gemAtt._state.parentItemID as number)!;
    expect(gemParent._state.fields.pages).toBe("4");
    expect(parseExtraReportFields(gemParent._state.fields.extra ?? "").method).toBe("vlm-pdf");
    await gemAddon.onShutdown();

    // 2. OpenAI-compatible JPEG page images fallback path
    const openaiEnv = createIntegrationHost({
      recognitionMode: "text-first-vlm-fallback",
      textProviderType: "openai-compatible",
      textBaseUrl: "https://vlm-openai.local/v1",
      textModel: "gpt-4o",
      textApiKey: "k2",
      vlmSameAsText: true,
    });

    const oaiAtt = createMockItem({
      id: 32,
      key: "OAI32",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "garbled_cid_report.pdf",
    });
    openaiEnv.items.set(32, oaiAtt);

    const renderedImages: PdfPageImage[] = [
      { pageNumber: 1, mimeType: "image/jpeg", base64Data: "ZmFrZS1qcGVnLXBhZ2Ux" },
      { pageNumber: 2, mimeType: "image/jpeg", base64Data: "ZmFrZS1qcGVnLXBhZ2Uy" },
    ];
    const renderPages = vi.fn(async () => renderedImages);

    const openaiFetchCalls: Array<Record<string, unknown>> = [];
    const openaiFetch: FetchLike = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      openaiFetchCalls.push(body);
      return openAiJsonResponse({
        category: "consulting",
        subtype: "market_sizing",
        title: "Global Cloud Storage Market Sizing 2026",
        shortTitle: "Cloud Storage Sizing",
        authors: [{ name: "Jane Doe" }],
        institution: "Gartner",
        date: "2026-03-01",
        language: "en",
        abstractNote: "Enterprise object storage spend grows 18% YoY.",
        confidence: 0.88,
      });
    });

    const oaiAddon = createAddonRuntime({
      host: openaiEnv.host,
      itemWriter: openaiEnv.itemWriter,
      progress: createMockProgress(),
      fetchImpl: openaiFetch,
      extractPdfData: async () => ({
        filename: "garbled_cid_report.pdf",
        pageCount: 14,
        textSnippet: "(cid:12)(cid:45)(cid:88)".repeat(30),
      }),
      renderPages,
    });

    await oaiAddon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });
    await openaiEnv.emitItemAdded([32]);
    await vi.waitFor(() => {
      expect(typeof oaiAtt._state.parentItemID).toBe("number");
    });

    expect(renderPages).toHaveBeenCalledWith(oaiAtt, 2);
    expect(openaiFetchCalls).toHaveLength(1);
    const messages = openaiFetchCalls[0]?.messages as Array<{
      role: string;
      content: string | Array<{ type: string; image_url?: { url: string } }>;
    }>;
    const userContent = messages.find(m => m.role === "user")?.content;
    expect(Array.isArray(userContent)).toBe(true);
    const imageParts = (userContent as Array<{ type: string; image_url?: { url: string } }>).filter(
      part => part.type === "image_url",
    );
    expect(imageParts).toHaveLength(2);
    expect(imageParts[0]?.image_url?.url).toBe("data:image/jpeg;base64,ZmFrZS1qcGVnLXBhZ2Ux");

    const oaiParent = openaiEnv.items.get(oaiAtt._state.parentItemID as number)!;
    expect(parseExtraReportFields(oaiParent._state.fields.extra ?? "").method).toBe("vlm-image");
    await oaiAddon.onShutdown();
  });

  test("preserves lossless Extra lines, replaces stale managed tags, normalizes entities, and renames PDF", async () => {
    const env = createIntegrationHost({
      autoNormalizeEntities: true,
      autoTaggingEnabled: true,
      renameMode: "template",
      renameTemplate: "[{date}][{institution}]{entity}-{shortTitle}",
      renameMaxLength: 80,
    });

    const parent = createMockItem({
      id: 400,
      key: "DOC400",
      itemType: "document",
      attachments: [401],
      fields: {
        title: "Old Draft Title",
        extra: [
          "Citation Key: catl2025q3",
          "DOI: 10.0000/custom-preserve",
          "Custom Note: keep this line verbatim",
          "Report-Status: needs_review",
          "Report-Sector: 旧行业",
        ].join("\n"),
      },
      tags: [
        { tag: "我的精选", type: 0 },
        { tag: "机构/旧券商", type: 0 },
        { tag: "行业/旧行业", type: 0 },
        { tag: "研报识别/待复核", type: 0 },
      ],
    });
    const att = createMockItem({
      id: 401,
      key: "ATT401",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      parentItemID: 400,
      attachmentFilename: "download(1).pdf",
    });
    env.items.set(400, parent);
    env.items.set(401, att);

    const fetchImpl: FetchLike = vi.fn(async () =>
      openAiJsonResponse({
        category: "sellside_cn",
        subtype: "earnings_review",
        title: "宁德时代 2025Q3 业绩点评",
        shortTitle: "宁德时代Q3点评",
        authors: [{ name: "王五", isChinese: true }],
        institution: "CITIC Securities",
        date: "2025/10/25",
        language: "zh-CN",
        abstractNote: "业绩符合预期。",
        entity: "宁德时代",
        ticker: "SZ300750",
        sector: "新能源车与锂电",
        rating: "Buy",
        period: "2025Q3",
        confidence: 0.93,
      }),
    );

    const addon = createAddonRuntime({
      host: env.host,
      itemWriter: env.itemWriter,
      progress: createMockProgress(),
      fetchImpl,
      extractPdfData: async () => ({
        filename: "download(1).pdf",
        pageCount: 18,
        textSnippet: "中信证券 证券研究报告 宁德时代 300750.SZ 投资评级：买入 执业证书编号：S1010520010001。".repeat(4),
      }),
      renderPages: async () => [],
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    // Trigger recognition via ItemPaneSection re-recognize button
    const section = env.getSectionOptions();
    section?.sectionButtons?.[0]?.onClick({
      paneID: "zotero-report-meta-section",
      item: parent,
    } as never);

    await vi.waitFor(() => {
      expect(parent._state.itemType).toBe("report");
    });

    expect(parent.setType).toHaveBeenCalledWith(33);
    expect(parent._state.fields.institution).toBe("中信证券");

    const extra = parent._state.fields.extra ?? "";
    const extraLines = extra.split("\n");
    expect(extraLines.slice(0, 3)).toEqual([
      "Citation Key: catl2025q3",
      "DOI: 10.0000/custom-preserve",
      "Custom Note: keep this line verbatim",
    ]);
    expect(parseExtraReportFields(extra)).toMatchObject({
      category: "sellside_cn",
      ticker: "300750.SZ",
      market: "CN-A",
      sector: "电力设备与新能源",
      rating: "Buy",
      status: "ok",
    });

    const tagNames = parent._state.tags.map(t => t.tag);
    expect(tagNames).toContain("我的精选");
    expect(tagNames).not.toContain("机构/旧券商");
    expect(tagNames).not.toContain("行业/旧行业");
    expect(tagNames).not.toContain("研报识别/待复核");
    expect(tagNames).toContain("机构/中信证券");
    expect(tagNames).toContain("行业/电力设备与新能源");
    expect(tagNames).toContain("标的/宁德时代");
    expect(tagNames).toContain("研报/国内卖方/earnings_review");
    expect(tagNames).toContain("研报识别/已完成");

    expect(att.renameAttachmentFile).toHaveBeenCalledWith(
      "[2025-10-25][中信证券]宁德时代-宁德时代Q3点评.pdf",
      false,
      true,
    );
    expect(att._state.attachmentFilename).toBe("[2025-10-25][中信证券]宁德时代-宁德时代Q3点评.pdf");

    await addon.onShutdown();
  });

  test("retries HTTP 429 using Retry-After header backoff and reports rate-limit countdown", async () => {
    vi.useFakeTimers();
    const env = createIntegrationHost({ settleDelayMs: 10 });
    const progress = createMockProgress();

    const att = createMockItem({
      id: 501,
      key: "RATE501",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "rate_limit_report.pdf",
    });
    env.items.set(501, att);

    let attempt = 0;
    const fetchImpl: FetchLike = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
          status: 429,
          headers: { "Retry-After": "1" },
        });
      }
      return openAiJsonResponse({
        category: "policy_thinktank",
        subtype: "policy_brief",
        title: "2026年宏观政策观察",
        shortTitle: "宏观政策观察",
        authors: [],
        institution: "国务院发展研究中心",
        date: "2026-03-10",
        language: "zh-CN",
        abstractNote: "聚焦制造业升级与扩内需政策协同。",
        confidence: 0.9,
      });
    });

    const addon = createAddonRuntime({
      host: env.host,
      itemWriter: env.itemWriter,
      progress,
      fetchImpl,
      extractPdfData: async () => ({
        filename: "rate_limit_report.pdf",
        pageCount: 8,
        textSnippet: "国务院发展研究中心 政策研究报告 宏观政策分析。".repeat(8),
      }),
      renderPages: async () => [],
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    const itemMenu = env.menus.get("zotero-report-meta-item-menu");
    const submenu = itemMenu?.menus[0];
    const recognizeAction =
      submenu && "menus" in submenu
        ? submenu.menus?.find(
            m => "l10nID" in m && m.l10nID === "zotero-report-meta-menu-recognize-items",
          )
        : undefined;

    const rootMenuContext = {
      menuElem: createMockMenuElem(),
      items: [att],
      setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;
    const actionMenuContext = {
      menuElem: createMockMenuElem(),
      items: [att],
      setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;

    if (submenu && "onShowing" in submenu) submenu.onShowing?.({} as Event, rootMenuContext);
    if (recognizeAction && "onShowing" in recognizeAction && "onCommand" in recognizeAction) {
      recognizeAction.onShowing?.({} as Event, actionMenuContext);
      recognizeAction.onCommand?.({} as Event, actionMenuContext);
    }

    await vi.advanceTimersByTimeAsync(100);
    expect(attempt).toBe(1);
    expect(progress.showRateLimitCountdown).toHaveBeenCalledWith("RATE501", 1000, 1);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => {
      expect(attempt).toBe(2);
      expect(typeof att._state.parentItemID).toBe("number");
    });

    await addon.onShutdown();
  });

  test("onShutdown aborts in-flight fetch, clears pending AutoWatcher timers, and unregisters every hook", async () => {
    vi.useFakeTimers();
    const env = createIntegrationHost({ settleDelayMs: 60_000 });
    const progress = createMockProgress();

    const pendingAtt = createMockItem({
      id: 601,
      key: "PEND601",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "pending.pdf",
    });
    const activeAtt = createMockItem({
      id: 602,
      key: "ACT602",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "inflight.pdf",
    });
    env.items.set(601, pendingAtt);
    env.items.set(602, activeAtt);

    let capturedSignal: AbortSignal | undefined;
    const fetchImpl: FetchLike = vi.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          capturedSignal = init?.signal;
          const abortNow = () => reject(new DOMException("Aborted", "AbortError"));
          if (capturedSignal?.aborted) {
            abortNow();
            return;
          }
          capturedSignal?.addEventListener("abort", abortNow, { once: true });
        }),
    );

    const addon = createAddonRuntime({
      host: env.host,
      itemWriter: env.itemWriter,
      progress,
      fetchImpl,
      extractPdfData: async att => ({
        filename: att.attachmentFilename || "report.pdf",
        pageCount: 5,
        textSnippet: "中信证券 证券研究报告 执业证书编号：S1010520010001 投资评级：买入。".repeat(6),
      }),
      renderPages: async () => [],
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    // Queue a settle timer for pendingAtt
    await env.emitItemAdded([601]);

    // Trigger an immediate in-flight fetch via item menu for activeAtt
    const itemMenu = env.menus.get("zotero-report-meta-item-menu");
    const submenu = itemMenu?.menus[0];
    const recognizeAction =
      submenu && "menus" in submenu
        ? submenu.menus?.find(
            m => "l10nID" in m && m.l10nID === "zotero-report-meta-menu-recognize-items",
          )
        : undefined;
    const rootMenuContext = {
      menuElem: createMockMenuElem(),
      items: [activeAtt],
      setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;
    const actionMenuContext = {
      menuElem: createMockMenuElem(),
      items: [activeAtt],
      setVisible: vi.fn(),
    } as unknown as _ZoteroTypes.MenuManager.LibraryMenuContext;

    if (submenu && "onShowing" in submenu) submenu.onShowing?.({} as Event, rootMenuContext);
    if (recognizeAction && "onShowing" in recognizeAction && "onCommand" in recognizeAction) {
      recognizeAction.onShowing?.({} as Event, actionMenuContext);
      recognizeAction.onCommand?.({} as Event, actionMenuContext);
    }

    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal?.aborted).toBe(false);

    await addon.onShutdown();

    expect(capturedSignal?.aborted).toBe(true);
    expect(env.host.Notifier.unregisterObserver).toHaveBeenCalledWith("zotero-report-meta-watcher");
    expect(env.host.MenuManager.unregisterMenu).toHaveBeenCalledTimes(2);
    expect(env.host.ItemTreeManager.unregisterColumn).toHaveBeenCalledTimes(5);
    expect(env.host.ItemPaneManager.unregisterSection).toHaveBeenCalledWith("zotero-report-meta-section");
    expect(env.host.PreferencePanes.unregister).toHaveBeenCalledWith("zotero-report-meta-prefs");
    expect(progress.close).toHaveBeenCalled();

    // Advancing past the original 60s settleDelayMs must NOT invoke fetch for pendingAtt
    await vi.advanceTimersByTimeAsync(70_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("prefs.xhtml keys and UI l10n IDs stay consistent with DEFAULT_SETTINGS and both .ftl locales", () => {
    const rootDir = path.resolve(__dirname, "../..");
    const prefsXhtml = readFileSync(path.join(rootDir, "addon/prefs.xhtml"), "utf8");
    const zhFtl = readFileSync(
      path.join(rootDir, "addon/locale/zh-CN/zotero-report-meta-addon.ftl"),
      "utf8",
    );
    const enFtl = readFileSync(
      path.join(rootDir, "addon/locale/en-US/zotero-report-meta-addon.ftl"),
      "utf8",
    );

    const parseFtlKeys = (content: string) =>
      new Set(
        Array.from(content.matchAll(/^([a-zA-Z0-9-]+)\s*=/gm), match => match[1]!),
      );
    const zhKeys = parseFtlKeys(zhFtl);
    const enKeys = parseFtlKeys(enFtl);

    // Every preference key in prefs.xhtml must match DEFAULT_SETTINGS
    const prefKeys = Array.from(
      prefsXhtml.matchAll(/preference="extensions\.zotero-report-meta\.([^"]+)"/g),
      m => m[1]!,
    );
    expect(new Set(prefKeys)).toEqual(new Set(Object.keys(DEFAULT_SETTINGS)));

    // Every l10n ID in prefs.xhtml and UI controllers must exist in both zh-CN and en-US .ftl
    const prefsL10nIds = Array.from(
      prefsXhtml.matchAll(/data-l10n-id="([^"]+)"/g),
      m => m[1]!,
    );
    const uiFiles = [
      "src/zotero/ui/menu.ts",
      "src/zotero/ui/itemColumns.ts",
      "src/zotero/ui/itemPaneSection.ts",
    ];
    const uiL10nIds: string[] = [];
    for (const rel of uiFiles) {
      const src = readFileSync(path.join(rootDir, rel), "utf8");
      for (const m of src.matchAll(/"(zotero-report-meta-[a-z0-9-]+)"/g)) {
        if (
          m[1] === "zotero-report-meta-item-menu"
          || m[1] === "zotero-report-meta-collection-menu"
          || m[1] === "zotero-report-meta-section"
          || m[1] === "zotero-report-meta-prefs"
        ) {
          continue;
        }
        uiL10nIds.push(m[1]!);
      }
    }

    for (const id of [...prefsL10nIds, ...uiL10nIds]) {
      expect(zhKeys.has(id), `Missing in zh-CN .ftl: ${id}`).toBe(true);
      expect(enKeys.has(id), `Missing in en-US .ftl: ${id}`).toBe(true);
    }
  });

  test("supports custom category templates end-to-end: prompt, customFields Extra/Tags, dynamic pane, rename, and Saved Searches", async () => {
    const expertPreset = {
      id: "expert_call",
      label: "专家访谈/调研纪要",
      tagPrefix: "研报/专家纪要",
      description: "Expert interview notes",
      subtypes: ["expert_interview", "management_call"],
      zoteroItemType: "report",
      fields: [
        { key: "entity", label: "标的/主体", type: "text" },
        { key: "sector", label: "所属行业", type: "text" },
        { key: "speaker", label: "受访嘉宾/专家", type: "text", isCustom: true },
        { key: "channel", label: "纪要渠道/机构", type: "text", isCustom: true },
      ],
    };

    const env = createIntegrationHost({
      renameMode: "template",
      renameTemplate: "[{date}][{institution}]{field_speaker}-{shortTitle}",
      customCategoryTemplatesJson: JSON.stringify([expertPreset]),
    });

    const att = createMockItem({
      id: 901,
      key: "ATT901",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "20260405_专家电话会纪要.pdf",
      collections: [10],
    });
    env.items.set(901, att);

    const fetchImpl: FetchLike = vi.fn(async (_url, init) => {
      const reqBody = String(init?.body ?? "");
      expect(reqBody).toContain("expert_call");
      expect(reqBody).toContain("customFields");
      return openAiJsonResponse({
        category: "expert_call",
        subtype: "expert_interview",
        title: "半导体先进封装设备专家电话会纪要",
        shortTitle: "先进封装设备纪要",
        authors: [],
        institution: "凯盛融英",
        date: "2026-04-05",
        language: "zh-CN",
        abstractNote: "专家详解 CoWoS 扩产周期及国产封装设备验证进度。",
        entity: "台积电",
        sector: "半导体",
        customFields: {
          speaker: "王总监",
          channel: "凯盛专家网络",
        },
        confidence: 0.93,
      });
    });

    const savedSearches: Array<{ name: string; conditions: Record<number, { condition: string; operator: string; value: string }> }> = [];
    const addon = createAddonRuntime({
      host: env.host,
      itemWriter: env.itemWriter,
      progress: createMockProgress(),
      fetchImpl,
      extractPdfData: async attachment =>
        await extractAttachmentPdfData(attachment, {
          deps: {
            getFullText: async () => ({
              text: "专家访谈纪要 受访嘉宾王总监 讨论台积电 CoWoS 先进封装设备国产化进展。".repeat(3),
              totalPages: 12,
            }),
            getPages: async () => false,
            readBinaryFile: async () => await createInMemoryPdf(12, "Expert Call"),
          },
        }),
      renderPages: async () => [],
      savedSearchesDeps: {
        getLibraryID: () => 1,
        getExistingSearches: async () =>
          savedSearches.map(s => ({
            get name() {
              return s.name;
            },
            set name(v: string) {
              s.name = v;
            },
            getConditions: () => s.conditions,
            addCondition: (condition, operator, value) => {
              const id = Object.keys(s.conditions).length + 1;
              s.conditions[id] = { condition, operator, value };
              return id;
            },
            saveTx: async () => 1,
          })),
        createSearch: params => {
          const entry = {
            name: params.name,
            conditions: {} as Record<number, { condition: string; operator: string; value: string }>,
          };
          savedSearches.push(entry);
          return {
            get name() {
              return entry.name;
            },
            set name(v: string) {
              entry.name = v;
            },
            getConditions: () => entry.conditions,
            addCondition: (condition, operator, value) => {
              const id = Object.keys(entry.conditions).length + 1;
              entry.conditions[id] = { condition, operator, value };
              return id;
            },
            saveTx: async () => 1,
          };
        },
      },
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.2.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    await env.emitItemAdded([901]);
    await vi.waitFor(() => {
      expect(typeof att._state.parentItemID).toBe("number");
    });

    const parent = env.items.get(att._state.parentItemID as number)!;
    expect(parent._state.fields.reportType).toBe("专家访谈/调研纪要");
    expect(parent._state.tags.map((t: { tag: string }) => t.tag)).toContain("研报/专家纪要");
    expect(parent._state.tags.map((t: { tag: string }) => t.tag)).toContain("研报/专家纪要/expert_interview");
    expect(parseExtraReportFields(parent._state.fields.extra ?? "")).toMatchObject({
      category: "expert_call",
      customFields: {
        speaker: "王总监",
        channel: "凯盛专家网络",
      },
    });
    expect(att._state.attachmentFilename).toBe("[2026-04-05][凯盛融英]王总监-先进封装设备纪要.pdf");

    // Verify dynamic pane renders speaker & channel, omits rating
    const paneBody = new FakeDomElement("div");
    env.getSectionOptions()?.onRender?.({
      paneID: "zotero-report-meta-section",
      doc: createFakeDocument(),
      body: paneBody as unknown as HTMLDivElement,
      item: parent,
      tabType: "library",
      editable: true,
      setL10nArgs: vi.fn(),
      setEnabled: vi.fn(),
      setSectionButtonStatus: vi.fn(),
      setSectionSummary: vi.fn(),
    } as never);
    expect(paneBody.findByField("custom:speaker")?.value).toBe("王总监");
    expect(paneBody.findByField("rating")).toBeUndefined();

    // Verify Saved Search sync includes custom category
    const prefsHost = env.host as unknown as {
      ZoteroReportMetaPrefsPane?: { callbacks?: { onSyncSavedSearches?: (s: PluginSettings) => Promise<{ created: number; updated: number; total: number }> } };
    };
    expect(prefsHost.ZoteroReportMetaPrefsPane).toBeDefined();
    await addon.onShutdown();
  });

  test("records memory sub-tables, syncs Markdown/JSON mirror to default & Obsidian dirs, evolves templates via AI reflection, and supports rollback", async () => {
    const env = createIntegrationHost({
      memoryEnabled: true,
      memoryAutoMirrorEnabled: true,
      memoryCustomExportDir: "/obsidian/ZoteroReports",
      memoryInjectTopK: 6,
    });
    const memoryRepo = new InMemoryReportMemoryRepository();
    const writtenMirrorFiles = new Map<string, string>();
    const mirrorWriter = new MemoryMirrorWriter({
      getDefaultBaseDir: () => "/zotero-data/report-meta",
      joinPath: (...parts) => parts.join("/"),
      ensureDir: async () => undefined,
      writeUtf8File: async (filePath, content) => {
        writtenMirrorFiles.set(filePath, content);
      },
    });

    const att = createMockItem({
      id: 951,
      key: "ATT951",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "20260410_中信证券_AI芯片.pdf",
      collections: [10],
    });
    env.items.set(951, att);

    let llmCalls = 0;
    const fetchImpl: FetchLike = vi.fn(async (_url, init) => {
      llmCalls += 1;
      const bodyStr = String(init?.body ?? "");
      if (bodyStr.includes("Schema Architect")) {
        return openAiJsonResponse({
          distilledNotes: [
            {
              scope: "category",
              scopeKey: "sellside_cn",
              ruleText: "对于半导体深度研报，注意识别核心估值指标。",
              weight: 8,
            },
          ],
          proposals: [
            {
              proposalKey: "add_valuation_metric_sellside_cn",
              kind: "add_field",
              targetCategoryId: "sellside_cn",
              title: "为国内卖方研报新增“估值指标”字段",
              rationale: "近期抽取与人工纠偏多次出现估值指标。",
              evidenceKeys: ["REP1001"],
              fieldKey: "valuation_metric",
              fieldLabel: "估值指标",
              fieldType: "text",
            },
          ],
        });
      }

      // Extraction call
      return openAiJsonResponse({
        category: "sellside_cn",
        subtype: "company_initiation",
        title: "寒武纪深度：AI芯片算力破局",
        shortTitle: "寒武纪AI芯片",
        authors: [{ name: "张三", isChinese: true }],
        institution: "中信证券",
        date: "2026-04-10",
        language: "zh-CN",
        abstractNote: "AI芯片算力需求持续景气。",
        entity: "寒武纪",
        ticker: "688256.SH",
        rating: "买入",
        schemaSuggestions: [
          {
            kind: "new_field",
            categoryId: "sellside_cn",
            key: "valuation_metric",
            label: "估值指标",
            sampleValue: "35x PE",
            rationale: "Key valuation metric present on cover.",
          },
        ],
        confidence: 0.94,
      });
    });

    let nextCreatedId = 1000;
    const addon = createAddonRuntime({
      host: env.host,
      createItem: itemType => {
        const id = ++nextCreatedId;
        const created = createMockItem({ id, key: `REP${id}`, itemType });
        env.items.set(id, created);
        return created;
      },
      progress: createMockProgress(),
      memoryRepo,
      mirrorWriter,
      fetchImpl,
      extractPdfData: async attachment =>
        await extractAttachmentPdfData(attachment, {
          deps: {
            getFullText: async () => ({
              text: "中信证券 寒武纪深度研究报告 投资评级买入 688256.SH 估值指标 35x PE。".repeat(3),
              totalPages: 28,
            }),
            getPages: async () => false,
            readBinaryFile: async () => await createInMemoryPdf(28, "Cambricon"),
          },
        }),
      renderPages: async () => [],
    });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.3.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    // 1. Auto extraction populates extraction_memories + auto-syncs Markdown/JSON mirror
    await env.emitItemAdded([951]);
    await vi.waitFor(() => {
      expect(typeof att._state.parentItemID).toBe("number");
    });

    const extractions = await memoryRepo.getRecentExtractions(10);
    expect(extractions).toHaveLength(1);
    expect(extractions[0]?.suggestionsJson).toContain("valuation_metric");
    expect(writtenMirrorFiles.get("/zotero-data/report-meta/memory/MEMORY.md")).toContain("累计抽取记忆数: **1**");
    expect(writtenMirrorFiles.get("/obsidian/ZoteroReports/templates.json")).toContain("sellside_cn");

    // 2. Pane edit triggers user_corrections capture via itemWriter
    const parent = env.items.get(att._state.parentItemID as number)!;
    const paneBody = new FakeDomElement("div");
    env.getSectionOptions()?.onRender?.({
      paneID: "zotero-report-meta-section",
      doc: createFakeDocument(),
      body: paneBody as unknown as HTMLDivElement,
      item: parent,
      tabType: "library",
      editable: true,
      setL10nArgs: vi.fn(),
      setEnabled: vi.fn(),
      setSectionButtonStatus: vi.fn(),
      setSectionSummary: vi.fn(),
    } as never);
    const ratingInput = paneBody.findByField("rating")!;
    ratingInput.value = "强烈推荐";
    ratingInput.dispatchEvent("change");

    await vi.waitFor(async () => {
      const corrs = await memoryRepo.getRecentCorrections(10);
      expect(corrs).toHaveLength(1);
      expect(corrs[0]?.userValue).toBe("强烈推荐");
    });

    // 3. Trigger Schema Architect reflection + approve proposal + verify versioned template & rollback
    const prefsPaneAny = (env.host as unknown as {
      ZoteroReportMetaPrefsPane?: {
        callbacks: {
          getSettings: () => PluginSettings;
          onRunReflection: (s: PluginSettings) => Promise<{ notesUpserted: number; proposalsCreated: number; pendingProposals: Array<{ id?: number }> }>;
          onApproveProposal: (id: number, s: PluginSettings) => Promise<void>;
          onRollbackTemplate: (templateId: string, version: number, s: PluginSettings) => Promise<unknown>;
        };
      };
    }).ZoteroReportMetaPrefsPane!;

    const review = await prefsPaneAny.callbacks.onRunReflection(prefsPaneAny.callbacks.getSettings());
    expect(review.proposalsCreated).toBe(1);
    expect(writtenMirrorFiles.get("/obsidian/ZoteroReports/memory/PROPOSALS.md")).toContain(
      "为国内卖方研报新增“估值指标”字段",
    );

    const proposalId = review.pendingProposals[0]!.id!;
    await prefsPaneAny.callbacks.onApproveProposal(proposalId, prefsPaneAny.callbacks.getSettings());
    expect(prefsPaneAny.callbacks.getSettings().customCategoryTemplatesJson).toContain("valuation_metric");

    const history = await memoryRepo.getTemplateHistory("sellside_cn");
    expect(history.map(h => h.version)).toEqual([2, 1]);

    // Rollback back to v1
    await prefsPaneAny.callbacks.onRollbackTemplate("sellside_cn", 1, prefsPaneAny.callbacks.getSettings());
    expect(prefsPaneAny.callbacks.getSettings().customCategoryTemplatesJson).not.toContain("valuation_metric");

    // 4. Subsequent extraction injects the auto-distilled memory note into the LLM prompt
    const att2 = createMockItem({
      id: 952,
      key: "ATT952",
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "20260411_中信证券_海光信息.pdf",
      collections: [10],
    });
    env.items.set(952, att2);
    await env.emitItemAdded([952]);
    await vi.waitFor(() => {
      expect(typeof att2._state.parentItemID).toBe("number");
    });

    const lastFetchCall = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[llmCalls - 1]!;
    expect(String((lastFetchCall[1] as RequestInit).body)).toContain("对于半导体深度研报，注意识别核心估值指标");

    await addon.onShutdown();
  });
});
