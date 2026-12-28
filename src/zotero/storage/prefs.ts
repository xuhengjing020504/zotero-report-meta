import { DEFAULT_TITLE_RULES_JSON } from "../../core/normalizer/titleRules";
import {
  DEFAULT_RENAME_MAX_LENGTH,
  DEFAULT_RENAME_TEMPLATE,
  PREFS_PREFIX,
} from "../../core/types";
import type {
  PluginSettings,
  ProviderType,
  RecognitionMode,
  RenameMode,
} from "../../core/types";

export { PREFS_PREFIX };

export interface PrefsBackendLike {
  get(pref: string, global?: boolean): unknown;
  set(pref: string, value: string | boolean | number, global?: boolean): void;
  clear(pref: string, global?: boolean): void;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  autoEnabled: true,
  settleDelayMs: 3000,
  excludedCollectionKeys: "",
  forcedCollectionKeys: "",
  recognitionMode: "text-first-vlm-fallback",
  confidenceThreshold: 0.7,
  textProviderType: "openai-compatible",
  textBaseUrl: "",
  textModel: "",
  textApiKey: "",
  vlmSameAsText: true,
  vlmProviderType: "openai-compatible",
  vlmBaseUrl: "",
  vlmModel: "",
  vlmApiKey: "",
  autoExtractAbstract: true,
  autoNormalizeEntities: true,
  autoTaggingEnabled: true,
  titleRulesJson: DEFAULT_TITLE_RULES_JSON,
  renameMode: "zotero",
  renameTemplate: DEFAULT_RENAME_TEMPLATE,
  renameMaxLength: DEFAULT_RENAME_MAX_LENGTH,
  maxConcurrency: 2,
  requestIntervalMs: 500,
  customInstitutionAliasesJson: "{}",
  customSectorAliasesJson: "{}",
  customCategoryTemplatesJson: "[]",
  memoryEnabled: true,
  reuseUnchanged: true,
  memoryAutoMirrorEnabled: true,
  memoryCustomExportDir: "",
  memoryInjectTopK: 6,
};

type SettingKey = keyof PluginSettings;
const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

const RECOGNITION_MODES = new Set<RecognitionMode>([
  "text-first-vlm-fallback",
  "multimodal-always",
  "text-only",
]);

const PROVIDER_TYPES = new Set<ProviderType>(["openai-compatible", "gemini"]);

export function parseCollectionKeyList(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map(token => token.trim())
    .filter(Boolean);
}

export class ZoteroPrefsStore {
  constructor(private readonly prefs: PrefsBackendLike = Zotero.Prefs) {}

  getSettings(): PluginSettings {
    return {
      autoEnabled: this.getBoolean("autoEnabled"),
      settleDelayMs: this.getNumber("settleDelayMs", { min: 0, integer: true }),
      excludedCollectionKeys: this.getString("excludedCollectionKeys"),
      forcedCollectionKeys: this.getString("forcedCollectionKeys"),
      recognitionMode: this.getRecognitionMode(),
      confidenceThreshold: this.getNumber("confidenceThreshold", { min: 0, max: 1 }),
      textProviderType: this.getProviderType("textProviderType"),
      textBaseUrl: this.getString("textBaseUrl"),
      textModel: this.getString("textModel"),
      textApiKey: this.getString("textApiKey"),
      vlmSameAsText: this.getBoolean("vlmSameAsText"),
      vlmProviderType: this.getProviderType("vlmProviderType"),
      vlmBaseUrl: this.getString("vlmBaseUrl"),
      vlmModel: this.getString("vlmModel"),
      vlmApiKey: this.getString("vlmApiKey"),
      autoExtractAbstract: this.getBoolean("autoExtractAbstract"),
      autoNormalizeEntities: this.getBoolean("autoNormalizeEntities"),
      autoTaggingEnabled: this.getBoolean("autoTaggingEnabled"),
      titleRulesJson: this.getString("titleRulesJson"),
      renameMode: this.getRenameMode(),
      renameTemplate: this.getString("renameTemplate") || DEFAULT_SETTINGS.renameTemplate,
      renameMaxLength: this.getNumber("renameMaxLength", { min: 20, max: 240, integer: true }),
      maxConcurrency: this.getNumber("maxConcurrency", { min: 1, max: 10, integer: true }),
      requestIntervalMs: this.getNumber("requestIntervalMs", { min: 0, integer: true }),
      customInstitutionAliasesJson: this.getString("customInstitutionAliasesJson"),
      customSectorAliasesJson: this.getString("customSectorAliasesJson"),
      customCategoryTemplatesJson: this.getString("customCategoryTemplatesJson"),
      memoryEnabled: this.getBoolean("memoryEnabled"),
      reuseUnchanged: this.getBoolean("reuseUnchanged"),
      memoryAutoMirrorEnabled: this.getBoolean("memoryAutoMirrorEnabled"),
      memoryCustomExportDir: this.getString("memoryCustomExportDir"),
      memoryInjectTopK: this.getNumber("memoryInjectTopK", { min: 0, max: 30, integer: true }),
    };
  }

