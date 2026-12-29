import { InMemoryReportMemoryRepository } from "./core/memory/inMemoryRepo";
import { resolveCategoryTemplates } from "./core/schema/categoryTemplates";
import type { FetchLike, MemoryRepository } from "./core/types";
import { AutoWatcher } from "./zotero/autoWatcher";
import type { NotifierLike } from "./zotero/autoWatcher";
import { ReportItemWriter } from "./zotero/itemWriter";
import { RecognitionController } from "./zotero/recognitionController";
import type { RecognitionControllerDeps } from "./zotero/recognitionController";
import { syncCategorySavedSearches } from "./zotero/savedSearches";
import type { SavedSearchesDeps } from "./zotero/savedSearches";
import { ReportMetaDatabase } from "./zotero/storage/memoryDb";
import { MemoryMirrorWriter } from "./zotero/storage/memoryMirrorFs";
import { ZoteroPrefsStore } from "./zotero/storage/prefs";
import type { PrefsBackendLike } from "./zotero/storage/prefs";
import { ReportItemColumnsController } from "./zotero/ui/itemColumns";
import type { ItemTreeManagerLike } from "./zotero/ui/itemColumns";
import { ReportItemPaneSectionController } from "./zotero/ui/itemPaneSection";
import type { ItemPaneManagerLike } from "./zotero/ui/itemPaneSection";
import { ReportMenuController } from "./zotero/ui/menu";
import type { MenuCollectionRef, MenuManagerLike } from "./zotero/ui/menu";
import { PrefsPaneController } from "./zotero/ui/prefsPane";
import { ProgressController } from "./zotero/ui/progress";

export interface StartupData {
  id: string;
  version: string;
  rootURI: string;
}

export interface AddonHost {
  Collections: Pick<typeof Zotero.Collections, "get" | "getByLibraryAndKey">;
  Libraries: Pick<typeof Zotero.Libraries, "getAll">;
  Items: Pick<typeof Zotero.Items, "getAsync">;
  ItemTypes: Pick<typeof Zotero.ItemTypes, "getID">;
  MenuManager: MenuManagerLike;
  ItemTreeManager: ItemTreeManagerLike;
  ItemPaneManager: ItemPaneManagerLike;
  Notifier: NotifierLike;
  PreferencePanes: Pick<typeof Zotero.PreferencePanes, "register" | "unregister">;
  Prefs: PrefsBackendLike;
  getActiveZoteroPane: () => _ZoteroTypes.ZoteroPane | null;
  logError: (err: Error) => void;
}

export interface AddonRuntimeOptions
  extends Partial<
    Pick<
      RecognitionControllerDeps,
      "extractPdfData" | "renderPages" | "getItemsByIds" | "getItemById" | "getCollectionKeyById" | "reviewNaming"
    >
  > {
  host?: AddonHost;
  prefs?: ZoteroPrefsStore;
  progress?: ProgressController;
  itemWriter?: ReportItemWriter;
  createItem?: (itemType: string) => Zotero.Item;
  controller?: RecognitionController;
  autoWatcher?: AutoWatcher;
  menu?: ReportMenuController;
  columns?: ReportItemColumnsController;
  paneSection?: ReportItemPaneSectionController;
  prefsPane?: PrefsPaneController;
  savedSearchesDeps?: SavedSearchesDeps;
  memoryRepo?: MemoryRepository;
  mirrorWriter?: MemoryMirrorWriter;
  fetchImpl?: FetchLike;
}

interface AddonSession {
  lifetime: AbortController;
  prefs: ZoteroPrefsStore;
  memoryRepo: MemoryRepository;
  mirrorWriter: MemoryMirrorWriter;
  progress: ProgressController;
  itemWriter: ReportItemWriter;
  controller: RecognitionController;
  autoWatcher: AutoWatcher;
  menu: ReportMenuController;
  columns: ReportItemColumnsController;
  paneSection: ReportItemPaneSectionController;
  prefsPane: PrefsPaneController;
  logError: (err: Error) => void;
}

function getSelectedCollectionsFromPane(pane: _ZoteroTypes.ZoteroPane | null): MenuCollectionRef[] {
  if (!pane) return [];
  const paneAny = pane as unknown as {
    getSelectedCollections?: () => Array<Zotero.Collection | null | undefined>;
    getSelectedCollection?: () => Zotero.Collection | undefined;
  };
  const selection = typeof paneAny.getSelectedCollections === "function"
    ? paneAny.getSelectedCollections() ?? []
    : [paneAny.getSelectedCollection?.()];

  const byKey = new Map<string, MenuCollectionRef>();
  for (const col of selection) {
    if (col && !col.deleted && !byKey.has(col.key)) {
      byKey.set(col.key, { key: col.key, name: col.name });
    }
  }
  return [...byKey.values()];
}

