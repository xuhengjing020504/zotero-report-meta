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

打开 **设置 → Report Metadata → 后处理与附件重命名**。默认规则会把同一期的「中信证券晨报 12-25」和「晨报（12-25）」统一成「中信证券晨报 12-25」。机构取自条目，月日取自报告日期。带具体主题的「晨报：新能源行业展望」保留原题。

```json
[
  {
    "match": { "titleCore": "晨报" },
    "template": "{institution}晨报 {monthDay}",
    "shortTemplate": "晨报 {monthDay}"
  }
]
```

改成 `"{institution}晨报（{date}）"` 即可显示完整日期。规则按顺序匹配，缺少必要字段会跳过该条规则。输入 `[]` 可停用标题规则。更多条件和占位符见[命名规则说明](docs/METADATA_SPEC.md#6-report-titles-and-pdf-naming)。

**主 PDF 附件命名** 默认跟随 Zotero「设置 → 常规」中的自动重命名选项和文件名格式。也可改用插件模板或关闭附件命名。升级会保留旧版已明确保存的选择。Zotero 列表中的附件标题通常显示为「PDF」，自定义标题会保留。

要整理旧研报，可选中一个或多个已识别条目，右键选择 **研报元数据 → 应用标题和 PDF 命名规则（无需识别）**。该操作只使用已有字段，不会调用模型，会跳过已锁定和识别失败的条目。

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
