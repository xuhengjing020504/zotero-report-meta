# Zotero Report Meta — Metadata Specification v1.0

This document defines the canonical metadata schema (`schemaVersion: 1`), Zotero `report` item field mappings, `Extra` field `Report-*` codec, namespace tags, entity normalization rules, and attachment renaming template rules for **Zotero Report Meta**.

---

## 1. Report Categories & Subtypes

Every recognized document is classified into one of five top-level categories (`ReportCategory`) and a canonical `subtype`:

| `category` | Description | Recommended `subtype` values |
| --- | --- | --- |
| `sellside_cn` | Chinese mainland & HK-focused broker / sell-side equity, macro, or fixed-income research reports | `company_initiation`, `company_update`, `earnings_review`, `sector_deep_dive`, `sector_weekly`, `macro_strategy`, `fixed_income`, `quant_strategy`, `morning_note` |
| `sellside_global` | Global / offshore investment bank & institutional sell-side research (Goldman Sachs, Morgan Stanley, JPMorgan, UBS, BofA, Citi, etc.) | `equity_research`, `initiation`, `earnings_note`, `industry_primer`, `global_macro`, `fx_rates`, `credit_research`, `strategy_outlook` |
| `consulting` | Management consulting, market research, and industry whitepapers (McKinsey, BCG, Bain, Gartner, IDC, iResearch, QuestMobile, etc.) | `industry_whitepaper`, `market_sizing`, `survey_report`, `benchmark_study`, `annual_outlook`, `case_study` |
| `corporate_filing` | Listed-company regulatory filings, announcements, prospectuses, and investor presentations | `annual_report`, `interim_report`, `quarterly_report`, `prospectus`, `earnings_release`, `investor_deck`, `bond_prospectus`, `esg_report`, `material_announcement` |
| `policy_thinktank` | Central bank, government agency, multilateral organization, and think-tank publications (PBOC, Fed, IMF, World Bank, BIS, CICC Global Institute, Brookings, etc.) | `policy_brief`, `monetary_report`, `regulatory_consultation`, `working_paper`, `economic_outlook`, `statistical_bulletin`, `whitepaper` |

When a specific subtype does not match the list above, providers should emit a concise lowercase `snake_case` subtype string.

---

## 2. Zotero Native `report` Item Fields

Recognized reports are stored using Zotero item type `report` (converting generic `document` / `journalArticle` only when explicitly appropriate and not locked). Native Zotero fields map directly from `ReportMetadata`:

| `ReportMetadata` field | Zotero `report` field | Formatting & Normalization Rules |
| --- | --- | --- |
| `title` | `title` | Full cleaned report title without broker prefix noise when redundant, or exact cover title. |
| `shortTitle` | `shortTitle` | Concise core title (e.g., stripped of boilerplate subtitles or ticker prefixes), suitable for column display and templates. |
| `authors` | `creators` (`creatorType: "author"`) | Array of `ReportAuthor`. If `isChinese` is true (or single-field name), map to `{ name, fieldMode: 1 }`; otherwise `{ firstName, lastName, fieldMode: 0 }`. |
| `institution` | `institution` | Canonicalized issuing organization name (e.g., `中信证券`, `Goldman Sachs`, `McKinsey & Company`). |
| `date` | `date` | ISO 8601 `YYYY-MM-DD` where full date is known; `YYYY-MM` or `YYYY` if only partial date exists. |
| `seriesTitle` | `seriesTitle` | Report series or column name (e.g., `深度报告`, `Global Investment Research`, `McKinsey Global Institute`). |
| `reportNumber` | `reportNumber` | Official serial/report code if present on cover or header. |
| `place` | `place` | Publication city or country/region when explicitly listed. |
| `pages` | `pages` | Total page count as string in Zotero (`String(pages)`). |
| `language` | `language` | One of `"zh-CN"`, `"zh-TW"`, `"en"`, `"mixed"`. |
| `abstractNote` | `abstractNote` | Core thesis / executive summary extracted when `autoExtractAbstract` is enabled. |

---

## 3. `Extra` Field `Report-*` Codec

