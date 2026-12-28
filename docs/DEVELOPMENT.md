# Development Guide

## Windows Setup with Zotero 8–10

Install Zotero 8 or 10 (e.g., Zotero 10.0.8) and Node.js 22.12 or newer in the 22.x line. Use a separate Zotero profile and data directory so test PDFs, preferences, and metadata writes stay isolated from your main library.

1. Close Zotero. Open the profile manager from PowerShell:

   ```powershell
   & "C:\Program Files\Zotero\zotero.exe" -p
   ```

2. Choose **Create Profile**, name it `report-meta-dev`, and finish the wizard. Reselect your regular profile and exit the manager. Locate the new directory under `%APPDATA%\Zotero\Zotero\Profiles`, including the generated prefix in its name.
3. From the repository root, copy `.env.example` to `.env` and create the empty development data directory:

   ```powershell
   Copy-Item .env.example .env
   New-Item -ItemType Directory -Force (Join-Path $env:USERPROFILE "Zotero-Dev-ReportMeta")
   ```

4. Update `.env` with `ZOTERO_PLUGIN_ZOTERO_BIN_PATH`, `ZOTERO_PLUGIN_PROFILE_PATH`, and `ZOTERO_PLUGIN_DATA_DIR`.
5. Install dependencies and launch the development watcher:

   ```powershell
   npm ci
   npm run dev
   ```

6. In the dev Zotero instance, check **Settings → Advanced → Files and Folders** to verify the isolated data directory, then open **Settings → Report Metadata** to configure your Text LLM and VLM endpoints.

## Test and Build

Run these commands from the repository root:

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

The packaged XPI is generated at `.scaffold/build/zotero-report-meta.xpi`. Verify its archive layout with:

```powershell
tar -tf .scaffold/build/zotero-report-meta.xpi
```

Expected key entries:

- `manifest.json`
- `bootstrap.js`
- `content/scripts/ZoteroReportMeta.js`
- `prefs.xhtml`
- `locale/en-US/zotero-report-meta-addon.ftl`
- `locale/zh-CN/zotero-report-meta-addon.ftl`

## Hot-Reload & Lifecycle Checks

1. Start `npm run dev`. Open Zotero Settings and verify a single **Report Metadata** preferences pane appears.
2. Right-click items and collections to confirm **Report Metadata** menus render once and trigger cleanly.
3. Modify a TypeScript file under `src/` while `npm run dev` is running. Confirm the scaffold rebuilds and reloads without duplicate menu items, duplicate pane registrations, or lingering event listeners.
4. Disable and re-enable the add-on in **Tools → Plugins** and check the Zotero Error Console for any leaks or uncaught errors.
