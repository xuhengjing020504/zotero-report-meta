import { parseTitleRules } from "../../core/normalizer/titleRules";
import {
  BUILT_IN_CATEGORY_FIELD_KEYS,
  isBuiltInCategory,
  parseCustomCategoryTemplates,
  PRESET_CUSTOM_TEMPLATES,
  resolveCategoryTemplates,
  sanitizeSlug,
} from "../../core/schema/categoryTemplates";
import type {
  CategoryFieldDefinition,
  CategoryNativeItemType,
  CategoryTemplate,
  PluginSettings,
  ProviderType,
  RecognitionMode,
  TemplateProposalRecord,
  TemplateVersionRecord,
} from "../../core/types";

export interface PrefsPaneCallbacks {
  getSettings: () => PluginSettings;
  updateSettings: (partial: Partial<PluginSettings>) => PluginSettings;
  onTestConnection: (settings: PluginSettings) => Promise<{ ok: boolean; message: string }>;
  onSyncSavedSearches?: (settings: PluginSettings) => Promise<{ created: number; updated: number; total: number }>;
  onRunReflection?: (settings: PluginSettings) => Promise<{
    notesUpserted: number;
    proposalsCreated: number;
    pendingProposals: TemplateProposalRecord[];
  }>;
  onExportMirror?: (settings: PluginSettings) => Promise<{ dirsWritten: string[]; filesWritten: number }>;
  onListProposals?: () => Promise<TemplateProposalRecord[]>;
  onApproveProposal?: (proposalId: number, settings: PluginSettings) => Promise<void>;
  onRejectProposal?: (proposalId: number, settings: PluginSettings) => Promise<void>;
  onGetTemplateHistory?: (templateId: string) => Promise<TemplateVersionRecord[]>;
  onRollbackTemplate?: (templateId: string, version: number, settings: PluginSettings) => Promise<CategoryTemplate | undefined>;
  onTemplateSaved?: (template: CategoryTemplate, settings: PluginSettings) => Promise<void>;
  preferencePanes?: {
    register(options: _ZoteroTypes._PreferencePaneOption): Promise<string>;
    unregister(id: string): void;
  };
  prefsHost?: Record<string, unknown>;
}

const PANE_ID = "zotero-report-meta-prefs";
const FRAGMENT_ID = "zotero-report-meta-preferences";

const STRING_FIELDS = [
  ["excludedCollectionKeys", "#zrm-pref-excluded-collections"],
  ["forcedCollectionKeys", "#zrm-pref-forced-collections"],
  ["textBaseUrl", "#zrm-pref-text-base-url"],
  ["textModel", "#zrm-pref-text-model"],
  ["textApiKey", "#zrm-pref-text-api-key"],
  ["vlmBaseUrl", "#zrm-pref-vlm-base-url"],
  ["vlmModel", "#zrm-pref-vlm-model"],
  ["vlmApiKey", "#zrm-pref-vlm-api-key"],
  ["renameTemplate", "#zrm-pref-rename-template"],
  ["memoryCustomExportDir", "#zrm-pref-memory-export-dir"],
] as const;

const BOOLEAN_FIELDS = [
  ["autoEnabled", "#zrm-pref-auto-enabled"],
  ["vlmSameAsText", "#zrm-pref-vlm-same-as-text"],
  ["autoExtractAbstract", "#zrm-pref-auto-abstract"],
  ["autoNormalizeEntities", "#zrm-pref-auto-normalize"],
  ["autoTaggingEnabled", "#zrm-pref-auto-tags"],
  ["memoryEnabled", "#zrm-pref-memory-enabled"],
  ["reuseUnchanged", "#zrm-pref-reuse-unchanged"],
  ["memoryAutoMirrorEnabled", "#zrm-pref-memory-auto-mirror"],
] as const;

const NUMBER_FIELDS = [
  ["settleDelayMs", "#zrm-pref-settle-delay", { min: 0, integer: true }],
  ["confidenceThreshold", "#zrm-pref-confidence-threshold", { min: 0, max: 1, integer: false }],
  ["renameMaxLength", "#zrm-pref-rename-max-length", { min: 20, max: 240, integer: true }],
  ["maxConcurrency", "#zrm-pref-max-concurrency", { min: 1, max: 10, integer: true }],
  ["requestIntervalMs", "#zrm-pref-request-interval", { min: 0, integer: true }],
  ["memoryInjectTopK", "#zrm-pref-memory-topk", { min: 0, max: 30, integer: true }],
] as const;

const JSON_FIELDS = [
  ["customInstitutionAliasesJson", "#zrm-pref-custom-institutions"],
  ["customSectorAliasesJson", "#zrm-pref-custom-sectors"],
] as const;

