addon-name = Zotero Report Meta

# Preferences
zotero-report-meta-prefs-automation = Automation & Scope
zotero-report-meta-prefs-auto-enabled = Auto-recognize new report attachments
zotero-report-meta-prefs-settle-delay = Attachment settle delay (ms)
zotero-report-meta-prefs-excluded-collections = Excluded collection keys (comma-separated)
zotero-report-meta-prefs-forced-collections = Forced report collection keys (comma-separated)

zotero-report-meta-prefs-recognition = Recognition Strategy
zotero-report-meta-prefs-recognition-mode = Recognition mode
zotero-report-meta-prefs-mode-text-first-vlm = Text-first with VLM fallback
zotero-report-meta-prefs-mode-multimodal-always = Always multimodal (VLM)
zotero-report-meta-prefs-mode-text-only = Text only
zotero-report-meta-prefs-confidence-threshold = Low-confidence review threshold (0–1)

zotero-report-meta-prefs-text-provider = Text LLM Provider
zotero-report-meta-prefs-vlm-provider = Vision / Multimodal LLM Provider
zotero-report-meta-prefs-vlm-same-as-text = Reuse Text Provider endpoint, model, and API key for VLM
zotero-report-meta-prefs-provider-type = Provider type
zotero-report-meta-prefs-provider-openai = OpenAI-compatible
zotero-report-meta-prefs-provider-gemini = Google Gemini
zotero-report-meta-prefs-base-url = Base URL
zotero-report-meta-prefs-model = Model
zotero-report-meta-prefs-api-key = API Key
zotero-report-meta-prefs-test-connection = Test Connection

zotero-report-meta-conn-idle = Not tested
zotero-report-meta-conn-testing = Testing provider connection…
zotero-report-meta-conn-ok = Connection succeeded: { $message }
zotero-report-meta-conn-failed = Connection failed: { $message }

