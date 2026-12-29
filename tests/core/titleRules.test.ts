import { describe, expect, it } from "vitest";
import { applyTitleRules, DEFAULT_TITLE_RULES_JSON, parseTitleRules } from "../../src/core/normalizer/titleRules";
import { formatReportFilename } from "../../src/core/normalizer/renameTemplate";
import type { NamingFields } from "../../src/core/normalizer/namingFields";

const fields: NamingFields = {
  category: "sellside_cn", subtype: "morning_note", institution: "中信证券",
  title: "晨报（12-25）", shortTitle: "原短标题", date: "2026-12-25",
};
const defaults = parseTitleRules(DEFAULT_TITLE_RULES_JSON).rules;

describe("report title rules", () => {
  it.each(["晨报（12-25）", "中信证券晨报 12-25", "晨报", "中信晨报(12/25)", "【中信证券】晨报 2026年12月25日"])(
    "normalizes %s once, independent of the subtype chosen by the model", title => {
      const input = { ...fields, title, subtype: "macro_strategy" };
      const result = applyTitleRules(input, defaults);
      expect(result).toEqual({ ...input, title: "中信证券晨报 12-25", shortTitle: "晨报 12-25", seriesTitle: "晨报" });
      expect(input.title).toBe(title);
      expect(applyTitleRules(result, defaults)).toEqual(result);
    },
  );

  it.each([
    ["20261225【中信证券】周报", "周报", "12-25"],
    ["（12月25日）中信晨报", "晨报", "12-25"],
    ["中信证券周报（2026.12.25）", "周报", "12-25"],
    ["月报（2026年12月）", "月报", "2026-12"],
    ["2026-12 月报", "月报", "2026-12"],
  ])("recognizes recurring issues like %s and keeps reapplication stable", (title, seriesTitle, issue) => {
    const result = applyTitleRules({ ...fields, title }, defaults);
    expect(result.seriesTitle).toBe(seriesTitle);
    expect(result.title).toBe(`中信证券${seriesTitle} ${issue}`);
    expect(applyTitleRules(result, defaults)).toEqual(result);
  });

  it("maps a scoped alias to a canonical series and respects series and title locks", () => {
    const { rules } = parseTitleRules(JSON.stringify([{
      match: { titleCore: "宏观周报", institution: "中信证券" },
      aliases: ["宏观一周", "每周宏观"], seriesTitle: "宏观周报",
      template: "{institution}{seriesTitle} {date}",
    }]));
    const item = { ...fields, title: "中信宏观一周 12/25", seriesTitle: "手动系列" };
    expect(applyTitleRules(item, rules)).toMatchObject({ title: "中信证券宏观周报 2026-12-25", seriesTitle: "宏观周报" });
    expect(applyTitleRules(item, rules, undefined, ["seriesTitle", "title"])).toEqual(item);
    const other = { ...item, title: "宏观一周", institution: "华泰证券" };
    expect(applyTitleRules(other, rules)).toBe(other);
    const topic = { ...item, title: "宏观一周：铜价走势" };
    expect(applyTitleRules(topic, rules)).toBe(topic);
  });

  it("uses configured aliases and zero-pads dates", () => {
    const input = { ...fields, title: "研究一组晨报（2.3）", date: "2026-02-03" };
    expect(applyTitleRules(input, defaults, '{"研究一组":"中信证券"}').title).toBe("中信证券晨报 02-03");
  });

  it("does not repeat prefixes and suffixes around an existing title on local reapplication", () => {
    const { rules } = parseTitleRules(JSON.stringify([{
      match: { category: "sellside_cn" },
      template: "{institution} · {title}（{date}）",
      shortTemplate: "{shortTitle} {monthDay}",
    }]));
    const result = applyTitleRules({ ...fields, title: "行业周报" }, rules);
    expect(result.title).toBe("中信证券 · 行业周报（2026-12-25）");
    expect(result.shortTitle).toBe("原短标题 12-25");
    expect(applyTitleRules(result, rules)).toEqual(result);
  });

  it.each([
    { title: "晨报：有色金属展望" }, { title: "行业晨报 12-25" }, { title: "晨报（12-24）" },
    { title: "晨报（2025-12-25）" }, { title: "晨报", date: "2026-12" }, { institution: "" },
    { title: "月报（2026年11月）" }, { title: "2025-12-25 周报" }, { title: "周报：铜价上涨" },
  ])("keeps topics, conflicting dates and incomplete records intact (%o)", patch => {
    const input = { ...fields, ...patch };
    expect(applyTitleRules(input, defaults)).toBe(input);
  });

  it("matches all conditions, skips missing tokens and stops after the first complete rule", () => {
    const { rules, error } = parseTitleRules(JSON.stringify([
      { match: { titleContains: "晨报", institution: "华泰证券" }, template: "wrong" },
      { match: { category: "sellside_cn" }, template: "{field_missing}" },
      { match: { subtype: "morning_note" }, template: "wrong", shortTemplate: "{ticker}" },
      {
        match: { category: "sellside_cn", subtype: "morning_note", field_desk: "金属", titleContains: "晨" },
        template: "{year}/{month}/{day}：{field_desk} | {seriesTitle}？",
      },
      { match: { category: "sellside_cn" }, template: "wrong" },
    ]));
    expect(error).toBeUndefined();
    const input = { ...fields, seriesTitle: "铜/铝", customFields: { desk: "金属" } };
    const result = applyTitleRules(input, rules);
    expect(result.title).toBe("2026/12/25：金属 | 铜/铝？");
    expect(result.shortTitle).toBe(fields.shortTitle);
    expect(formatReportFilename(result, { template: "{monthDay}-{title}" }))
      .toBe("12-25-2026_12_25：金属 _ 铜_铝？.pdf");
  });

  it.each([
    "{", "{}", "[null]", '[{"match":{},"template":"replace everything"}]',
    '[{"match":{"typo":"晨报"},"template":"bad"}]',
    '[{"match":{"titleContains":"晨报"},"template":"{datte}"}]',
    '[{"match":{"titleContains":"晨报"},"template":"{date","shortTemplate":false}]',
    '[{"match":{"titleContains":"晨报"},"template":"{constructor}"}]',
    '[{"match":{"titleCore":"晨报"},"template":"{title}","aliases":[""]}]',
    '[{"match":{"category":"test"},"template":"{title}","aliases":["早报"]}]',
    '[{"match":{"titleCore":"晨报"},"template":"{title}","seriesTitle":true}]',
  ])("rejects invalid rules without editing metadata (%s)", raw => {
    const result = parseTitleRules(raw);
    expect(result.error).toBeTruthy();
    expect(applyTitleRules(fields, result.rules)).toBe(fields);
  });
});