Fields not natively supported by Zotero's `report` item type are serialized in the item's `extra` field as `Key: Value` lines.

### 3.1 Codec Rules

1. **Preserve unrelated `Extra` content**: Any existing lines in `extra` that do not begin with `Report-` (e.g., `DOI:`, `arXiv:`, user notes, Citation Keys) MUST be preserved verbatim in their original order.
2. **Managed prefix**: Every managed line starts with `Report-` followed by `: ` (colon + single space).
3. **Omit empty values**: Undefined, `null`, empty string `""`, or empty array values are omitted when writing and deleted if previously present.
4. **Array encoding**: `analystsCerts` is encoded as a comma-separated string (`S0123456789012, S0987654321098`) and parsed back trimming whitespace and ignoring empty tokens.
5. **Numeric encoding**: `schemaVersion` is encoded as an integer string (`1`); `confidence` is formatted as a fixed decimal (`0.00` to `1.00`, e.g., `0.92`).

### 3.2 Canonical `Extra` Key Mapping

| `ExtraReportFields` property | `Extra` Line Key | Type / Example |
| --- | --- | --- |
| `schemaVersion` | `Report-Schema` | `1` |
| `lockedFields` | `Report-Locked-Fields` | `title, institution, rating, custom:speaker` |
| `category` | `Report-Category` | `sellside_cn` |
| `subtype` | `Report-Subtype` | `company_initiation` |
| `entity` | `Report-Entity` | `宁德时代` or `NVIDIA` |
| `ticker` | `Report-Ticker` | `300750.SZ` or `NVDA.US` |
| `market` | `Report-Market` | `CN-A` \| `HK` \| `US` \| `GLOBAL` \| `EU` \| `JP` \| `OTHER` |
| `sector` | `Report-Sector` | `新能源/动力电池` or `Semiconductors` |
| `rating` | `Report-Rating` | `买入` / `Buy` / `Overweight` / `Neutral` |
| `targetPrice` | `Report-Target-Price` | `260.00 CNY` |
| `period` | `Report-Period` | `2025Q3`, `2025FY`, `2026-03` |
| `analystsCerts` | `Report-Analysts-Certs` | `S1010520010001, S1010522050003` |
| `confidence` | `Report-Confidence` | `0.93` |
| `method` | `Report-Method` | `heuristic-only` \| `text-llm` \| `vlm-pdf` \| `vlm-image` |
| `status` | `Report-Status` | `ok` \| `needs_review` \| `failed` \| `locked` |
| `fileHash` | `Report-File-Hash` | SHA-256 hex digest of primary PDF |

### 3.3 Example `Extra` Block

```text
Citation Key: catl2025q3
Report-Schema: 1
Report-Category: sellside_cn
Report-Subtype: earnings_review
Report-Entity: 宁德时代
Report-Ticker: 300750.SZ
Report-Market: CN-A
Report-Sector: 电力设备与新能源
Report-Rating: 买入
Report-Target-Price: 280.00 CNY
Report-Period: 2025Q3
Report-Analysts-Certs: S1010521010001
Report-Confidence: 0.94
Report-Method: text-llm
Report-Status: ok
Report-File-Hash: 9b71d224bd62f3785d96d46ad3ea3d73319bfbc2890caadae2dff72519673ca7
```

---

## 4. Namespace Tags (`report/*`)

When `autoTaggingEnabled` is `true`, the plugin manages tags under the `report/` namespace while preserving all user-created non-`report/` tags:

- `report/category/<category>` (e.g., `report/category/sellside_cn`)
- `report/subtype/<subtype>` (e.g., `report/subtype/earnings_review`)
- `report/market/<market>` (when `market` is present, e.g., `report/market/CN-A`)
- `report/sector/<sector>` (when `sector` is present, normalized slug or canonical label)
- `report/rating/<rating>` (when `rating` is present)
- `report/status/<status>` (e.g., `report/status/ok`, `report/status/needs_review`, `report/status/locked`)

Existing `report/*` tags that no longer match the current metadata are replaced on update so re-recognition never leaves stale namespace tags.

