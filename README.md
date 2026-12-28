# Zotero Report Meta

**Zotero Report Meta** is a Zotero 8–10 plugin for recognizing, normalizing, and organizing financial sell-side research reports, consulting whitepapers, corporate filings, and policy/think-tank reports.

## Key Capabilities

- **5-Category + Custom Template Classification**: Includes 5 built-in categories (`sellside_cn`, `sellside_global`, `consulting`, `corporate_filing`, `policy_thinktank`) plus a visual Custom Category Template Builder & JSON config (with presets for `expert_call` and `primary_bp`) that dynamically drives LLM prompts, JSON Schema, and per-category fields.
- **Hybrid L1 + LLM + VLM Pipeline**:
  - Fast local L1 heuristic extraction (filename hints, PDF text quality checks, academic ID guard, tickers, analyst certificate numbers, dates, institutions, ratings).
  - Text-first LLM extraction with automatic VLM fallback (`text-first-vlm-fallback`), `multimodal-always`, or `text-only` modes.
  - Supports both OpenAI-compatible and Google Gemini endpoints, with independent Text and VLM provider configuration.
- **Zotero Native + `Extra` `Report-*` & `Report-Field-*` Codec**: Populates Zotero `report` (or per-category `document`/`presentation`/`interview`) fields and persists structured attributes plus `Report-Field-<key>` custom fields in `Extra` without clobbering existing lines.
- **Normalization, Tagging & Renaming**: Normalizes institutions, sectors, and ratings (with custom JSON alias overrides), writes `report/*` namespace tags, and renames primary PDF attachments from a customizable template (including `{field_<key>}`).
- **Zotero 8–10 UI Integration**: Preferences pane with visual Category Template Builder, item/collection context menus (including per-category recognition), 5 custom item-tree columns, dynamic per-category right-hand item pane + native Info rows, sidebar Saved Search sync, and cancellable batch progress window.
- **Companion SQLite Memory & Self-Evolving Schema Proposals**: Stores extraction memories, user corrections, versioned templates (with rollback), distilled prompt rules, and pending AI template evolution proposals in `report-meta.sqlite`, mirroring `templates.json` and `memory/*.md` to Zotero's data directory and an optional Obsidian/external folder.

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
