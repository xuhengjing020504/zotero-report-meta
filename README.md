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

## 0.2.0 测试版的识别缓存和字段保护

在右侧「研报元数据 → 保护字段」中勾选要保留的字段。比如勾选标题和机构，仍然可以手动修改它们，重新请求模型时只更新未保护的字段。保护标记保存在条目 Extra 中，关闭记忆库后也有效。

| 希望完成的操作 | 入口 | 是否调用模型 |
| --- | --- | --- |
| 只修改标题格式或文件名 | 右键 → 应用标题和 PDF 命名规则 | 否，直接使用当前条目字段 |
| 更换机构或行业别名，或从原始题名重新排版 | 右键 → 从识别记录重跑标准化和命名 | 否，核对 PDF 指纹后从模型原文计算 |
| 扫描一批新旧混合的报告 | 右键 → 识别研报元数据 | 文件及提取配置均未改变的已完成条目会跳过 |
| 重新请求一次模型 | 右侧面板 → 重新识别（请求模型） | 是，保留受保护字段 |

缓存依赖「设置 → Report Metadata → AI 记忆库与模板自演化」中的记忆库和跳过未变条目选项。旧版记录可手动重跑，前提是原始响应、识别线索、文件指纹和对应 PDF 都可用。旧版没有记录提取配置，因此升级后第一次普通识别仍会请求模型。缓存按同一资料库中的同一附件判断，不会合并重复条目。

**重跑前请先保护你手工修正过的字段。** 从历史记录重跑可更新标题、短标题、机构、行业、评级、相关标签及附件命名。作者、摘要、日期、分类及自定义字段保持当前值。PDF 已替换、条目已锁定、识别失败或缺少记录时跳过，不自动调用模型补齐。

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
