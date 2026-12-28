import { describe, expect, test, vi } from "vitest";
import type { PluginSettings, RecognitionResult, ReportMetadata } from "../../src/core/types";
import { ReportItemWriter } from "../../src/zotero/itemWriter";
import { DEFAULT_SETTINGS } from "../../src/zotero/storage/prefs";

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
  collections: number[];
  fields: Record<string, string>;
  creators: unknown[];
  tags: Array<{ tag: string; type: number }>;
  deleted?: boolean;
}

function createMockItem(init: Partial<MockItemState> & { id: number; key?: string }): Zotero.Item & {
  _state: MockItemState;
  saveTx: ReturnType<typeof vi.fn>;
  renameAttachmentFile: ReturnType<typeof vi.fn>;
  setType: ReturnType<typeof vi.fn>;
} {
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
    collections: init.collections ?? [],
    fields: { ...(init.fields ?? {}) },
    creators: [...(init.creators ?? [])],
    tags: [...(init.tags ?? [])],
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
    set libraryID(v: number) {
      state.libraryID = v;
    },
    get itemType() {
      return state.itemType;
    },
    get parentItemID() {
      return state.parentItemID;
    },
    set parentItemID(v: number | false | undefined) {
      state.parentItemID = v;
    },
    get parentID() {
      return state.parentID;
    },
    set parentID(v: number | false | undefined) {
      state.parentID = v;
      state.parentItemID = v;
    },
    get attachmentFilename() {
      return state.attachmentFilename ?? "";
    },
    get deleted() {
      return Boolean(state.deleted);
    },
    isAttachment: () => state.isAttachment,
    isPDFAttachment: () => state.isPDF,
    isNote: () => false,
    isAnnotation: () => false,
    getCollections: () => [...state.collections],
    setCollections: (cols: Array<number | string>) => {
      state.collections = cols.map(Number);
    },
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

  return item as unknown as Zotero.Item & {
    _state: MockItemState;
    saveTx: ReturnType<typeof vi.fn>;
    renameAttachmentFile: ReturnType<typeof vi.fn>;
    setType: ReturnType<typeof vi.fn>;
  };
}

function makeMetadata(overrides: Partial<ReportMetadata> = {}): ReportMetadata {
  return {
    schemaVersion: 1,
    category: "sellside_cn",
    subtype: "earnings_review",
    title: "宁德时代 2025Q3 业绩点评",
    shortTitle: "宁德时代Q3点评",
    authors: [
      { name: "张三", isChinese: true, certNo: "S1010520010001" },
      { name: "Alice Smith", isChinese: false, firstName: "Alice", lastName: "Smith" },
    ],
    institution: "中信证券",
    date: "2025-10-25",
    seriesTitle: "深度跟踪",
    reportNumber: "CITIC-2025-101",
    place: "北京",
    pages: 24,
    language: "zh-CN",
    abstractNote: "公司三季度盈利超预期。",
    entity: "宁德时代",
    ticker: "300750.SZ",
    market: "CN-A",
    sector: "电力设备与新能源",
    rating: "买入",
    targetPrice: "280.00 CNY",
    period: "2025Q3",
    analystsCerts: ["S1010520010001"],
    confidence: 0.94,
    method: "text-llm",
    status: "ok",
    fileHash: "abc123",
    ...overrides,
  };
}

