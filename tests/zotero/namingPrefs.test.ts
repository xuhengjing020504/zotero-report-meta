import { describe, expect, test, vi } from "vitest";
import { DEFAULT_TITLE_RULES_JSON } from "../../src/core/normalizer/titleRules";
import { PREFS_PREFIX, ZoteroPrefsStore } from "../../src/zotero/storage/prefs";
import { PrefsPaneController } from "../../src/zotero/ui/prefsPane";

function makePrefs() {
  const data = new Map<string, unknown>();
  const prefs = new ZoteroPrefsStore({
    get: key => data.get(key),
    set: (key, value) => data.set(key, value),
    clear: key => data.delete(key),
  });
  return { prefs, data };
}

describe("naming preferences", () => {
  test("preserves legacy choices until the user picks a new mode or resets", () => {
    const { data, prefs } = makePrefs();
    expect(prefs.getSettings().renameMode).toBe("zotero");
    data.set(`${PREFS_PREFIX}.autoRenameEnabled`, true);
    expect(prefs.getSettings().renameMode).toBe("template");
    data.set(`${PREFS_PREFIX}.autoRenameEnabled`, false);
    expect(prefs.getSettings().renameMode).toBe("off");
    expect(prefs.updateSettings({ renameMode: "zotero" }).renameMode).toBe("zotero");
    prefs.resetDefaults();
    expect(data.size).toBe(0);
    expect(prefs.getSettings().titleRulesJson).toBe(DEFAULT_TITLE_RULES_JSON);
  });

  test("keeps invalid edits visible without saving them and toggles template controls", () => {
    const { prefs } = makePrefs();
    const rules = Object.assign(new EventTarget(), {
      value: "", setAttribute: vi.fn(), setCustomValidity: vi.fn(),
    });
    const alert = { hidden: true };
    const mode = Object.assign(new EventTarget(), { value: "" });
    const template = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
    const elements: Record<string, unknown> = {
      "#zrm-pref-title-rules": rules,
      "#zrm-title-rules-error": alert,
      "#zrm-pref-rename-mode": mode,
      "#zrm-rename-template-settings": template,
    };
    const root = Object.assign(new EventTarget(), { querySelector: (id: string) => elements[id] });
    const win = Object.assign(new EventTarget(), { document: { getElementById: () => root } });
    const pane = new PrefsPaneController({
      getSettings: () => prefs.getSettings(),
      updateSettings: patch => prefs.updateSettings(patch),
      onTestConnection: vi.fn(),
    });
    pane.bindWindow(win as unknown as Window);
    expect(mode.value).toBe("zotero");
    expect(template.setAttribute).toHaveBeenCalledWith("hidden", "true");
    mode.value = "template";
    mode.dispatchEvent(new Event("command"));
    expect(prefs.getSettings().renameMode).toBe("template");
    expect(template.removeAttribute).toHaveBeenCalledWith("hidden");
    expect(rules.value).toBe(DEFAULT_TITLE_RULES_JSON);
    rules.value = "[{";
    rules.dispatchEvent(new Event("input"));
    expect(alert.hidden).toBe(false);
    expect(rules.value).toBe("[{");
    expect(prefs.getSettings().titleRulesJson).toBe(DEFAULT_TITLE_RULES_JSON);
    rules.value = "[]";
    rules.dispatchEvent(new Event("input"));
    expect(alert.hidden).toBe(true);
    expect(prefs.getSettings().titleRulesJson).toBe("[]");
    pane.unregister();
  });
});
