import { afterEach, describe, expect, test, vi } from "vitest";
import type { PluginSettings } from "../../src/core/types";
import { AutoWatcher } from "../../src/zotero/autoWatcher";
import type { NotifierLike } from "../../src/zotero/autoWatcher";
import { DEFAULT_SETTINGS } from "../../src/zotero/storage/prefs";

function makePdfAttachment(
  id: number,
  options: {
    parentItemID?: number | false;
    isAttachment?: boolean;
    isPDF?: boolean;
    collections?: number[];
    deleted?: boolean;
  } = {},
): Zotero.Item {
  return {
    id,
    key: `ATT${id}`,
    deleted: options.deleted ?? false,
    parentItemID: options.parentItemID ?? false,
    isAttachment: () => options.isAttachment ?? true,
    isPDFAttachment: () => options.isPDF ?? true,
    getCollections: () => options.collections ?? [],
  } as unknown as Zotero.Item;
}

describe("AutoWatcher", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("waits settleDelayMs and re-checks standalone PDF before invoking recognition", async () => {
    vi.useFakeTimers();
    let notifyFn: _ZoteroTypes.Notifier.Notify | undefined;
    const notifier: NotifierLike = {
      registerObserver: vi.fn(ref => {
        notifyFn = ref.notify;
        return "observer-1";
      }),
      unregisterObserver: vi.fn(),
    };

    const items = new Map<number, Zotero.Item>([
      [1, makePdfAttachment(1)],
      [2, makePdfAttachment(2)],
      [3, makePdfAttachment(3, { parentItemID: 99 })],
      [4, makePdfAttachment(4, { isPDF: false })],
      [5, makePdfAttachment(5, { collections: [50] })],
    ]);

    const inFlightWrites = new Set<number>([2]);
    const onReady = vi.fn();
    const settings: PluginSettings = {
      ...DEFAULT_SETTINGS,
      settleDelayMs: 3000,
      excludedCollectionKeys: "EXCL50",
    };

    const watcher = new AutoWatcher({
      getSettings: () => settings,
      inFlightWrites,
      onReadyForRecognition: onReady,
      notifier,
      getItemsByIds: async ids => ids.map(id => items.get(id)).filter((x): x is Zotero.Item => Boolean(x)),
      getItemById: async id => items.get(id) ?? false,
      getCollectionKeyById: colId => (colId === 50 ? "EXCL50" : undefined),
    });

    watcher.register();
    expect(notifier.registerObserver).toHaveBeenCalledWith(
      expect.objectContaining({ notify: expect.any(Function) }),
      ["item"],
      "zotero-report-meta-watcher",
    );

    await notifyFn?.("add", "item", [1, 2, 3, 4, 5], {});
    expect(watcher.pendingCount).toBe(1);
    expect(onReady).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2999);
    expect(onReady).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]?.[0]?.id).toBe(1);
  });

  test("skips item if native RecognizeDocument assigns a parentItemID during settle delay", async () => {
    vi.useFakeTimers();
    let notifyFn: _ZoteroTypes.Notifier.Notify | undefined;
    const notifier: NotifierLike = {
      registerObserver: vi.fn(ref => {
        notifyFn = ref.notify;
        return "observer-2";
      }),
      unregisterObserver: vi.fn(),
    };

    const item = makePdfAttachment(10);
    const onReady = vi.fn();

    const watcher = new AutoWatcher({
      getSettings: () => ({ ...DEFAULT_SETTINGS, settleDelayMs: 1000 }),
      inFlightWrites: new Set(),
      onReadyForRecognition: onReady,
      notifier,
      getItemsByIds: async () => [item],
      getItemById: async () => item,
    });

    watcher.register();
    await notifyFn?.("add", "item", [10], {});
    expect(watcher.pendingCount).toBe(1);

    // Simulate Zotero's built-in recognizer claiming the attachment before settle expires
    (item as unknown as { parentItemID: number }).parentItemID = 777;

    await vi.advanceTimersByTimeAsync(1000);
    expect(onReady).not.toHaveBeenCalled();
  });

  test("clears pending timers and unregisters observer on unregister()", async () => {
    vi.useFakeTimers();
    let notifyFn: _ZoteroTypes.Notifier.Notify | undefined;
    const notifier: NotifierLike = {
      registerObserver: vi.fn(ref => {
        notifyFn = ref.notify;
        return "observer-3";
      }),
      unregisterObserver: vi.fn(),
    };

    const item = makePdfAttachment(20);
    const onReady = vi.fn();
    const watcher = new AutoWatcher({
      getSettings: () => ({ ...DEFAULT_SETTINGS, settleDelayMs: 5000 }),
      inFlightWrites: new Set(),
      onReadyForRecognition: onReady,
      notifier,
      getItemsByIds: async () => [item],
      getItemById: async () => item,
    });

    watcher.register();
    await notifyFn?.("add", "item", [20], {});
    expect(watcher.pendingCount).toBe(1);

    watcher.unregister();
    expect(watcher.pendingCount).toBe(0);
    expect(notifier.unregisterObserver).toHaveBeenCalledWith("observer-3");

    await vi.advanceTimersByTimeAsync(5000);
    expect(onReady).not.toHaveBeenCalled();
  });
});