export class ZoteroReportMetaAddon {
  private session?: AddonSession;
  private startupPromise?: Promise<void>;
  private shutdownPromise?: Promise<void>;
  private readonly openWindows = new Set<Window>();

  constructor(private readonly options: AddonRuntimeOptions = {}) {}

  onStartup(data: StartupData): Promise<void> {
    if (this.shutdownPromise) {
      return this.shutdownPromise.then(() => this.onStartup(data));
    }

    return (this.startupPromise ??= this.start(data).catch(async error => {
      if (!this.shutdownPromise) {
        await this.disposeSession();
        this.startupPromise = undefined;
      }
      throw error;
    }));
  }

  onMainWindowLoad(window: Window): void {
    // Menu, columns, item pane section, and preference pane registrations are application-wide.
    this.openWindows.add(window);
  }

  onMainWindowUnload(window: Window): void {
    // In Zotero 11+, multiple main windows can exist simultaneously.
    // Only stop active work and close the progress window when the last main window closes.
    const hadTrackedWindows = this.openWindows.size > 0;
    this.openWindows.delete(window);
    if (hadTrackedWindows && this.openWindows.size > 0) {
      return;
    }
    if (!hadTrackedWindows && typeof Zotero !== "undefined" && typeof Zotero.getMainWindows === "function") {
      const remaining = Zotero.getMainWindows().filter(win => win !== window);
      if (remaining.length > 0) {
        return;
      }
    }
    this.session?.controller.cancelActive();
    this.session?.progress.close();
  }

  onShutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    if (!this.startupPromise) return Promise.resolve();

