import { parseCollectionKeyList } from "./storage/prefs";
import type { PluginSettings } from "../core/types";

export interface NotifierLike {
  registerObserver(
    ref: { notify: _ZoteroTypes.Notifier.Notify },
    types?: _ZoteroTypes.Notifier.Type[],
    id?: string,
    priority?: number,
  ): string;
  unregisterObserver(id: string): void;
}

export interface AutoWatcherOptions {
  getSettings: () => PluginSettings;
  inFlightWrites: ReadonlySet<number>;
  onReadyForRecognition: (attachment: Zotero.Item) => void | Promise<void>;
  notifier?: NotifierLike;
  getItemsByIds?: (ids: number[]) => Promise<Zotero.Item[]>;
  getItemById?: (id: number) => Promise<Zotero.Item | false>;
  getCollectionKeyById?: (collectionID: number) => string | undefined;
  logError?: (error: Error) => void;
}

const OBSERVER_ID = "zotero-report-meta-watcher";

function defaultGetCollectionKeyById(collectionID: number): string | undefined {
  if (typeof Zotero === "undefined") return undefined;
  const col = Zotero.Collections.get(collectionID);
  return col && typeof col === "object" ? col.key : undefined;
}

export class AutoWatcher {
  private readonly getSettings: AutoWatcherOptions["getSettings"];
  private readonly inFlightWrites: ReadonlySet<number>;
  private readonly onReadyForRecognition: AutoWatcherOptions["onReadyForRecognition"];
  private readonly notifier: NotifierLike;
  private readonly getItemsByIds: (ids: number[]) => Promise<Zotero.Item[]>;
  private readonly getItemById: (id: number) => Promise<Zotero.Item | false>;
  private readonly getCollectionKeyById: (collectionID: number) => string | undefined;
  private readonly logError: (error: Error) => void;

  private readonly pendingTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private observerId?: string;
  private disposed = false;

  constructor(options: AutoWatcherOptions) {
    this.getSettings = options.getSettings;
    this.inFlightWrites = options.inFlightWrites;
    this.onReadyForRecognition = options.onReadyForRecognition;
    this.notifier = options.notifier ?? Zotero.Notifier;
    this.getItemsByIds = options.getItemsByIds ?? (ids => Zotero.Items.getAsync(ids));
    this.getItemById = options.getItemById ?? (id => Zotero.Items.getAsync(id));
    this.getCollectionKeyById = options.getCollectionKeyById ?? defaultGetCollectionKeyById;
    this.logError = options.logError
      ?? (error => {
        if (typeof Zotero !== "undefined") Zotero.logError(error);
      });
  }

  register(): void {
    if (this.observerId) return;
    this.disposed = false;
    this.observerId = this.notifier.registerObserver(
      {
        notify: (event, type, ids) => {
          if (event !== "add" || type !== "item") return;
          void this.handleAddedItems(ids);
        },
      },
      ["item"],
      OBSERVER_ID,
    );
  }

  unregister(): void {
    this.disposed = true;
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
    if (this.observerId) {
      const id = this.observerId;
      this.observerId = undefined;
      this.notifier.unregisterObserver(id);
    }
  }

  get pendingCount(): number {
    return this.pendingTimers.size;
  }

  private async handleAddedItems(rawIds: string[] | number[]): Promise<void> {
    if (this.disposed) return;
    const settings = this.getSettings();
    if (!settings.autoEnabled) return;

    const numericIds = rawIds
      .map(id => Number(id))
      .filter(id => Number.isFinite(id) && id > 0 && !this.inFlightWrites.has(id) && !this.pendingTimers.has(id));
    if (numericIds.length === 0) return;

    let items: Zotero.Item[];
    try {
      items = await this.getItemsByIds(numericIds);
    } catch (error) {
      this.reportError(error);
      return;
    }

    if (this.disposed) return;
    const delayMs = Math.max(0, Number.isFinite(settings.settleDelayMs) ? settings.settleDelayMs : 3000);

    for (const item of items) {
      if (!this.isCandidateAttachment(item, settings)) continue;
      if (typeof item.id !== "number" || this.pendingTimers.has(item.id)) continue;

      const itemId = item.id;
      const timer = setTimeout(() => {
        this.pendingTimers.delete(itemId);
        void this.processSettledItem(itemId);
      }, delayMs);
      this.pendingTimers.set(itemId, timer);
    }
  }

  private async processSettledItem(itemId: number): Promise<void> {
    if (this.disposed || this.inFlightWrites.has(itemId)) return;
    const settings = this.getSettings();
    if (!settings.autoEnabled) return;

    try {
      const item = await this.getItemById(itemId);
      if (this.disposed || !item || item.deleted) return;
      if (!this.isCandidateAttachment(item, settings)) return;
      await this.onReadyForRecognition(item);
    } catch (error) {
      this.reportError(error);
    }
  }

  private isCandidateAttachment(item: Zotero.Item, settings: PluginSettings): boolean {
    if (item.deleted) return false;
    if (!item.isAttachment?.() || !item.isPDFAttachment?.()) return false;
    if (item.parentItemID) return false;
    if (typeof item.id === "number" && this.inFlightWrites.has(item.id)) return false;

    const excluded = new Set(parseCollectionKeyList(settings.excludedCollectionKeys));
    if (excluded.size > 0) {
      const colIds = item.getCollections?.() ?? [];
      for (const colId of colIds) {
        const key = this.getCollectionKeyById(colId);
        if (key && excluded.has(key)) return false;
      }
    }
    return true;
  }

  private reportError(error: unknown): void {
    try {
      this.logError(error instanceof Error ? error : new Error(String(error)));
    } catch {
      // Ignore logging errors.
    }
  }
}