  updateSettings(partial: Partial<PluginSettings>): PluginSettings {
    for (const key of SETTING_KEYS) {
      const value = partial[key];
      if (value === undefined) continue;
      const prefKey = `${PREFS_PREFIX}.${key}`;
      try {
        this.prefs.set(prefKey, value, true);
      } catch {
        // Gecko integer prefs reject floats; store as string fallback if needed.
        this.prefs.set(prefKey, String(value), true);
      }
    }
    return this.getSettings();
  }

  resetDefaults(): void {
    for (const key of SETTING_KEYS) {
      this.prefs.clear(`${PREFS_PREFIX}.${key}`, true);
    }
    this.prefs.clear(`${PREFS_PREFIX}.autoRenameEnabled`, true);
  }

  private getRenameMode(): RenameMode {
    const mode = this.get("renameMode");
    if (mode === "zotero" || mode === "template" || mode === "off") return mode;
    // Preserve explicit choices from versions that only offered the plugin template.
    const legacy = this.prefs.get(`${PREFS_PREFIX}.autoRenameEnabled`, true);
    if (legacy === true || legacy === "true") return "template";
    if (legacy === false || legacy === "false") return "off";
    return DEFAULT_SETTINGS.renameMode;
  }

  private get(key: SettingKey): unknown {
    return this.prefs.get(`${PREFS_PREFIX}.${key}`, true);
  }

  private getString(
    key: { [K in SettingKey]: PluginSettings[K] extends string ? K : never }[SettingKey],
  ): string {
    const value = this.get(key);
    return typeof value === "string" ? value : DEFAULT_SETTINGS[key];
  }

  private getBoolean(
    key: { [K in SettingKey]: PluginSettings[K] extends boolean ? K : never }[SettingKey],
  ): boolean {
    const value = this.get(key);
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return DEFAULT_SETTINGS[key];
  }

  private getNumber(
    key: { [K in SettingKey]: PluginSettings[K] extends number ? K : never }[SettingKey],
    bounds: { min?: number; max?: number; integer?: boolean },
  ): number {
    const raw = this.get(key);
    let parsed: number;
    if (typeof raw === "number") {
      parsed = raw;
    } else if (typeof raw === "string" && raw.trim() !== "") {
      parsed = Number(raw.trim());
    } else {
      return DEFAULT_SETTINGS[key];
    }
    if (!Number.isFinite(parsed)) return DEFAULT_SETTINGS[key];
    if (bounds.integer) parsed = Math.round(parsed);
    if (bounds.min !== undefined && parsed < bounds.min) parsed = bounds.min;
    if (bounds.max !== undefined && parsed > bounds.max) parsed = bounds.max;
    return parsed;
  }

  private getRecognitionMode(): RecognitionMode {
    const raw = this.get("recognitionMode");
    return typeof raw === "string" && RECOGNITION_MODES.has(raw as RecognitionMode)
      ? (raw as RecognitionMode)
      : DEFAULT_SETTINGS.recognitionMode;
  }

  private getProviderType(key: "textProviderType" | "vlmProviderType"): ProviderType {
    const raw = this.get(key);
    return typeof raw === "string" && PROVIDER_TYPES.has(raw as ProviderType)
      ? (raw as ProviderType)
      : DEFAULT_SETTINGS[key];
  }
}
