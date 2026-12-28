import { describe, expect, test, vi } from "vitest";
import { InMemoryReportMemoryRepository } from "../../src/core/memory/inMemoryRepo";
import { createAddonRuntime } from "../../src/index";
import type { AddonHost } from "../../src/index";
import type { ProgressController } from "../../src/zotero/ui/progress";

function createMockHost() {
  const prefsMap = new Map<string, unknown>();
  const registeredMenus: string[] = [];
  const registeredColumns: string[] = [];
  const registeredSections: string[] = [];
  const registeredObservers: string[] = [];
  const registeredPanes: string[] = [];

  const host: AddonHost = {
    Collections: {
      get: vi.fn(() => false as const) as unknown as AddonHost["Collections"]["get"],
      getByLibraryAndKey: vi.fn(() => false as const),
    },
    Libraries: {
      getAll: vi.fn(() => []),
    },
    Items: {
      getAsync: vi.fn(async () => []),
    } as unknown as AddonHost["Items"],
    ItemTypes: {
      getID: vi.fn(() => 33),
    },
    MenuManager: {
      registerMenu: vi.fn(opts => {
        registeredMenus.push(opts.menuID);
        return opts.menuID;
      }),
      unregisterMenu: vi.fn(() => true),
    },
    ItemTreeManager: {
      registerColumn: vi.fn(opts => {
        registeredColumns.push(opts.dataKey);
        return `col-${opts.dataKey}`;
      }),
      unregisterColumn: vi.fn(() => true),
    },
    ItemPaneManager: {
      registerSection: vi.fn(opts => {
        registeredSections.push(opts.paneID);
        return opts.paneID;
      }),
      unregisterSection: vi.fn(() => true),
    },
    Notifier: {
      registerObserver: vi.fn((_ref, _types, id) => {
        const obsId = id ?? "obs-1";
        registeredObservers.push(obsId);
        return obsId;
      }),
      unregisterObserver: vi.fn(),
    },
    PreferencePanes: {
      register: vi.fn(async opts => {
        const id = opts.id ?? "pane-1";
        registeredPanes.push(id);
        return id;
      }),
      unregister: vi.fn(),
    },
    Prefs: {
      get: pref => prefsMap.get(pref),
      set: (pref, val) => {
        prefsMap.set(pref, val);
      },
      clear: pref => {
        prefsMap.delete(pref);
      },
    },
    getActiveZoteroPane: () => null,
    logError: vi.fn(),
  };

  return {
    host,
    registeredMenus,
    registeredColumns,
    registeredSections,
    registeredObservers,
    registeredPanes,
  };
}

describe("ZoteroReportMetaAddon lifecycle", () => {
  test("registers all modules on startup and tears down cleanly in order on shutdown/uninstall", async () => {
    const {
      host,
      registeredMenus,
      registeredColumns,
      registeredSections,
      registeredObservers,
      registeredPanes,
    } = createMockHost();

    const progress = {
      start: vi.fn(),
      updateProgress: vi.fn(),
      updateFromQueue: vi.fn(),
      showVlmFallback: vi.fn(),
      showRateLimitCountdown: vi.fn(),
      complete: vi.fn(),
      fail: vi.fn(),
      close: vi.fn(),
    } as unknown as ProgressController;

    const observedSignals: AbortSignal[] = [];
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.signal) observedSignals.push(init.signal);
      return new Response(JSON.stringify({ ok: true }));
    });

    const memoryRepo = new InMemoryReportMemoryRepository();
    const initSpy = vi.spyOn(memoryRepo, "initialize");
    const closeSpy = vi.spyOn(memoryRepo, "close");

    const addon = createAddonRuntime({ host, progress, fetchImpl, memoryRepo });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.0",
      rootURI: "chrome://zotero-report-meta/",
    });

    expect(initSpy).toHaveBeenCalledTimes(1);
    expect((await memoryRepo.getAllTemplateVersions()).length).toBeGreaterThanOrEqual(5);

    expect(registeredColumns).toEqual([
      "reportCategory",
      "reportInstitution",
      "reportSubtype",
      "reportSubject",
      "reportRatingPeriod",
    ]);
    expect(registeredSections).toEqual(["zotero-report-meta-section"]);
    expect(registeredMenus).toEqual([
      "zotero-report-meta-item-menu",
      "zotero-report-meta-collection-menu",
    ]);
    expect(registeredObservers).toEqual(["zotero-report-meta-watcher"]);
    expect(registeredPanes).toEqual(["zotero-report-meta-prefs"]);
    expect((host as unknown as { ZoteroReportMetaPrefsPane?: unknown }).ZoteroReportMetaPrefsPane).toBeDefined();

    // Main window unload closes progress without unregistering app-wide hooks
    addon.onMainWindowUnload({} as Window);
    expect(progress.close).toHaveBeenCalledTimes(1);
    expect(host.MenuManager.unregisterMenu).not.toHaveBeenCalled();

    // Shutdown unregisters everything idempotently
    await addon.onShutdown();
    await addon.onUninstall();

    expect(host.Notifier.unregisterObserver).toHaveBeenCalledTimes(1);
    expect(host.MenuManager.unregisterMenu).toHaveBeenCalledTimes(2);
    expect(host.ItemTreeManager.unregisterColumn).toHaveBeenCalledTimes(5);
    expect(host.ItemPaneManager.unregisterSection).toHaveBeenCalledTimes(1);
    expect(host.PreferencePanes.unregister).toHaveBeenCalledTimes(1);
    expect((host as unknown as { ZoteroReportMetaPrefsPane?: unknown }).ZoteroReportMetaPrefsPane).toBeUndefined();
    expect(progress.close).toHaveBeenCalledTimes(2);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  test("handles shutdown before startup gracefully", async () => {
    const { host } = createMockHost();
    const addon = createAddonRuntime({ host });
    await expect(addon.onShutdown()).resolves.toBeUndefined();
    expect(host.MenuManager.unregisterMenu).not.toHaveBeenCalled();
  });

  test("only closes progress when the last main window unloads (Zotero 11 multi-window)", async () => {
    const { host } = createMockHost();
    const progress = {
      start: vi.fn(),
      updateProgress: vi.fn(),
      updateFromQueue: vi.fn(),
      showVlmFallback: vi.fn(),
      showRateLimitCountdown: vi.fn(),
      complete: vi.fn(),
      fail: vi.fn(),
      close: vi.fn(),
    } as unknown as ProgressController;
    const memoryRepo = new InMemoryReportMemoryRepository();
    const addon = createAddonRuntime({ host, progress, memoryRepo });

    await addon.onStartup({
      id: "zotero-report-meta@zotero.local",
      version: "0.1.1",
      rootURI: "chrome://zotero-report-meta/",
    });

    const win1 = {} as Window;
    const win2 = {} as Window;
    addon.onMainWindowLoad(win1);
    addon.onMainWindowLoad(win2);

    // Closing the secondary window keeps active work and progress window alive.
    addon.onMainWindowUnload(win2);
    expect(progress.close).not.toHaveBeenCalled();

    // Closing the last window tears down the progress window.
    addon.onMainWindowUnload(win1);
    expect(progress.close).toHaveBeenCalledTimes(1);

    await addon.onShutdown();
  });
});