describe("ReportItemWriter", () => {
  test("creates parent report item for standalone PDF, maps CJK/Western creators, tags, and renames", async () => {
    const attachment = createMockItem({
      id: 101,
      key: "ATT101",
      libraryID: 2,
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      attachmentFilename: "raw.pdf",
      collections: [11, 12],
    });

    const createdParent = createMockItem({
      id: 202,
      key: "REP202",
      itemType: "report",
    });

    const writer = new ReportItemWriter({
      createItem: () => createdParent,
      getItemById: async () => false,
      getReportItemTypeId: () => 33,
    });

    const settings: PluginSettings = {
      ...DEFAULT_SETTINGS,
      autoRenameEnabled: true,
      autoTaggingEnabled: true,
    };
    const result: RecognitionResult = {
      outcome: "recognized",
      metadata: makeMetadata(),
    };

    const output = await writer.applyRecognitionResult(attachment, result, settings);

    expect(output.parentItem).toBe(createdParent);
    expect(createdParent._state.libraryID).toBe(2);
    expect(createdParent._state.collections).toEqual([11, 12]);
    expect(createdParent._state.fields.title).toBe("宁德时代 2025Q3 业绩点评");
    expect(createdParent._state.fields.institution).toBe("中信证券");
    expect(createdParent._state.fields.pages).toBe("24");
    expect(createdParent._state.fields.abstractNote).toBe("公司三季度盈利超预期。");
    expect(createdParent._state.creators).toEqual([
      { creatorType: "author", lastName: "张三", fieldMode: 1 },
      { creatorType: "author", firstName: "Alice", lastName: "Smith", fieldMode: 0 },
    ]);
    expect(createdParent._state.fields.extra).toContain("Report-Category: sellside_cn");
    expect(createdParent._state.fields.extra).toContain("Report-Ticker: 300750.SZ");
    expect(createdParent._state.tags.some(t => t.tag === "研报/国内卖方")).toBe(true);
    expect(createdParent._state.tags.some(t => t.tag === "研报识别/已完成")).toBe(true);
    expect(attachment._state.parentID).toBe(202);
    expect(attachment.renameAttachmentFile).toHaveBeenCalledTimes(1);
    expect(output.renamedTo).toContain("中信证券");
    expect(writer.inFlightWrites.size).toBe(0);
  });

  test("converts document parent to report, preserves user Extra & manual tags, and respects lock", async () => {
    const parent = createMockItem({
      id: 300,
      itemType: "document",
      fields: {
        extra: "Citation Key: mykey\nUser-Note: keep me\nReport-Status: ok",
      },
      tags: [
        { tag: "重点关注", type: 0 },
        { tag: "机构/旧券商", type: 0 },
        { tag: "研报识别/待复核", type: 0 },
      ],
    });
    const attachment = createMockItem({
      id: 301,
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      parentItemID: 300,
    });

    const writer = new ReportItemWriter({
      getItemById: async id => (id === 300 ? parent : false),
      getReportItemTypeId: () => 33,
    });

    await writer.applyRecognitionResult(
      attachment,
      { outcome: "recognized", metadata: makeMetadata() },
      DEFAULT_SETTINGS,
    );

    expect(parent.setType).toHaveBeenCalledWith(33);
    expect(parent._state.itemType).toBe("report");
    expect(parent._state.fields.extra).toContain("Citation Key: mykey");
    expect(parent._state.fields.extra).toContain("User-Note: keep me");
    expect(parent._state.tags.map(t => t.tag)).toContain("重点关注");
    expect(parent._state.tags.map(t => t.tag)).not.toContain("机构/旧券商");

    // Now lock the item and verify existing Report-* fields are preserved and updates are skipped unless forceOverwrite is true
    const locked = await writer.toggleLock(parent);
    expect(locked).toBe(true);
    expect(parent._state.fields.extra).toContain("Report-Status: locked");
    expect(parent._state.fields.extra).toContain("Report-Category: sellside_cn");
    expect(parent._state.fields.extra).toContain("Report-Entity: 宁德时代");
    expect(parent._state.fields.extra).toContain("Report-Ticker: 300750.SZ");
    expect(parent._state.tags.map(t => t.tag)).toContain("研报识别/已锁定");

    await writer.applyRecognitionResult(
      attachment,
      { outcome: "recognized", metadata: makeMetadata({ title: "New Title" }) },
      DEFAULT_SETTINGS,
    );
    expect(parent._state.fields.title).toBe("宁德时代 2025Q3 业绩点评");

    await writer.applyRecognitionResult(
      attachment,
      { outcome: "recognized", metadata: makeMetadata({ title: "Forced Title" }) },
      DEFAULT_SETTINGS,
      { forceOverwrite: true },
    );
    expect(parent._state.fields.title).toBe("Forced Title");
  });

  test("marks failed recognition status and updates Extra fields from pane without losing existing Report-* fields", async () => {
    const parent = createMockItem({
      id: 400,
      itemType: "report",
      fields: {
        extra: "Citation Key: abc\nReport-Category: sellside_cn\nReport-Entity: 宁德时代\nReport-Ticker: 300750.SZ",
      },
    });
    const attachment = createMockItem({
      id: 401,
      itemType: "attachment",
      isAttachment: true,
      isPDF: true,
      parentItemID: 400,
    });

    const writer = new ReportItemWriter({
      getItemById: async id => (id === 400 ? parent : false),
    });

    await writer.applyRecognitionResult(
      attachment,
      { outcome: "failed", error: "network error" },
      DEFAULT_SETTINGS,
    );
    expect(parent._state.fields.extra).toContain("Report-Status: failed");
    expect(parent._state.fields.extra).toContain("Report-Category: sellside_cn");
    expect(parent._state.fields.extra).toContain("Report-Entity: 宁德时代");
    expect(parent._state.tags.map(t => t.tag)).toContain("研报识别/失败");

    await writer.updateExtraFieldsFromPane(parent, { rating: "增持", period: "2026Q1" });
    expect(parent._state.fields.extra).toContain("Citation Key: abc");
    expect(parent._state.fields.extra).toContain("Report-Category: sellside_cn");
    expect(parent._state.fields.extra).toContain("Report-Entity: 宁德时代");
    expect(parent._state.fields.extra).toContain("Report-Ticker: 300750.SZ");
    expect(parent._state.fields.extra).toContain("Report-Rating: 增持");
    expect(parent._state.fields.extra).toContain("Report-Period: 2026Q1");
  });

  test("deep-merges customFields and updates category tag when switching category in pane", async () => {
    const parent = createMockItem({
      id: 500,
      itemType: "report",
      fields: {
        extra: [
          "Citation Key: exp1",
          "Report-Category: sellside_cn",
          "Report-Subtype: company_update",
          "Report-Field-channel: 电话会",
          "Report-Status: ok",
        ].join("\n"),
      },
      tags: [
        { tag: "研报/国内卖方", type: 0 },
        { tag: "研报/国内卖方/company_update", type: 0 },
        { tag: "核心跟踪", type: 0 },
      ],
    });

    const corrections: Array<Record<string, unknown>> = [];
    const writer = new ReportItemWriter({
      getItemById: async id => (id === 500 ? parent : false),
      onUserCorrection: correction => {
        corrections.push(correction as unknown as Record<string, unknown>);
      },
    });

    await writer.updateExtraFieldsFromPane(parent, {
      customFields: { speaker: "赵总监" },
    });
    expect(parent._state.fields.extra).toContain("Report-Field-channel: 电话会");
    expect(parent._state.fields.extra).toContain("Report-Field-speaker: 赵总监");
    expect(corrections).toHaveLength(1);
    expect(corrections[0]).toMatchObject({
      fieldKey: "custom:speaker",
      aiValue: "",
      userValue: "赵总监",
    });

    await writer.updateExtraFieldsFromPane(
      parent,
      { category: "expert_call" },
      {
        autoTaggingEnabled: true,
        customCategoryTemplatesJson: JSON.stringify([
          {
            id: "expert_call",
            label: "专家访谈纪要",
            tagPrefix: "研报/专家纪要",
            description: "Expert call notes",
            subtypes: ["expert_interview"],
            fields: [],
          },
        ]),
      },
    );

    expect(parent._state.fields.reportType).toBe("专家访谈纪要");
    expect(parent._state.tags.map(t => t.tag)).toContain("研报/专家纪要");
    expect(parent._state.tags.map(t => t.tag)).toContain("核心跟踪");
    expect(parent._state.tags.map(t => t.tag)).not.toContain("研报/国内卖方");
  });
});
