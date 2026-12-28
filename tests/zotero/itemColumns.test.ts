import { describe, expect, test, vi } from "vitest";
import { PRESET_CUSTOM_TEMPLATES } from "../../src/core/schema/categoryTemplates";
import { ReportItemColumnsController } from "../../src/zotero/ui/itemColumns";
import type { ItemTreeManagerLike } from "../../src/zotero/ui/itemColumns";

function makeItem(fields: Record<string, string>, isAttachment = false): Zotero.Item {
  return {
    isAttachment: () => isAttachment,
    isNote: () => false,
    isAnnotation: () => false,
    getField: (field: string) => fields[field] ?? "",
  } as unknown as Zotero.Item;
}

describe("ReportItemColumnsController", () => {
  test("registers 5 report columns, formats cell values including custom categories, and unregisters cleanly", () => {
    const registered: _ZoteroTypes.ItemTreeManager.ItemTreeCustomColumnOptions[] = [];
    const manager: ItemTreeManagerLike = {
      registerColumn: vi.fn(options => {
        registered.push(options);
        return `plugin-${options.dataKey}`;
      }),
      unregisterColumn: vi.fn(() => true),
    };

    const controller = new ReportItemColumnsController({
      pluginID: "zotero-report-meta@zotero.local",
      itemTreeManager: manager,
      getCategoryTemplates: () => [...PRESET_CUSTOM_TEMPLATES],
    });

    controller.register();
    expect(registered.map(c => c.dataKey)).toEqual([
      "reportCategory",
      "reportInstitution",
      "reportSubtype",
      "reportSubject",
      "reportRatingPeriod",
    ]);

    const item = makeItem({
      institution: "中金公司",
      extra: [
        "Report-Category: sellside_cn",
        "Report-Subtype: company_initiation",
        "Report-Entity: 贵州茅台",
        "Report-Ticker: 600519.SH",
        "Report-Rating: 跑赢行业",
        "Report-Period: 2025FY",
      ].join("\n"),
    });
    const sectorOnlyItem = makeItem({
      extra: "Report-Sector: 半导体\nReport-Period: 2026Q1",
    });
    const customCallItem = makeItem({
      extra: "Report-Category: expert_call\nReport-Field-speaker: 张总",
    });
    const attachmentItem = makeItem({ institution: "中金公司" }, true);

    const byKey = new Map(registered.map(c => [c.dataKey, c]));
    expect(byKey.get("reportCategory")?.dataProvider?.(item, "reportCategory")).toBe("国内卖方研报");
    expect(byKey.get("reportCategory")?.dataProvider?.(customCallItem, "reportCategory")).toBe("专家访谈/调研纪要");
    expect(byKey.get("reportInstitution")?.dataProvider?.(item, "reportInstitution")).toBe("中金公司");
    expect(byKey.get("reportSubtype")?.dataProvider?.(item, "reportSubtype")).toBe("company_initiation");
    expect(byKey.get("reportSubject")?.dataProvider?.(item, "reportSubject")).toBe("贵州茅台 (600519.SH)");
    expect(byKey.get("reportSubject")?.dataProvider?.(sectorOnlyItem, "reportSubject")).toBe("半导体");
    expect(byKey.get("reportSubject")?.dataProvider?.(customCallItem, "reportSubject")).toBe("张总");
    expect(byKey.get("reportRatingPeriod")?.dataProvider?.(item, "reportRatingPeriod")).toBe("跑赢行业 · 2025FY");
    expect(byKey.get("reportRatingPeriod")?.dataProvider?.(sectorOnlyItem, "reportRatingPeriod")).toBe("2026Q1");
    expect(byKey.get("reportInstitution")?.dataProvider?.(attachmentItem, "reportInstitution")).toBe("");

    controller.unregister();
    controller.unregister();
    expect(manager.unregisterColumn).toHaveBeenCalledTimes(5);
    expect(manager.unregisterColumn).toHaveBeenCalledWith("plugin-reportCategory");
    expect(manager.unregisterColumn).toHaveBeenCalledWith("plugin-reportInstitution");
    expect(manager.unregisterColumn).toHaveBeenCalledWith("plugin-reportSubtype");
    expect(manager.unregisterColumn).toHaveBeenCalledWith("plugin-reportSubject");
    expect(manager.unregisterColumn).toHaveBeenCalledWith("plugin-reportRatingPeriod");
  });
});