    this.shutdownPromise = this.startupPromise
      .catch(() => undefined)
      .then(() => this.disposeSession())
      .finally(() => {
        this.startupPromise = undefined;
        this.shutdownPromise = undefined;
      });
    return this.shutdownPromise;
  }

  onUninstall(): Promise<void> {
    return this.onShutdown();
  }

  private async start(data: StartupData): Promise<void> {
    const session = (this.session = this.createSession(data.id));
    await session.memoryRepo.initialize();
    if (this.shutdownPromise) return;

    await this.seedInitialTemplateRegistry(session);
    if (this.shutdownPromise) return;

    session.columns.register();
    session.paneSection.register();
    session.menu.register();
    session.autoWatcher.register();
    await session.prefsPane.register(data.id, data.rootURI);
  }

  private async seedInitialTemplateRegistry(session: AddonSession): Promise<void> {
    try {
      const existing = await session.memoryRepo.getAllTemplateVersions();
      if (existing.length > 0) return;
      const templates = resolveCategoryTemplates(session.prefs.getSettings().customCategoryTemplatesJson);
      const now = new Date().toISOString();
      for (const tpl of templates) {
        await session.memoryRepo.saveTemplateVersion({
          templateId: tpl.id,
          schemaJson: JSON.stringify(tpl),
          source: tpl.builtIn ? "builtin" : "user",
          createdAt: now,
          activate: true,
        });
      }
    } catch (error) {
      session.logError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private createSession(pluginID: string): AddonSession {
    const { options } = this;
    const host: AddonHost = options.host ?? Zotero;
    const prefs = options.prefs ?? new ZoteroPrefsStore(host.Prefs);
    const memoryRepo: MemoryRepository = options.memoryRepo
      ?? (typeof Zotero !== "undefined" && typeof Zotero.DBConnection === "function"
        ? new ReportMetaDatabase()
        : new InMemoryReportMemoryRepository());
    const mirrorWriter = options.mirrorWriter ?? new MemoryMirrorWriter();
    const progress = options.progress ?? new ProgressController();

    const lifetime = new AbortController();
    const { signal } = lifetime;
    const signalType = signal.constructor as typeof AbortSignal;

    const fetcher: FetchLike = options.fetchImpl
      ?? (typeof globalThis.fetch === "function"
        ? (input, init) => globalThis.fetch(input, init)
        : async () => {
            throw new Error("fetch is unavailable");
          });
    const fetchImpl: FetchLike = (url, init) => {
      const requestSignal = init?.signal && typeof signalType.any === "function"
        ? signalType.any([signal, init.signal])
        : signal;
      requestSignal.throwIfAborted();
      return fetcher(url, { ...init, signal: requestSignal });
    };

    const itemWriter = options.itemWriter ?? new ReportItemWriter({
      createItem: options.createItem,
      getItemById: id => host.Items.getAsync(id),
      getItemTypeId: itemType => host.ItemTypes.getID(itemType),
      getReportItemTypeId: () => host.ItemTypes.getID("report"),
      getPreviousFilename: async key => {
        try {
          return (await memoryRepo.getLatestExtractionForItem(key))?.filename;
        } catch (error) {
          host.logError(error instanceof Error ? error : new Error(String(error)));
          return undefined;
        }
      },
      onUserCorrection: async correction => {
        const settings = prefs.getSettings();
        if (!settings.memoryEnabled) return;
        await memoryRepo.recordCorrection(correction);
        if (settings.memoryAutoMirrorEnabled) {
          await mirrorWriter.syncMirror(memoryRepo, settings);
        }
      },
    });

    const controller = options.controller ?? new RecognitionController({
      getSettings: () => prefs.getSettings(),
      itemWriter,
      progress,
      memoryRepo,
      mirrorWriter,
      fetchImpl,
      extractPdfData: options.extractPdfData,
      reviewNaming: options.reviewNaming,
      renderPages: options.renderPages,
      getItemsByIds: options.getItemsByIds ?? (ids => host.Items.getAsync(ids)),
      getItemById: options.getItemById ?? (id => host.Items.getAsync(id)),
      getCollectionKeyById: options.getCollectionKeyById ?? (collectionID => {
        const col = host.Collections.get(collectionID);
        return col && typeof col === "object" ? col.key : undefined;
      }),
      logError: error => host.logError(error),
    });

    const autoWatcher = options.autoWatcher ?? new AutoWatcher({
      getSettings: () => prefs.getSettings(),
      inFlightWrites: itemWriter.inFlightWrites,
      onReadyForRecognition: async attachment => {
        if (!signal.aborted) {
          await controller.recognizeItems([attachment], { silent: true });
        }
      },
      notifier: host.Notifier,
      getItemsByIds: options.getItemsByIds ?? (ids => host.Items.getAsync(ids)),
      getItemById: options.getItemById ?? (id => host.Items.getAsync(id)),
      getCollectionKeyById: options.getCollectionKeyById ?? (collectionID => {
        const col = host.Collections.get(collectionID);
        return col && typeof col === "object" ? col.key : undefined;
      }),
      logError: error => host.logError(error),
    });

    const resolveCollectionByKey = (key: string): Zotero.Collection | null => {
      const pane = host.getActiveZoteroPane();
      const paneAny = pane as unknown as {
        getSelectedCollections?: () => Array<Zotero.Collection | null | undefined>;
        getSelectedCollection?: () => Zotero.Collection | undefined;
      } | null;
      const selected = typeof paneAny?.getSelectedCollections === "function"
        ? paneAny.getSelectedCollections() ?? []
        : [paneAny?.getSelectedCollection?.()];
      const fromSelected = selected.find(col => col && !col.deleted && col.key === key);
      if (fromSelected) return fromSelected;

      for (const { libraryID } of host.Libraries.getAll()) {
        const col = host.Collections.getByLibraryAndKey(libraryID, key);
        if (col && !col.deleted) return col;
      }
      return null;
    };

    const getCategoryTemplates = () =>
      resolveCategoryTemplates(prefs.getSettings().customCategoryTemplatesJson);

    const menu = options.menu ?? new ReportMenuController({
      pluginID,
      menuManager: host.MenuManager,
      callbacks: {
        getSelectedItems: () => host.getActiveZoteroPane()?.getSelectedItems() ?? [],
        getSelectedCollections: () => getSelectedCollectionsFromPane(host.getActiveZoteroPane()),
        getCategoryTemplates,
        onRecognizeItems: async (items, menuOpts) => {
          if (!signal.aborted) {
            await controller.recognizeItems(items, {
              forceReport: Boolean(menuOpts?.forceVlm),
              forceVlm: Boolean(menuOpts?.forceVlm),
            });
          }
        },
        onRecognizeItemsWithCategory: async (items, categoryId) => {
          if (!signal.aborted) {
            await controller.recognizeItems(items, {
              forceReport: true,
              targetCategory: categoryId,
            });
          }
        },
        onApplyNamingRules: async (items, replay) => {
          if (!signal.aborted) await controller.applyNamingRules(items, signal, replay);
        },
        onUndoNamingRules: async items => {
          if (!signal.aborted) await controller.undoNamingRules(items, signal);
        },
        onToggleLockItems: async items => {
          if (!signal.aborted) {
            await controller.toggleLockForItems(items);
          }
        },
        onRecognizeCollection: async (refs, menuOpts) => {
          if (signal.aborted) return;
          for (const ref of refs) {
            const collection = resolveCollectionByKey(ref.key);
            if (collection) {
              await controller.recognizeCollection(collection, {
                onlyUnprocessed: menuOpts?.onlyUnprocessed,
              });
            }
          }
        },
      },
    });

    const columns = options.columns ?? new ReportItemColumnsController({
      pluginID,
      itemTreeManager: host.ItemTreeManager,
      getCategoryTemplates,
    });

    const paneSection = options.paneSection ?? new ReportItemPaneSectionController({
      pluginID,
      itemPaneManager: host.ItemPaneManager,
      callbacks: {
        getCategoryTemplates,
        onUpdateExtraFields: (item, patch) =>
          itemWriter.updateExtraFieldsFromPane(item, patch, prefs.getSettings()),
        onReRecognize: item => controller.recognizeItems([item], { forceReport: true }),
        onReRecognizeVlm: item => controller.recognizeItems([item], { forceReport: true, forceVlm: true }),
        onReRecognizeWithCategory: (item, categoryId) =>
          controller.recognizeItems([item], { forceReport: true, targetCategory: categoryId }),
        onToggleLock: item => itemWriter.toggleLock(item),
      },
    });

    const prefsPane = options.prefsPane ?? new PrefsPaneController({
      getSettings: () => prefs.getSettings(),
      updateSettings: partial => prefs.updateSettings(partial),
      onTestConnection: settings => controller.testConnection(settings),
      onSyncSavedSearches: settings =>
        syncCategorySavedSearches(
          resolveCategoryTemplates(settings.customCategoryTemplatesJson),
          options.savedSearchesDeps,
        ),
      onRunReflection: settings => controller.runMemoryReflection(settings),
      onExportMirror: settings => controller.exportMemoryMirror(settings),
      onListProposals: () => controller.listProposals("pending"),
      onApproveProposal: async (proposalId, settings) => {
        await controller.approveProposal(proposalId, settings, partial => prefs.updateSettings(partial));
      },
      onRejectProposal: async (proposalId, settings) => {
        await controller.rejectProposal(proposalId, settings);
      },
      onGetTemplateHistory: templateId => controller.getTemplateHistory(templateId),
      onRollbackTemplate: (templateId, version, settings) =>
        controller.rollbackTemplate(templateId, version, settings, partial => prefs.updateSettings(partial)),
      onTemplateSaved: (tpl, settings) => controller.recordSavedTemplateVersion(tpl, settings),
      preferencePanes: host.PreferencePanes,
      prefsHost: host as unknown as Record<string, unknown>,
    });

    return {
      lifetime,
      prefs,
      memoryRepo,
      mirrorWriter,
      progress,
      itemWriter,
      controller,
      autoWatcher,
      menu,
      columns,
      paneSection,
      prefsPane,
      logError: error => host.logError(error),
    };
  }

  private async disposeSession(): Promise<void> {
    this.openWindows.clear();
    const session = this.session;
    this.session = undefined;
    if (!session) return;

    const {
      lifetime,
      controller,
      autoWatcher,
      progress,
      menu,
      columns,
      paneSection,
      prefsPane,
      memoryRepo,
    } = session;

    for (const cleanup of [
      () => {
        try {
          controller.cancelActive();
        } finally {
          lifetime.abort();
        }
      },
      () => autoWatcher.unregister(),
      () => progress.close(),
      () => menu.unregister(),
      () => columns.unregister(),
      () => paneSection.unregister(),
      () => prefsPane.unregister(),
      () => controller.waitForIdle(),
      () => memoryRepo.close(),
    ]) {
      try {
        await cleanup();
      } catch (error) {
        try {
          session.logError(error instanceof Error ? error : new Error(String(error)));
        } catch {
          // A logging failure must not interrupt teardown.
        }
      }
    }
  }
}

export function createAddonRuntime(options?: AddonRuntimeOptions): ZoteroReportMetaAddon {
  return new ZoteroReportMetaAddon(options);
}

const runtime = createAddonRuntime();

export const hooks = {
  onStartup: (data: StartupData) => runtime.onStartup(data),
  onMainWindowLoad: (window: Window) => runtime.onMainWindowLoad(window),
  onMainWindowUnload: (window: Window) => runtime.onMainWindowUnload(window),
  onShutdown: () => runtime.onShutdown(),
  onUninstall: () => runtime.onUninstall(),
};