zotero-report-meta-prefs-postprocess = Post-Processing & File Naming
zotero-report-meta-prefs-auto-abstract = Extract and populate executive summary into Abstract
zotero-report-meta-prefs-auto-normalize = Normalize institutions, sectors, and ratings
zotero-report-meta-prefs-auto-tags = Write structured namespace tags (report/*)
zotero-report-meta-prefs-title-rules = Report title rules (JSON)
zotero-report-meta-prefs-title-rules-hint = Default series include 晨报, 周报 and 月报. titleCore matches the title without the institution and matching issue date. Use aliases for other names and seriesTitle to set the series. The first complete rule wins. Enter [] to disable. Right-click reports to preview changes.
zotero-report-meta-prefs-title-rules-error = Invalid rules. The last saved rules still apply. Check the details below.
zotero-report-meta-prefs-rename-mode = Primary PDF naming
zotero-report-meta-prefs-rename-zotero = Follow Zotero settings
zotero-report-meta-prefs-rename-custom = Use plugin template
zotero-report-meta-prefs-rename-off = Keep filename and attachment title
zotero-report-meta-prefs-rename-hint = Zotero mode uses the automatic renaming options and filename format in Settings → General. After renaming, the primary attachment appears as “PDF” unless you gave it a custom title.
zotero-report-meta-prefs-rename-template = Attachment rename template
zotero-report-meta-prefs-rename-max-length = Maximum filename length (characters)

zotero-report-meta-prefs-performance = Concurrency & Rate Limiting
zotero-report-meta-prefs-max-concurrency = Max concurrent requests
zotero-report-meta-prefs-request-interval = Minimum interval between requests (ms)

zotero-report-meta-prefs-aliases = Custom Normalization Aliases (JSON)
zotero-report-meta-prefs-custom-institutions = Custom institution aliases JSON
zotero-report-meta-prefs-custom-sectors = Custom sector aliases JSON

zotero-report-meta-prefs-categories = Custom Report Categories & Field Templates
zotero-report-meta-prefs-categories-desc = Add custom report categories (or override built-in ones by ID) with per-category fields. Both the LLM prompt and the right-hand item pane adapt dynamically.
zotero-report-meta-prefs-preset-expert = + Preset: Expert Call Notes
zotero-report-meta-prefs-preset-bp = + Preset: Primary Market Pitch Deck
zotero-report-meta-prefs-new-template = + New Blank Category
zotero-report-meta-prefs-sync-searches = Create / Refresh Sidebar Category Views
zotero-report-meta-prefs-select-template = Select category to edit
zotero-report-meta-prefs-save-template = Save Category Template
zotero-report-meta-prefs-rollback-template = Rollback Previous Version
zotero-report-meta-prefs-delete-template = Delete Custom Category
zotero-report-meta-prefs-tpl-id = Category ID (slug)
zotero-report-meta-prefs-tpl-label = Display Label
zotero-report-meta-prefs-tpl-tag-prefix = Tag Prefix
zotero-report-meta-prefs-tpl-item-type = Native Zotero Item Type
zotero-report-meta-prefs-tpl-description = Extraction Guidance (for AI)
zotero-report-meta-prefs-tpl-subtypes = Subtypes (comma-separated)
zotero-report-meta-prefs-tpl-fields = Fields for This Category
zotero-report-meta-prefs-add-field = + Add Field
zotero-report-meta-prefs-custom-categories-json = Advanced: Custom Category Templates JSON (synced with builder above)

zotero-report-meta-prefs-memory = AI Memory Store & Self-Evolving Templates
zotero-report-meta-prefs-memory-desc = Records extraction history, user corrections, and distilled rules in a companion SQLite database (report-meta.sqlite) and mirrors Markdown/JSON files. AI generates structural template proposals for your one-click approval and rollback.
zotero-report-meta-prefs-memory-enabled = Enable memory tracking & learned-rule prompt injection
zotero-report-meta-prefs-reuse-unchanged = With memory enabled, skip completed reports when the PDF and extraction settings are unchanged. Use the context menu to rerun local rules or force a new model request.
zotero-report-meta-prefs-memory-auto-mirror = Auto-sync Markdown & templates.json mirror after changes
zotero-report-meta-prefs-memory-export-dir = Optional custom export directory (e.g. Obsidian vault path)
zotero-report-meta-prefs-memory-topk = Learned memory rules injected per extraction (Top-K)
zotero-report-meta-prefs-run-reflection = Analyze Memory & Propose Updates
zotero-report-meta-prefs-export-mirror = Export Markdown/JSON Mirror Now
zotero-report-meta-prefs-refresh-proposals = Refresh Pending Proposals
zotero-report-meta-prefs-proposals-header = Pending Template Evolution Proposals (Approve to activate)

# Item & Collection Menus
zotero-report-meta-menu-root =
    .label = Report Metadata
zotero-report-meta-menu-recognize-items =
    .label = Recognize Report Metadata
zotero-report-meta-menu-force-recognize-items =
    .label = Force Recognize as Report (VLM / Re-extract)
zotero-report-meta-menu-recognize-as-category =
    .label = Recognize as Category
zotero-report-meta-menu-recognize-collection =
    .label = Recognize Reports in Collection
zotero-report-meta-menu-recognize-collection-recursive =
    .label = Recognize Reports in Collection (Include Subcollections)
zotero-report-meta-menu-recognize-collection-unprocessed =
    .label = Recognize Unprocessed PDFs Only
zotero-report-meta-menu-normalize-items =
    .label = Normalize Entities & Tags
zotero-report-meta-menu-rename-attachments =
    .label = Preview and Apply Title and PDF Naming Rules…
zotero-report-meta-menu-replay =
    .label = Preview and Reapply Rules from Extraction History…
zotero-report-meta-menu-undo-naming =
    .label = Undo Last Local Batch in This Library…

zotero-report-meta-preview-naming = Preview report and PDF names
zotero-report-meta-preview-replay = Preview fields from extraction history
zotero-report-meta-preview-undo = Undo last local batch in this library
zotero-report-meta-preview-summary = { $changed } pending, { $unchanged } unchanged, { $skipped } skipped, { $failed } failed
zotero-report-meta-preview-hint = Only checked items will change. No model requests. Zotero may add a suffix to duplicate filenames.
zotero-report-meta-preview-undo-hint = Review the last batch in this library. Later edits are skipped and existing files are never overwritten.
zotero-report-meta-preview-all = Select all
zotero-report-meta-preview-field = Field
zotero-report-meta-preview-before = Current
zotero-report-meta-preview-after = Proposed
zotero-report-meta-preview-tags = Tag changes
zotero-report-meta-preview-filename = PDF filename
zotero-report-meta-preview-attachmentTitle = Attachment title
zotero-report-meta-preview-selected = { $count } selected
zotero-report-meta-preview-apply = Apply selected
zotero-report-meta-preview-restore = Restore selected
zotero-report-meta-menu-mark-reviewed =
    .label = Mark as Reviewed
zotero-report-meta-menu-toggle-lock =
    .label = Toggle Metadata Lock

# Custom Item Tree Columns
zotero-report-meta-col-category = Report Category
zotero-report-meta-col-subtype = Subtype
zotero-report-meta-col-institution = Institution
zotero-report-meta-col-entity = Entity / Ticker
zotero-report-meta-col-rating-period = Rating / Period
zotero-report-meta-col-status = Recognition Status

# Right Item Pane Section
zotero-report-meta-pane-header = Report Metadata
zotero-report-meta-pane-locks = Protected fields
zotero-report-meta-pane-locks-hint = Checked fields remain editable by hand. Recognition, forced extraction and local rules preserve their values.
zotero-report-meta-pane-field-title = Title
zotero-report-meta-pane-field-shortTitle = Short title
zotero-report-meta-pane-field-date = Date
zotero-report-meta-pane-field-authors = Authors
zotero-report-meta-pane-field-abstractNote = Abstract
zotero-report-meta-pane-field-seriesTitle = Series title
zotero-report-meta-pane-field-reportNumber = Report number
zotero-report-meta-pane-field-category = Category
zotero-report-meta-pane-field-subtype = Subtype
zotero-report-meta-pane-field-institution = Institution
zotero-report-meta-pane-field-entity = Entity
zotero-report-meta-pane-field-ticker = Ticker
zotero-report-meta-pane-field-market = Market
zotero-report-meta-pane-field-sector = Sector
zotero-report-meta-pane-field-rating = Rating
zotero-report-meta-pane-field-target-price = Target Price
zotero-report-meta-pane-field-period = Period
zotero-report-meta-pane-field-analysts-certs = Analyst Certs
zotero-report-meta-pane-field-confidence = Confidence
zotero-report-meta-pane-field-method = Method
zotero-report-meta-pane-field-status = Status
zotero-report-meta-pane-btn-recognize = Re-extract with Model
zotero-report-meta-pane-btn-reextract-vlm = Re-extract (VLM)
zotero-report-meta-pane-btn-rename = Rename PDF
zotero-report-meta-pane-btn-review = Mark Reviewed
zotero-report-meta-pane-btn-lock = Lock
zotero-report-meta-pane-btn-unlock = Unlock
zotero-report-meta-pane-btn-reextract-category = Re-extract with Category
zotero-report-meta-pane-empty = No Report-* metadata recorded yet.
zotero-report-meta-info-category = Report Category
zotero-report-meta-info-highlights = Report Highlights

# Progress & Notifications
zotero-report-meta-progress-title = Report Metadata Recognition
zotero-report-meta-progress-replay = Reapply local rules
zotero-report-meta-progress-undo = Undo local changes
zotero-report-meta-progress-undo-empty = No local batch to undo in this library during this session.
zotero-report-meta-progress-naming = Report and PDF naming
zotero-report-meta-progress-naming-summary = Updated { $changed }, unchanged { $unchanged }, skipped { $skipped }, failed { $failed }
zotero-report-meta-progress-pause = Pause
zotero-report-meta-progress-resume = Resume
zotero-report-meta-progress-cancel = Cancel
zotero-report-meta-progress-scanning = Scanning collection items…
zotero-report-meta-progress-item = Recognizing “{ $title }” ({ $done }/{ $total })…
zotero-report-meta-progress-vlm-fallback = Falling back to VLM for “{ $title }”…
zotero-report-meta-progress-rate-limit = Rate limited — retrying “{ $title }” in { $seconds }s (attempt { $attempt })
zotero-report-meta-progress-complete = Recognition complete
zotero-report-meta-progress-cancelled = Recognition cancelled
zotero-report-meta-progress-summary = Succeeded: { $succeeded }, Needs Review: { $needsReview }, Skipped: { $skipped }, Failed: { $failed }
zotero-report-meta-progress-failed = Recognition failed: { $message }