---

## 5. Institution, Sector & Market Normalization

When `autoNormalizeEntities` is `true`:

1. **Institutions**: Map common abbreviations, English/Chinese variants, and legal suffixes (e.g., `中信证券股份有限公司` / `CITIC Securities` → `中信证券`; `Morgan Stanley & Co.` / `摩根士丹利` → `Morgan Stanley` or user-configured canonical form). User overrides from `customInstitutionAliasesJson` (`Record<string, string>` mapping alias → canonical name, case-insensitive) take precedence over built-in rules.
2. **Sectors**: Normalize industry aliases (e.g., `电新` / `新能源车与锂电` → `电力设备与新能源`; `Semi` / `Chips` → `Semiconductors`). User overrides from `customSectorAliasesJson` (`Record<string, string>`) take precedence over built-in rules.
3. **Markets & Tickers**: Infer or normalize `ReportMarket` (`CN-A`, `HK`, `US`, `GLOBAL`, `EU`, `JP`, `OTHER`) from ticker suffixes (`.SH`/`.SZ`/`.BJ` → `CN-A`, `.HK` → `HK`, `.US` / NASDAQ / NYSE → `US`, `.T` → `JP`).
4. **Ratings**: Standardize common broker rating wording while preserving directionality (e.g., `强烈推荐` / `Strong Buy`, `买入` / `Buy`, `增持` / `Outperform` / `Overweight`, `中性` / `Neutral` / `Hold`, `减持` / `Underperform`, `卖出` / `Sell`).

---

## 6. Report Titles and PDF Naming

### Title rules

`titleRulesJson` is an ordered JSON array in **Settings → Report Metadata → Post-Processing & File Naming**. Rules run locally after selection of the final LLM or VLM response and field normalization. With memory enabled, the extraction record keeps the raw response and normalized fields separately from the formatted metadata used for the parent and the PDF filename.

```json
[
  {
    "match": { "titleCore": "晨报" },
    "seriesTitle": "晨报",
    "template": "{institution}晨报 {monthDay}",
    "shortTemplate": "晨报 {monthDay}"
  },
  {
    "match": { "category": "sellside_cn", "institution": "中信证券", "titleCore": "宏观周报" },
    "aliases": ["宏观一周", "每周宏观"],
    "seriesTitle": "宏观周报",
    "template": "{institution}{seriesTitle}（{date}）"
  },
  {
    "match": { "category": "expert_call", "field_channel": "电话会" },
    "template": "{entity}电话会 · {field_speaker} · {date}"
  }
]
```

The defaults recognize 晨报 and 周报 with `{monthDay}` and 月报 with `{year}-{month}`. Saved JSON takes precedence. Each rule needs a nonempty `match` object and a `template`. All conditions must match. Use any token name from the table below without braces for case-sensitive equality. `titleContains` matches a literal substring. `titleCore` checks the remaining title after removing a matching institution prefix (including known aliases) and a leading or trailing issue date that agrees with the report date. This keeps a title such as `晨报：铜价展望` intact. Core names ending in 月报 can also match a year and month.

Optional `aliases` are alternate exact names for `match.titleCore`. The optional rule-level `seriesTitle` sets the native series field before rendering templates. A protected series field retains its value. With a protected title, live recognition and history replay still use the extracted title for matching. The protected title is used when rendering `{title}`.

The first matching rule with values for every referenced token wins. `shortTemplate` optionally sets the short title, limited to 30 Unicode code points. Both templates see the same input fields. Unmatched items keep their titles. Use `[]` to disable the rules. Invalid edits display an error and leave the saved rules in effect.

**Report Metadata → Preview and Apply Title and PDF Naming Rules** reads the selected reports' current Zotero fields and `Report-*` data. It skips standalone PDFs, items without a report category, locked reports and failed recognitions. It does not re-extract PDFs or call a model.

Both local actions calculate a change list before writing. A detached Zotero clone supplies proposed fields for native filenames. Only checked rows are applied. The plugin checks the original fields, attachment and tags again after confirmation. History replay also rechecks the PDF hash.

