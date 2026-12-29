# Zotero Report Meta

**Zotero Report Meta** is a Zotero 8–11 plugin for recognizing, normalizing, and organizing financial sell-side research reports, consulting whitepapers, corporate filings, and policy/think-tank reports.

## Key Capabilities

- **5-Category + Custom Template Classification**: Includes 5 built-in categories (`sellside_cn`, `sellside_global`, `consulting`, `corporate_filing`, `policy_thinktank`) plus a visual Custom Category Template Builder & JSON config (with presets for `expert_call` and `primary_bp`) that dynamically drives LLM prompts, JSON Schema, and per-category fields.
- **Hybrid L1 + LLM + VLM Pipeline**:
  - Fast local L1 heuristic extraction (filename hints, PDF text quality checks, academic ID guard, tickers, analyst certificate numbers, dates, institutions, ratings).
  - Text-first LLM extraction with automatic VLM fallback (`text-first-vlm-fallback`), `multimodal-always`, or `text-only` modes.
  - Supports both OpenAI-compatible and Google Gemini endpoints, with independent Text and VLM provider configuration.
- **Zotero Native + `Extra` `Report-*` & `Report-Field-*` Codec**: Populates Zotero `report` (or per-category `document`/`presentation`/`interview`) fields and persists structured attributes plus `Report-Field-<key>` custom fields in `Extra` without clobbering existing lines.
- **Normalization, Tagging & Renaming**: Normalizes institutions, sectors and ratings, formats recurring titles with ordered JSON rules, and uses Zotero's filename settings or a custom plugin template for the primary PDF.
- **Zotero 8–11 UI Integration**: Preferences pane with visual Category Template Builder, item/collection context menus (including per-category recognition), 5 custom item-tree columns, dynamic per-category right-hand item pane + native Info rows, sidebar Saved Search sync, and cancellable batch progress window.
- **Companion SQLite Memory & Self-Evolving Schema Proposals**: Stores extraction memories, user corrections, versioned templates (with rollback), distilled prompt rules, and pending AI template evolution proposals in `report-meta.sqlite`, mirroring `templates.json` and `memory/*.md` to Zotero's data directory and an optional Obsidian/external folder.

## 研报标题和 PDF 命名

打开 **设置 → Report Metadata → 后处理与附件重命名**。默认规则会把同一期的「中信证券晨报 12-25」和「晨报（12-25）」统一成「中信证券晨报 12-25」，并将系列名称设为「晨报」。带具体主题的「晨报：新能源行业展望」或与条目日期冲突的标题会保留原题。

| 原题 | 条目日期 | 默认标题 | 系列名称 |
| --- | --- | --- | --- |
| 晨报（12-25） | 2026-12-25 | 中信证券晨报 12-25 | 晨报 |
| 20261225【中信证券】周报 | 2026-12-25 | 中信证券周报 12-25 | 周报 |
| 月报（2026年12月） | 2026-12 | 中信证券月报 2026-12 | 月报 |

如果某家机构用过多个名称，可在规则数组前面添加一条专属规则。下面的示例将中信证券的「宏观一周」「每周宏观」统一归入「宏观周报」，并使用完整日期。

```json
[
  {
    "match": { "institution": "中信证券", "titleCore": "宏观周报" },
    "aliases": ["宏观一周", "每周宏观"],
    "seriesTitle": "宏观周报",
    "template": "{institution}{seriesTitle}（{date}）",
    "shortTemplate": "{seriesTitle} {monthDay}"
  }
]
```

升级时保留已保存的 JSON。旧规则仍可用，按需加入 `seriesTitle` 和 `aliases`。规则按顺序匹配，缺少必要字段会跳过该条规则。输入 `[]` 可停用标题规则。更多条件和占位符见[命名规则说明](docs/METADATA_SPEC.md#6-report-titles-and-pdf-naming)。

**主 PDF 附件命名** 默认跟随 Zotero「设置 → 常规」中的自动重命名选项和文件名格式。也可改用插件模板或关闭附件命名。升级会保留旧版已明确保存的选择。Zotero 列表中的附件标题通常显示为「PDF」，自定义标题会保留。

## 批量预览和撤销

选中一个或多个已识别条目，在右键的 **研报元数据** 菜单中选择下表的本地整理命令。预览会逐项列出字段、标签、PDF 文件名及附件标题的变化。只勾选需要的条目，点击 **应用所选修改**。取消不会写入条目。文件名重复时 Zotero 可能加上序号。

要恢复上一次操作，在同一资料库右键选择 **研报元数据 → 撤销本资料库上次本地整理**，核对后勾选需要恢复的条目。每个资料库只保留本次插件运行期间最近一批实际改动，重启或停用插件后清空。撤销仅适用于下面两条本地整理命令。已另行修改相关字段或文件名的条目会跳过，旧文件名被占用时不会覆盖其他文件。

## 识别缓存和字段保护

在右侧「研报元数据 → 保护字段」中勾选要保留的字段。比如勾选标题和机构，仍然可以手动修改它们，重新请求模型时只更新未保护的字段。保护标记保存在条目 Extra 中，关闭记忆库后也有效。

| 希望完成的操作 | 入口 | 是否调用模型 |
| --- | --- | --- |
| 只修改标题、系列或文件名 | 右键 → 预览并应用标题和 PDF 命名规则 | 否，直接使用当前条目字段 |
| 更换机构或行业别名，或从原始题名重新排版 | 右键 → 从识别记录预览并重跑标准化和命名 | 否，核对 PDF 指纹后从模型原文计算 |
| 扫描一批新旧混合的报告 | 右键 → 识别研报元数据 | 文件及提取配置均未改变的已完成条目会跳过 |
| 重新请求一次模型 | 右侧面板 → 重新识别（请求模型） | 是，保留受保护字段 |

缓存依赖「设置 → Report Metadata → AI 记忆库与模板自演化」中的记忆库和跳过未变条目选项。旧版记录可手动重跑，前提是原始响应、识别线索、文件指纹和对应 PDF 都可用。旧版没有记录提取配置，因此升级后第一次普通识别仍会请求模型。缓存按同一资料库中的同一附件判断，不会合并重复条目。

**重跑前请先保护你手工修正过的字段。** 从历史记录重跑可更新标题、短标题、系列名称、机构、行业、评级、相关标签及附件命名。作者、摘要、日期、分类及自定义字段保持当前值。PDF 已替换、条目已锁定、识别失败或缺少记录时跳过，不自动调用模型补齐。

## Documentation

- [Metadata Specification v1.0](docs/METADATA_SPEC.md)
- [Development Guide](docs/DEVELOPMENT.md)

## Quick Commands

```powershell
npm install
npm run typecheck
npm run lint
npm test
npm run build
```
