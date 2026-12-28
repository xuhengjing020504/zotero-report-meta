import { describe, expect, test, vi } from "vitest";
import { PRESET_CUSTOM_TEMPLATES } from "../../src/core/schema/categoryTemplates";
import { extractAttachmentPdfData } from "../../src/zotero/pdfExtractor";
import { recognitionCacheKey } from "../../src/zotero/recognitionCache";
import { DEFAULT_SETTINGS } from "../../src/zotero/storage/prefs";

describe("extraction cache", () => {
  const item = { id: 1, key: "PDF1", libraryID: 1, getFilePathAsync: async () => "/a.pdf" } as Zotero.Item;

  test("keys isolate libraries, attachments, templates and prompt notes but ignore local preferences", async () => {
    const key = await recognitionCacheKey(item, DEFAULT_SETTINGS);
    const changed = await recognitionCacheKey(item, {
      ...DEFAULT_SETTINGS, titleRulesJson: "[]", renameMode: "template",
      customSectorAliasesJson: '{"a":"b"}', textApiKey: "not-saved",
    });
    expect(changed).toBe(key);
    expect(await recognitionCacheKey({ libraryID: 2, key: item.key }, DEFAULT_SETTINGS)).not.toBe(key);
    expect(await recognitionCacheKey({ libraryID: 1, key: "PDF2" }, DEFAULT_SETTINGS)).not.toBe(key);
    expect(await recognitionCacheKey(item, {
      ...DEFAULT_SETTINGS, customCategoryTemplatesJson: JSON.stringify(PRESET_CUSTOM_TEMPLATES),
    })).not.toBe(key);
    expect(await recognitionCacheKey(item, DEFAULT_SETTINGS, [{
      scope: "global", scopeKey: "", ruleText: "Keep dates", source: "user", weight: 2, updatedAt: "",
    }])).not.toBe(key);
  });

  test("a matching hash or replay bypasses text extraction, but changed PDFs use the same read for recognition", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const deps = {
      readBinaryFile: vi.fn(async () => bytes),
      getFullText: vi.fn(async () => "Full report"),
      getPages: vi.fn(async () => ({ total: 4 })),
      getItemCacheFile: vi.fn(),
    };
    const fingerprint = await extractAttachmentPdfData(item, { deps, fingerprintOnly: true });
    expect(fingerprint.fileHash).toHaveLength(64);
    expect(fingerprint.pdfBytes).toBeUndefined();
    const hit = await extractAttachmentPdfData(item, { deps, skipTextIfHash: fingerprint.fileHash });
    expect(hit).toEqual(fingerprint);
    expect(deps.getFullText).not.toHaveBeenCalled();
    expect(deps.getPages).not.toHaveBeenCalled();
    expect(deps.getItemCacheFile).not.toHaveBeenCalled();
    const changed = await extractAttachmentPdfData(item, { deps, skipTextIfHash: "different" });
    expect(changed.pdfBytes).toBe(bytes);
    expect(changed.textSnippet).toBe("Full report");
    expect(deps.readBinaryFile).toHaveBeenCalledTimes(3);
    deps.readBinaryFile.mockRejectedValueOnce(new Error("unavailable"));
    const missing = await extractAttachmentPdfData(item, { deps, skipTextIfHash: fingerprint.fileHash });
    expect(missing.fileHash).toBeUndefined();
    expect(missing.textSnippet).toBe("Full report");
  });
});