type PrefsHost = typeof Zotero & {
  ZoteroReportMetaPrefsPane?: Pick<PrefsPaneController, "bindWindow">;
};

interface PaneBinding {
  root: Element;
  dispose: () => void;
}

function validateAliasJson(raw: string): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, normalized: "{}" };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { valid: false, error: "Expected a JSON object mapping aliases to canonical names." };
    }
    return { valid: true, normalized: raw };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export class PrefsPaneController {
  private readonly bindings = new Map<Window, PaneBinding>();
  private paneId?: string;
  private registration?: Promise<string>;
  private registrationWanted = false;
  private testBusy = false;

  constructor(private readonly callbacks: PrefsPaneCallbacks) {}

  async register(pluginID: string, rootURI?: string): Promise<string> {
    this.registrationWanted = true;
    if (this.paneId) return this.paneId;

    const host: PrefsHost | undefined = (this.callbacks.prefsHost as PrefsHost | undefined)
      ?? (typeof Zotero !== "undefined" ? Zotero : undefined);
    const prefPanes = this.callbacks.preferencePanes ?? host?.PreferencePanes;
    if (!prefPanes) {
      throw new Error("PreferencePanes API is unavailable");
    }
    this.registration ??= prefPanes.register({
      pluginID,
      id: PANE_ID,
      src: rootURI ? `${rootURI.replace(/\/?$/, "/")}prefs.xhtml` : "prefs.xhtml",
      label: "Report Metadata",
    }).then(paneId => {
      if (this.registrationWanted) {
        this.paneId = paneId;
        // Zotero loads the fragment in its preferences window outside the add-on sandbox.
        if (host) host.ZoteroReportMetaPrefsPane = this;
      } else {
        prefPanes.unregister(paneId);
      }
      return paneId;
    }).finally(() => {
      this.registration = undefined;
    });
    return this.registration;
  }

  bindWindow(win: Window): void {
    const root = win.document.getElementById(FRAGMENT_ID);
    if (!root) return;
    const previous = this.bindings.get(win);
    if (previous?.root === root) return;
    previous?.dispose();

    const removeListeners: Array<() => void> = [];
    const listen = (target: EventTarget, type: string, listener: EventListener, capture = false) => {
      const options = { capture };
      target.addEventListener(type, listener, options);
      removeListeners.push(() => target.removeEventListener(type, listener, options));
    };

    const bindSetting = <K extends keyof PluginSettings>(
      field: Element,
      key: K,
      read: () => PluginSettings[K] | undefined,
      write: (value: PluginSettings[K]) => void,
    ) => {
      const syncFromSettings = () => {
        const value = this.callbacks.getSettings()[key];
        if (read() !== value) write(value);
      };
      const save = (event: Event) => {
        event.stopImmediatePropagation();
        const value = read();
        const current = this.callbacks.getSettings()[key];
        if (value === undefined) write(current);
        else if (value !== current) {
          const saved = this.callbacks.updateSettings({ [key]: value })[key];
          if (read() !== saved) write(saved);
        }
      };
      syncFromSettings();
      listen(field, "syncfrompreference", syncFromSettings);
      for (const eventName of ["input", "change", "command"]) {
        listen(field, eventName, save, true);
      }
    };

    for (const [key, selector] of STRING_FIELDS) {
      const input = root.querySelector<HTMLInputElement>(selector);
      if (input) {
        bindSetting(input, key, () => input.value, value => {
          input.value = value;
        });
      }
    }

    for (const [key, selector] of BOOLEAN_FIELDS) {
      const input = root.querySelector<HTMLInputElement>(selector);
      if (input) {
        bindSetting(input, key, () => input.checked, value => {
          input.checked = value;
        });
      }
    }

    for (const [key, selector, bounds] of NUMBER_FIELDS) {
      const input = root.querySelector<HTMLInputElement>(selector);
      if (input) {
        bindSetting(
          input,
          key,
          () => {
            if (input.value.trim() === "") return undefined;
            let parsed = Number(input.value);
            if (!Number.isFinite(parsed)) return undefined;
            if (bounds.integer) parsed = Math.round(parsed);
            if ("min" in bounds && parsed < bounds.min) parsed = bounds.min;
            if ("max" in bounds && typeof bounds.max === "number" && parsed > bounds.max) {
              parsed = bounds.max;
            }
            return parsed;
          },
          value => {
            input.value = String(value);
          },
        );
      }
    }

    const renameMode = root.querySelector<XULMenuListElement>("#zrm-pref-rename-mode");
    if (renameMode) {
      const custom = root.querySelector("#zrm-rename-template-settings");
      const showTemplate = () => {
        if (renameMode.value === "template") custom?.removeAttribute("hidden");
        else custom?.setAttribute("hidden", "true");
      };
      for (const eventName of ["input", "change", "command"]) {
        listen(renameMode, eventName, showTemplate, true);
      }
      bindSetting(renameMode, "renameMode", () => {
        const mode = renameMode.value;
        return mode === "zotero" || mode === "template" || mode === "off" ? mode : undefined;
      }, value => {
        renameMode.value = value;
        showTemplate();
      });
      showTemplate();
    }

    const titleRules = root.querySelector<HTMLTextAreaElement>("#zrm-pref-title-rules");
    if (titleRules) {
      const alert = root.querySelector<HTMLElement>("#zrm-title-rules-error");
      const detail = root.querySelector<HTMLElement>("#zrm-title-rules-detail");
      const validate = () => {
        const { error } = parseTitleRules(titleRules.value);
        titleRules.setCustomValidity(error ?? "");
        titleRules.setAttribute("aria-invalid", String(Boolean(error)));
        if (alert) alert.hidden = !error;
        if (detail) detail.textContent = error ?? "";
        return !error;
      };
      const syncRules = () => {
        titleRules.value = this.callbacks.getSettings().titleRulesJson;
        validate();
      };
      syncRules();
      listen(titleRules, "syncfrompreference", syncRules);
      for (const eventName of ["input", "change", "command"]) {
        listen(titleRules, eventName, event => {
          event.stopImmediatePropagation();
          // Keep incomplete edits visible without replacing the last working rules.
          if (event.type === "input" && !titleRules.value.trim()) return;
          if (!validate()) return;
          const raw = titleRules.value.trim() ? titleRules.value : "[]";
          if (raw !== this.callbacks.getSettings().titleRulesJson) {
            this.callbacks.updateSettings({ titleRulesJson: raw });
          }
        }, true);
      }
    }

    const recognitionMode = root.querySelector<XULMenuListElement>("#zrm-pref-recognition-mode");
    if (recognitionMode) {
      bindSetting(
        recognitionMode,
        "recognitionMode",
        () => {
          const value = recognitionMode.value;
          return value === "text-first-vlm-fallback"
            || value === "multimodal-always"
            || value === "text-only"
            ? (value as RecognitionMode)
            : undefined;
        },
        value => {
          recognitionMode.value = value;
        },
      );
    }

    const bindProviderType = (selector: string, key: "textProviderType" | "vlmProviderType") => {
      const menuList = root.querySelector<XULMenuListElement>(selector);
      if (!menuList) return;
      bindSetting(
        menuList,
        key,
        () => {
          const value = menuList.value;
          return value === "openai-compatible" || value === "gemini"
            ? (value as ProviderType)
            : undefined;
        },
        value => {
          menuList.value = value;
        },
      );
    };
    bindProviderType("#zrm-pref-text-provider-type", "textProviderType");
    bindProviderType("#zrm-pref-vlm-provider-type", "vlmProviderType");

    for (const [key, selector] of JSON_FIELDS) {
      const textarea = root.querySelector<HTMLTextAreaElement>(selector);
      if (!textarea) continue;
      const applyValidity = (raw: string): boolean => {
        const result = validateAliasJson(raw);
        if (result.valid) {
          textarea.setCustomValidity?.("");
          textarea.removeAttribute("aria-invalid");
          textarea.style.outline = "";
        } else {
          textarea.setCustomValidity?.(result.error ?? "Invalid JSON");
          textarea.setAttribute("aria-invalid", "true");
          textarea.style.outline = "2px solid #d93025";
        }
        return result.valid;
      };
      bindSetting(
        textarea,
        key,
        () => {
          const valid = applyValidity(textarea.value);
          return valid ? (textarea.value.trim() || "{}") : undefined;
        },
        value => {
          textarea.value = value;
          applyValidity(value);
        },
      );
    }

    const vlmSameCheckbox = root.querySelector<HTMLInputElement>("#zrm-pref-vlm-same-as-text");
    const vlmControls = [
      root.querySelector<HTMLInputElement | XULMenuListElement>("#zrm-pref-vlm-provider-type"),
      root.querySelector<HTMLInputElement>("#zrm-pref-vlm-base-url"),
      root.querySelector<HTMLInputElement>("#zrm-pref-vlm-model"),
      root.querySelector<HTMLInputElement>("#zrm-pref-vlm-api-key"),
    ];
    const syncVlmDisabled = () => {
      const sameAsText = vlmSameCheckbox ? vlmSameCheckbox.checked : this.callbacks.getSettings().vlmSameAsText;
      for (const control of vlmControls) {
        if (!control) continue;
        if ("disabled" in control) {
          control.disabled = sameAsText;
        }
        if (sameAsText) control.setAttribute("disabled", "true");
        else control.removeAttribute("disabled");
      }
    };
    syncVlmDisabled();
    if (vlmSameCheckbox) {
      listen(vlmSameCheckbox, "change", syncVlmDisabled);
      listen(vlmSameCheckbox, "input", syncVlmDisabled);
    }

    const statusSpan = root.querySelector<HTMLElement>("#zrm-connection-status");
    const testBtn = root.querySelector<HTMLButtonElement>("#zrm-btn-test-connection");
    const setStatus = (state: "idle" | "testing" | "ok" | "failed", message?: string) => {
      if (!statusSpan) return;
      statusSpan.setAttribute("data-l10n-id", `zotero-report-meta-conn-${state}`);
      if (message !== undefined) {
        statusSpan.setAttribute("data-l10n-args", JSON.stringify({ message }));
        statusSpan.textContent = message;
      } else {
        statusSpan.removeAttribute("data-l10n-args");
      }
    };

    if (testBtn) {
      listen(testBtn, "click", () => {
        if (this.testBusy) return;
        this.testBusy = true;
        testBtn.disabled = true;
        setStatus("testing");
        void this.callbacks.onTestConnection(this.callbacks.getSettings())
          .then(result => {
            if (!this.bindings.has(win)) return;
            setStatus(result.ok ? "ok" : "failed", result.message);
          })
          .catch(error => {
            if (!this.bindings.has(win)) return;
            setStatus("failed", error instanceof Error ? error.message : String(error));
          })
          .finally(() => {
            this.testBusy = false;
            if (this.bindings.has(win)) {
              testBtn.disabled = false;
            }
          });
      });
    }

    this.bindCategoryTemplateBuilder(win, root, listen);
    this.bindMemoryEvolutionControls(win, root, listen);

    const dispose = () => {
      for (const remove of removeListeners) remove();
      this.bindings.delete(win);
    };
    listen(root, "unload", dispose);
    listen(win, "unload", dispose);
    this.bindings.set(win, { root, dispose });
  }

  unregister(): void {
    this.registrationWanted = false;
    for (const binding of this.bindings.values()) binding.dispose();
    this.bindings.clear();

    const host: PrefsHost | undefined = (this.callbacks.prefsHost as PrefsHost | undefined)
      ?? (typeof Zotero !== "undefined" ? Zotero : undefined);
    const prefPanes = this.callbacks.preferencePanes ?? host?.PreferencePanes;
    if (host && host.ZoteroReportMetaPrefsPane === this) delete host.ZoteroReportMetaPrefsPane;
    if (this.paneId) {
      const paneId = this.paneId;
      this.paneId = undefined;
      prefPanes?.unregister(paneId);
    }
  }

  private bindCategoryTemplateBuilder(
    win: Window,
    root: Element,
    listen: (target: EventTarget, type: string, listener: EventListener, capture?: boolean) => void,
  ): void {
    const doc = win.document;
    const jsonTextarea = root.querySelector<HTMLTextAreaElement>("#zrm-pref-custom-categories");
    if (!jsonTextarea) return;

    const templateSelect = root.querySelector<HTMLSelectElement>("#zrm-template-select");
    const idInput = root.querySelector<HTMLInputElement>("#zrm-tpl-id");
    const labelInput = root.querySelector<HTMLInputElement>("#zrm-tpl-label");
    const tagPrefixInput = root.querySelector<HTMLInputElement>("#zrm-tpl-tag-prefix");
    const itemTypeSelect = root.querySelector<HTMLSelectElement>("#zrm-tpl-item-type");
    const descInput = root.querySelector<HTMLInputElement>("#zrm-tpl-description");
    const subtypesInput = root.querySelector<HTMLInputElement>("#zrm-tpl-subtypes");
    const fieldsContainer = root.querySelector<HTMLElement>("#zrm-tpl-fields-container");

    const btnPresetExpert = root.querySelector<HTMLButtonElement>("#zrm-btn-add-preset-expert");
    const btnPresetBp = root.querySelector<HTMLButtonElement>("#zrm-btn-add-preset-bp");
    const btnNewTemplate = root.querySelector<HTMLButtonElement>("#zrm-btn-new-template");
    const btnAddField = root.querySelector<HTMLButtonElement>("#zrm-btn-add-field");
    const btnSaveTemplate = root.querySelector<HTMLButtonElement>("#zrm-btn-save-template");
    const btnRollbackTemplate = root.querySelector<HTMLButtonElement>("#zrm-btn-rollback-template");
    const btnDeleteTemplate = root.querySelector<HTMLButtonElement>("#zrm-btn-delete-template");
    const versionStatus = root.querySelector<HTMLElement>("#zrm-tpl-version-status");
    const btnSyncSearches = root.querySelector<HTMLButtonElement>("#zrm-btn-sync-saved-searches");
    const searchStatus = root.querySelector<HTMLElement>("#zrm-saved-search-status");

    let currentFields: CategoryFieldDefinition[] = [];

    const applyJsonValidity = (raw: string): boolean => {
      const trimmed = raw.trim();
      if (!trimmed) {
        jsonTextarea.setCustomValidity?.("");
        jsonTextarea.removeAttribute("aria-invalid");
        jsonTextarea.style.outline = "";
        return true;
      }
      const result = parseCustomCategoryTemplates(trimmed);
      if (result.errors.length === 0) {
        jsonTextarea.setCustomValidity?.("");
        jsonTextarea.removeAttribute("aria-invalid");
        jsonTextarea.style.outline = "";
        return true;
      }
      jsonTextarea.setCustomValidity?.(result.errors.join("; "));
      jsonTextarea.setAttribute("aria-invalid", "true");
      jsonTextarea.style.outline = "2px solid #d93025";
      return false;
    };

    const renderFieldRows = () => {
      if (!fieldsContainer) return;
      fieldsContainer.textContent = "";
      currentFields.forEach((field, idx) => {
        const row = doc.createElement("div");
        row.style.display = "grid";
        row.style.gridTemplateColumns = "1fr 1fr 90px 1fr auto";
        row.style.gap = "4px";
        row.style.alignItems = "center";

        const keyInput = doc.createElement("input");
        keyInput.type = "text";
        keyInput.placeholder = "key (e.g. speaker)";
        keyInput.value = field.key;
        listen(keyInput, "input", () => {
          const val = keyInput.value.trim();
          field.key = BUILT_IN_CATEGORY_FIELD_KEYS.has(val) ? val : sanitizeSlug(val) || val;
          field.isCustom = !BUILT_IN_CATEGORY_FIELD_KEYS.has(field.key);
        });

        const fLabelInput = doc.createElement("input");
        fLabelInput.type = "text";
        fLabelInput.placeholder = "显示名";
        fLabelInput.value = field.label;
        listen(fLabelInput, "input", () => {
          field.label = fLabelInput.value;
        });

        const typeSelect = doc.createElement("select");
        for (const t of ["text", "select", "number", "date"] as const) {
          const opt = doc.createElement("option");
          opt.value = t;
          opt.textContent = t;
          typeSelect.append(opt);
        }
        typeSelect.value = field.type;
        listen(typeSelect, "change", () => {
          field.type = typeSelect.value as CategoryFieldDefinition["type"];
        });

        const optionsInput = doc.createElement("input");
        optionsInput.type = "text";
        optionsInput.placeholder = "选项(逗号)或提取说明";
        optionsInput.value = field.options?.length
          ? field.options.join(", ")
          : (field.description ?? "");
        listen(optionsInput, "input", () => {
          const raw = optionsInput.value.trim();
          if (field.type === "select") {
            field.options = raw.split(/[,，]+/).map(s => s.trim()).filter(Boolean);
          } else {
            field.description = raw || undefined;
          }
        });

        const removeBtn = doc.createElement("button");
        removeBtn.type = "button";
        removeBtn.textContent = "×";
        listen(removeBtn, "click", () => {
          currentFields.splice(idx, 1);
          renderFieldRows();
        });

        row.append(keyInput, fLabelInput, typeSelect, optionsInput, removeBtn);
        fieldsContainer.append(row);
      });
    };

    const loadTemplateIntoForm = (tpl: CategoryTemplate | undefined) => {
      if (!tpl) return;
      if (idInput) idInput.value = tpl.id;
      if (labelInput) labelInput.value = tpl.label;
      if (tagPrefixInput) tagPrefixInput.value = tpl.tagPrefix;
      if (itemTypeSelect) itemTypeSelect.value = tpl.zoteroItemType ?? "report";
      if (descInput) descInput.value = tpl.description;
      if (subtypesInput) subtypesInput.value = tpl.subtypes.join(", ");
      currentFields = tpl.fields.map(f => ({
        ...f,
        ...(f.options ? { options: [...f.options] } : {}),
      }));
      renderFieldRows();
      if (btnDeleteTemplate) {
        const customIds = new Set(
          parseCustomCategoryTemplates(jsonTextarea.value).templates.map(t => t.id),
        );
        btnDeleteTemplate.disabled = !customIds.has(tpl.id) || isBuiltInCategory(tpl.id);
      }
      if (this.callbacks.onGetTemplateHistory && (btnRollbackTemplate || versionStatus)) {
        void this.callbacks.onGetTemplateHistory(tpl.id).then(history => {
          if (!this.bindings.has(win)) return;
          if (versionStatus) {
            const active = history.find(v => v.isActive) ?? history[0];
            versionStatus.textContent = history.length > 0
              ? `当前模板版本：v${active?.version ?? 1}（共 ${history.length} 个历史版本）`
              : "当前模板尚未产生历史变更记录";
          }
          if (btnRollbackTemplate) {
            btnRollbackTemplate.disabled = history.length < 2;
          }
        }).catch(() => undefined);
      }
    };

    const refreshTemplateSelector = (selectedId?: string) => {
      const templates = resolveCategoryTemplates(jsonTextarea.value);
      if (templateSelect) {
        const prev = selectedId ?? templateSelect.value;
        templateSelect.textContent = "";
        for (const tpl of templates) {
          const opt = doc.createElement("option");
          opt.value = tpl.id;
          opt.textContent = tpl.builtIn ? `${tpl.label} (${tpl.id})` : `★ ${tpl.label} (${tpl.id})`;
          templateSelect.append(opt);
        }
        const targetId = templates.some(t => t.id === prev) ? prev : templates[0]?.id;
        if (targetId) {
          templateSelect.value = targetId;
          loadTemplateIntoForm(templates.find(t => t.id === targetId));
        }
      }
    };

    const persistCustomTemplates = (list: CategoryTemplate[], selectId?: string) => {
      const formatted = JSON.stringify(list, null, 2);
      jsonTextarea.value = formatted;
      applyJsonValidity(formatted);
      this.callbacks.updateSettings({ customCategoryTemplatesJson: formatted });
      refreshTemplateSelector(selectId);
    };

    const syncFromSettings = () => {
      const raw = this.callbacks.getSettings().customCategoryTemplatesJson;
      if (jsonTextarea.value !== raw) {
        jsonTextarea.value = raw;
      }
      applyJsonValidity(raw);
      refreshTemplateSelector();
    };

    syncFromSettings();
    listen(jsonTextarea, "syncfrompreference", syncFromSettings);
    for (const ev of ["input", "change", "command"]) {
      listen(jsonTextarea, ev, event => {
        event.stopImmediatePropagation();
        const valid = applyJsonValidity(jsonTextarea.value);
        if (valid) {
          const normalized = jsonTextarea.value.trim() || "[]";
          this.callbacks.updateSettings({ customCategoryTemplatesJson: normalized });
          refreshTemplateSelector();
        }
      }, true);
    }

    if (templateSelect) {
      listen(templateSelect, "change", () => {
        const templates = resolveCategoryTemplates(jsonTextarea.value);
        loadTemplateIntoForm(templates.find(t => t.id === templateSelect.value));
      });
    }

    if (btnAddField) {
      listen(btnAddField, "click", () => {
        currentFields.push({
          key: `field_${currentFields.length + 1}`,
          label: "自定义字段",
          type: "text",
          isCustom: true,
        });
        renderFieldRows();
      });
    }

    if (btnNewTemplate) {
      listen(btnNewTemplate, "click", () => {
        const blank: CategoryTemplate = {
          id: "custom_report",
          label: "自定义研报",
          tagPrefix: "研报/自定义",
          description: "Custom research report category",
          subtypes: ["general"],
          zoteroItemType: "report",
          fields: [
            { key: "entity", label: "标的/主体", type: "text" },
            { key: "sector", label: "所属行业", type: "text" },
          ],
        };
        loadTemplateIntoForm(blank);
        if (btnDeleteTemplate) btnDeleteTemplate.disabled = true;
      });
    }

    const importPreset = (presetId: string) => {
      const preset = PRESET_CUSTOM_TEMPLATES.find(p => p.id === presetId);
      if (!preset) return;
      const { templates: existing } = parseCustomCategoryTemplates(jsonTextarea.value);
      const next = existing.filter(t => t.id !== preset.id);
      next.push(preset);
      persistCustomTemplates(next, preset.id);
    };

    if (btnPresetExpert) {
      listen(btnPresetExpert, "click", () => importPreset("expert_call"));
    }
    if (btnPresetBp) {
      listen(btnPresetBp, "click", () => importPreset("primary_bp"));
    }

    if (btnSaveTemplate) {
      listen(btnSaveTemplate, "click", () => {
        const id = sanitizeSlug(idInput?.value ?? "");
        const label = (labelInput?.value ?? "").trim();
        if (!id || !label) return;
        const subtypes = (subtypesInput?.value ?? "")
          .split(/[,，]+/)
          .map(s => sanitizeSlug(s))
          .filter(Boolean);
        const tpl: CategoryTemplate = {
          id,
          label,
          tagPrefix: (tagPrefixInput?.value ?? "").trim() || `研报/${label}`,
          description: (descInput?.value ?? "").trim() || label,
          subtypes: subtypes.length > 0 ? Array.from(new Set(subtypes)) : ["general"],
          zoteroItemType: (itemTypeSelect?.value as CategoryNativeItemType) || "report",
          fields: currentFields
            .map(field => ({
              ...field,
              key: BUILT_IN_CATEGORY_FIELD_KEYS.has(field.key)
                ? field.key
                : sanitizeSlug(field.key),
              label: field.label.trim() || field.key,
              isCustom: !BUILT_IN_CATEGORY_FIELD_KEYS.has(field.key),
            }))
            .filter(field => Boolean(field.key)),
        };

        const { templates: existing } = parseCustomCategoryTemplates(jsonTextarea.value);
        const next = existing.filter(t => t.id !== tpl.id);
        next.push(tpl);
        persistCustomTemplates(next, tpl.id);
        if (this.callbacks.onTemplateSaved) {
          void this.callbacks.onTemplateSaved(tpl, this.callbacks.getSettings())
            .then(() => loadTemplateIntoForm(tpl))
            .catch(() => undefined);
        }
      });
    }

    if (btnRollbackTemplate && this.callbacks.onRollbackTemplate && this.callbacks.onGetTemplateHistory) {
      listen(btnRollbackTemplate, "click", () => {
        const id = sanitizeSlug(idInput?.value ?? "");
        if (!id) return;
        btnRollbackTemplate.disabled = true;
        void this.callbacks.onGetTemplateHistory!(id)
          .then(async history => {
            const current = history.find(v => v.isActive) ?? history[0];
            const prev = history.find(v => current ? v.version < current.version : false) ?? history[1];
            if (!prev) return;
            const restored = await this.callbacks.onRollbackTemplate!(id, prev.version, this.callbacks.getSettings());
            if (restored && this.bindings.has(win)) {
              const raw = this.callbacks.getSettings().customCategoryTemplatesJson;
              jsonTextarea.value = raw;
              applyJsonValidity(raw);
              refreshTemplateSelector(restored.id);
            }
          })
          .finally(() => {
            if (this.bindings.has(win)) {
              btnRollbackTemplate.disabled = false;
            }
          });
      });
    }

    if (btnDeleteTemplate) {
      listen(btnDeleteTemplate, "click", () => {
        const id = sanitizeSlug(idInput?.value ?? "");
        if (!id || isBuiltInCategory(id)) return;
        const { templates: existing } = parseCustomCategoryTemplates(jsonTextarea.value);
        const next = existing.filter(t => t.id !== id);
        persistCustomTemplates(next);
      });
    }

    if (btnSyncSearches && this.callbacks.onSyncSavedSearches) {
      listen(btnSyncSearches, "click", () => {
        btnSyncSearches.disabled = true;
        void this.callbacks.onSyncSavedSearches!(this.callbacks.getSettings())
          .then(res => {
            if (searchStatus && this.bindings.has(win)) {
              searchStatus.textContent = `已同步 ${res.total} 个视图（新增 ${res.created}，更新 ${res.updated}）`;
            }
          })
          .catch(error => {
            if (searchStatus && this.bindings.has(win)) {
              searchStatus.textContent = error instanceof Error ? error.message : String(error);
            }
          })
          .finally(() => {
            if (this.bindings.has(win)) {
              btnSyncSearches.disabled = false;
            }
          });
      });
    }
  }

  private bindMemoryEvolutionControls(
    win: Window,
    root: Element,
    listen: (target: EventTarget, type: string, listener: EventListener, capture?: boolean) => void,
  ): void {
    const doc = win.document;
    const btnReflection = root.querySelector<HTMLButtonElement>("#zrm-btn-run-reflection");
    const btnExportMirror = root.querySelector<HTMLButtonElement>("#zrm-btn-export-mirror");
    const btnRefreshProposals = root.querySelector<HTMLButtonElement>("#zrm-btn-refresh-proposals");
    const memoryStatus = root.querySelector<HTMLElement>("#zrm-memory-status");
    const proposalsContainer = root.querySelector<HTMLElement>("#zrm-proposals-container");
    const customCatTextarea = root.querySelector<HTMLTextAreaElement>("#zrm-pref-custom-categories");

    const renderProposals = (proposals: TemplateProposalRecord[]) => {
      if (!proposalsContainer) return;
      proposalsContainer.textContent = "";
      if (proposals.length === 0) {
        const empty = doc.createElement("span");
        empty.style.fontSize = "12px";
        empty.style.opacity = "0.75";
        empty.textContent = "暂无待审批提案。点击“分析记忆并生成模板提案”后将在此列出。";
        proposalsContainer.append(empty);
        return;
      }

      for (const p of proposals) {
        const card = doc.createElement("div");
        card.style.padding = "6px 8px";
        card.style.border = "1px solid rgba(128,128,128,0.28)";
        card.style.borderRadius = "4px";
        card.style.display = "flex";
        card.style.flexDirection = "column";
        card.style.gap = "4px";

        const header = doc.createElement("div");
        header.style.display = "flex";
        header.style.alignItems = "center";
        header.style.gap = "6px";

        const titleEl = doc.createElement("strong");
        titleEl.textContent = `[${p.kind}] ${p.title} (证据 ${p.evidenceCount})`;
        titleEl.style.flex = "1";

        const approveBtn = doc.createElement("button");
        approveBtn.type = "button";
        approveBtn.textContent = "批准生效";
        listen(approveBtn, "click", () => {
          if (!p.id || !this.callbacks.onApproveProposal) return;
          approveBtn.disabled = true;
          void this.callbacks.onApproveProposal(p.id, this.callbacks.getSettings())
            .then(() => {
              if (!this.bindings.has(win)) return;
              if (customCatTextarea) {
                customCatTextarea.value = this.callbacks.getSettings().customCategoryTemplatesJson;
                customCatTextarea.dispatchEvent(new Event("syncfrompreference"));
              }
              if (memoryStatus) memoryStatus.textContent = `已批准并更新模板：${p.title}`;
              return refreshProposals();
            })
            .catch(err => {
              if (memoryStatus && this.bindings.has(win)) {
                memoryStatus.textContent = err instanceof Error ? err.message : String(err);
              }
            });
        });

        const rejectBtn = doc.createElement("button");
        rejectBtn.type = "button";
        rejectBtn.textContent = "拒绝";
        listen(rejectBtn, "click", () => {
          if (!p.id || !this.callbacks.onRejectProposal) return;
          rejectBtn.disabled = true;
          void this.callbacks.onRejectProposal(p.id, this.callbacks.getSettings())
            .then(() => {
              if (memoryStatus && this.bindings.has(win)) {
                memoryStatus.textContent = `已拒绝：${p.title}`;
              }
              return refreshProposals();
            })
            .catch(err => {
              if (memoryStatus && this.bindings.has(win)) {
                memoryStatus.textContent = err instanceof Error ? err.message : String(err);
              }
            });
        });

        header.append(titleEl, approveBtn, rejectBtn);

        const rationaleEl = doc.createElement("span");
        rationaleEl.style.fontSize = "12px";
        rationaleEl.style.opacity = "0.85";
        rationaleEl.textContent = p.rationale;

        card.append(header, rationaleEl);
        proposalsContainer.append(card);
      }
    };

    const refreshProposals = async () => {
      if (!this.callbacks.onListProposals) return;
      const pending = await this.callbacks.onListProposals();
      if (this.bindings.has(win)) {
        renderProposals(pending);
      }
    };

    void refreshProposals().catch(() => undefined);

    if (btnRefreshProposals) {
      listen(btnRefreshProposals, "click", () => {
        void refreshProposals();
      });
    }

    if (btnReflection && this.callbacks.onRunReflection) {
      listen(btnReflection, "click", () => {
        btnReflection.disabled = true;
        if (memoryStatus) memoryStatus.textContent = "正在分析历史抽取与人工纠偏…";
        void this.callbacks.onRunReflection!(this.callbacks.getSettings())
          .then(res => {
            if (!this.bindings.has(win)) return;
            if (memoryStatus) {
              memoryStatus.textContent = `分析完成：沉淀 ${res.notesUpserted} 条规则，生成 ${res.proposalsCreated} 条提案`;
            }
            renderProposals(res.pendingProposals);
          })
          .catch(err => {
            if (memoryStatus && this.bindings.has(win)) {
              memoryStatus.textContent = err instanceof Error ? err.message : String(err);
            }
          })
          .finally(() => {
            if (this.bindings.has(win)) btnReflection.disabled = false;
          });
      });
    }

    if (btnExportMirror && this.callbacks.onExportMirror) {
      listen(btnExportMirror, "click", () => {
        btnExportMirror.disabled = true;
        void this.callbacks.onExportMirror!(this.callbacks.getSettings())
          .then(res => {
            if (memoryStatus && this.bindings.has(win)) {
              memoryStatus.textContent = res.dirsWritten.length > 0
                ? `已导出 ${res.filesWritten} 个文件至：${res.dirsWritten.join(" ; ")}`
                : "未找到可用导出目录";
            }
          })
          .catch(err => {
            if (memoryStatus && this.bindings.has(win)) {
              memoryStatus.textContent = err instanceof Error ? err.message : String(err);
            }
          })
          .finally(() => {
            if (this.bindings.has(win)) btnExportMirror.disabled = false;
          });
      });
    }
  }
}