**Undo Last Local Batch in This Library** previews a reversal of the last local batch that changed items in the current library. Undo history exists only in memory until the plugin stops. It records actual filenames after collision resolution, skips conflicts with later edits, and keeps failed or unselected reversals available for retry. Normal recognition and manual edits are outside its scope.

### Attachment naming modes

- `zotero` (default) uses [Zotero's renaming settings](https://www.zotero.org/support/file_renaming), including its library, file type and linked-file checks. Zotero generates the filename from the saved parent, using the original attachment title for its own template.
- `template` uses the plugin's `renameTemplate` and `renameMaxLength`. Existing users who explicitly enabled `autoRenameEnabled` keep this mode. An explicit legacy value of `false` maps to `off`.
- `off` leaves the file and attachment title alone. Parent title rules still apply.

For eligible primary PDFs, the plugin asks Zotero to set the attachment title (usually `PDF`) if it was blank or matched the filename or its stem. With memory enabled, the previous extraction's filename is also checked. Other custom attachment titles are preserved. A rename failure is logged separately from the successful parent metadata write.

### Placeholders for title rules and the plugin filename template

| Token | Source | Fallback if empty |
| --- | --- | --- |
| `{date}` | `metadata.date` | `""` |
| `{year}` | First 4 digits of `metadata.date` | `""` |
| `{month}`, `{day}`, `{monthDay}` | Zero-padded month, day or `MM-DD` | `""` for missing components |
| `{seriesTitle}`, `{reportNumber}`, `{market}` | Corresponding metadata fields | `""` |
| `{field_<key>}` | Custom field, e.g. `{field_speaker}` | `""` |
| `{subject}` | Entity, sector, short title or title, in that order | `""` |
| `{institution}` | `metadata.institution` | `""` |
| `{category}` | `metadata.category` | `""` |
| `{subtype}` | `metadata.subtype` | `""` |
| `{entity}` | `metadata.entity` | `""` |
| `{ticker}` | `metadata.ticker` | `""` |
| `{sector}` | `metadata.sector` | `""` |
| `{rating}` | `metadata.rating` | `""` |
| `{period}` | `metadata.period` | `""` |
| `{title}` | `metadata.title` | `""` |
| `{shortTitle}` | `metadata.shortTitle \|\| metadata.title` | `""` |

The plugin filename template defaults to `[{date}][{institution}]{entity}-{shortTitle}`. Empty-field fallbacks and filename sanitization below apply to this mode. Parent titles retain punctuation.

### Sanitization & Deduplication Rules

- Replace Windows/POSIX forbidden filename characters (`\ / : * ? " < > |` and control characters) with `_` or `-`.
- Collapse empty brackets/separators (e.g., `[]` or repeated `--` / spaces) when optional fields like `{entity}` are empty.
- Truncate the resulting basename to `renameMaxLength` (default `120`) cleanly at character boundaries before appending `.pdf`.
- Use `attachment.renameAttachmentFile()` with unique naming and overwrite disabled.

## 7. Custom Category Templates & Dynamic Fields (`v0.2+`)

Beyond the 5 built-in categories above, users can define custom categories (or override built-in category field layouts by `id`) via `customCategoryTemplatesJson` or the visual template builder in **Settings → Report Metadata**.

### 7.1 `CategoryTemplate` Shape

- `id`: ASCII slug (`[a-z0-9_]+`, e.g., `expert_call`, `primary_bp`).
- `label`: Display name shown in menus, columns, native Info rows, and the right-hand pane.
- `tagPrefix`: Managed tag prefix (e.g., `研报/专家纪要`).
- `description`: Guidance injected into LLM/VLM system prompts.
- `subtypes`: Allowed `snake_case` subtype list.
- `zoteroItemType`: Underlying Zotero native type (`report` | `document` | `presentation` | `interview`, default `report`).
- `fields`: Ordered list of `CategoryFieldDefinition` (`key`, `label`, `type`: `text` | `select` | `number` | `date`, optional `options`, `description`, `isCustom`, `required`).

Built-in presets include `expert_call` (专家访谈/调研纪要: `speaker`, `channel`, `topic`) and `primary_bp` (一级市场 BP / 项目资料: `round`, `valuation`, `lead_investor`).

### 7.2 Custom Field Persistence (`Report-Field-<key>`) & Templates

- Custom fields (`isCustom: true`) are stored in `Extra` as `Report-Field-<key>: <value>` lines (e.g., `Report-Field-speaker: 张某（某晶圆厂总监）`) and preserved alongside all standard `Report-*` and unrelated lines.
- Attachment rename templates support `{field_<key>}` placeholders (e.g., `{field_speaker}`, `{field_round}`).
- Both Zotero's right-hand **Report Metadata** section (including two native Info rows) and the **Create / Refresh Sidebar Category Views** (`Zotero.Search`) action adapt automatically to the active templates.

---

## 8. Companion SQLite Memory Sub-Tables & Markdown/JSON Mirror

To let AI learn from past extractions and user corrections without modifying Zotero's core `zotero.sqlite`, the plugin maintains a companion database (`Zotero.DBConnection("report-meta")` → `report-meta.sqlite`) with 5 tables:

1. `template_registry`: versioned category template snapshots (`template_id`, `version`, `schema_json`, `source`, `is_active`) enabling one-click rollback.
2. `extraction_memories`: L1 hints, raw LLM JSON, normalized metadata, and optional `schemaSuggestions` emitted during extraction.
3. `user_corrections`: field-level diffs captured whenever a user edits metadata in the right-hand item pane.
4. `memory_notes`: distilled extraction rules (`global` / `category` / `institution`) and negative `rejected_proposal` guards; Top-K active rules are injected into extraction prompts.
5. `template_proposals`: structural template/alias evolution proposals (`add_category`, `add_field`, `add_subtype`, `add_institution_alias`, `add_sector_alias`, `refine_prompt`) requiring user approval before modifying active templates.

### Extraction snapshots and replay (0.2.0)

`extraction_memories.raw_llm_json` holds the original provider response. `l1_hints_json` stores the filename and text hints used during validation. New rows use `normalized_json` for validated fields before display rules and `display_json` for the metadata supplied to the writer after field protection and formatting. These are snapshots of the original run. Local processing does not append extraction history or record another copy of model evidence.

The database adds nullable `display_json` and `cache_key` columns on first use. Older rows retain their original data, including any title formatting in `normalized_json`. Explicit replay parses `raw_llm_json` with the same parser and validator as live extraction. It requires matching SHA-256 values in the report Extra, the extraction record and the current PDF. Replay updates title, short title, series, institution, sector, rating, managed tags and attachment naming. It never sends a request to a provider.

With `memoryEnabled` and `reuseUnchanged` enabled, regular recognition may skip an already completed item. The latest successful record must match the parent, library, attachment, PDF hash, extraction version, model configuration, mode, confidence threshold, category templates and injected instructions. A cache hit avoids PDF text extraction, network calls and item writes. It still reads the local file to check its hash. API keys and local naming or alias rules are excluded from the cache key. A model change, invalid record, missing hash, review status or explicit re-extraction prevents a hit. Use either local command to apply changed naming rules.

**Protected fields** live in `Report-Locked-Fields` independently of memory. Supported fields include title, short title, date, institution, authors, abstract, series, report number, category, subtype, built-in structured fields and `custom:<slug>`. Hand edits remain possible. Recognition uses the protected values when generating dependent titles, labels and filenames. A native field lock also prevents a change of Zotero item type from dropping that field.

### Readable Mirror Files

The plugin mirrors SQLite state to `<Zotero.DataDirectory.dir>/report-meta/` (and optionally to `memoryCustomExportDir`, such as an Obsidian vault):

- `templates.json`: active category templates snapshot
- `memory/MEMORY.md`: overview, active categories, distilled rules, and recent corrections
- `memory/PROPOSALS.md`: pending, approved, and rejected AI template proposals
- `memory/<categoryId>.md`: per-category field contract, rules, and unmapped field observations
