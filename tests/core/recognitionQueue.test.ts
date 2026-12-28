import { describe, expect, it, vi } from "vitest";
import { ProviderHttpError } from "../../src/core/llm/openaiProvider";
import { RecognitionQueue } from "../../src/core/pipeline/recognitionQueue";
import type { QueueProgress, RecognitionResult } from "../../src/core/types";

function okResult(status: "ok" | "needs_review" = "ok"): RecognitionResult {
  return {
    outcome: "recognized",
    metadata: {
      schemaVersion: 1,
      category: "sellside_cn",
      subtype: "company_update",
      title: "Sample",
      shortTitle: "Sample",
      authors: [],
      institution: "中信证券",
      date: "2026-01-01",
      language: "zh-CN",
      abstractNote: "",
      confidence: status === "ok" ? 0.9 : 0.5,
      method: "text-llm",
      status,
    },
  };
}

describe("RecognitionQueue", () => {
  it("enforces bounded concurrency, pacing, and deduplicates by itemKey", async () => {
    let active = 0;
    let maxObserved = 0;
    const startTimes: number[] = [];

    const progressUpdates: QueueProgress[] = [];
    const queue = new RecognitionQueue({
      maxConcurrency: 2,
      requestIntervalMs: 30,
      onProgress: (p) => progressUpdates.push(p),
    });

    const makeTask = (key: string) => ({
      itemKey: key,
      title: `Title ${key}`,
      run: async () => {
        startTimes.push(Date.now());
        active += 1;
        maxObserved = Math.max(maxObserved, active);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return okResult();
      },
    });

    const added = queue.enqueue([
      makeTask("K1"),
      makeTask("K2"),
      makeTask("K1"), // duplicate
      makeTask("K3"),
      makeTask("K4"),
    ]);

    expect(added).toBe(4);
    await queue.waitForIdle();

    expect(maxObserved).toBeLessThanOrEqual(2);
    expect(startTimes).toHaveLength(4);
    for (let i = 1; i < startTimes.length; i += 1) {
      expect(startTimes[i]! - startTimes[i - 1]!).toBeGreaterThanOrEqual(20);
    }

    const final = queue.getProgress();
    expect(final.total).toBe(4);
    expect(final.completed).toBe(4);
    expect(final.succeeded).toBe(4);
    expect(final.inFlight).toBe(0);
    expect(progressUpdates.length).toBeGreaterThan(0);
  });

  it("retries HTTP 429 using retryAfterMs and exponential fallback", async () => {
    let attempts = 0;
    const rateLimitSpy = vi.fn();

    const queue = new RecognitionQueue({
      maxConcurrency: 1,
      requestIntervalMs: 0,
      maxRetries: 3,
      baseBackoffMs: 15,
      onRateLimited: rateLimitSpy,
    });

    queue.enqueue([
      {
        itemKey: "RATE1",
        run: async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new ProviderHttpError("Too many requests", 429, { retryAfterMs: 20 });
          }
          if (attempts === 2) {
            // No retryAfterMs -> exponential fallback (baseBackoffMs * 2^1 = 30ms)
            throw new ProviderHttpError("Too many requests again", 429);
          }
          return okResult("needs_review");
        },
      },
    ]);

    await queue.waitForIdle();

    expect(attempts).toBe(3);
    expect(rateLimitSpy).toHaveBeenCalledTimes(2);
    expect(rateLimitSpy.mock.calls[0]![0]).toEqual({
      itemKey: "RATE1",
      retryAfterMs: 20,
      attempt: 1,
    });
    expect(rateLimitSpy.mock.calls[1]![0]).toEqual({
      itemKey: "RATE1",
      retryAfterMs: 30,
      attempt: 2,
    });

    const final = queue.getProgress();
    expect(final.needsReview).toBe(1);
    expect(final.failed).toBe(0);
  });

  it("supports pause, resume, and cancelAll cleanly", async () => {
    const queue = new RecognitionQueue({ maxConcurrency: 1, requestIntervalMs: 0 });
    const executed: string[] = [];
    let releaseFirst!: () => void;
    const firstStarted = new Promise<void>((r) => {
      releaseFirst = r;
    });

    queue.enqueue([
      {
        itemKey: "P1",
        run: async () => {
          executed.push("P1");
          releaseFirst();
          await new Promise((r) => setTimeout(r, 25));
          return okResult();
        },
      },
      {
        itemKey: "P2",
        run: async () => {
          executed.push("P2");
          return okResult();
        },
      },
      {
        itemKey: "P3",
        run: async (signal) => {
          executed.push("P3");
          await new Promise<void>((resolve, reject) => {
            if (signal.aborted) reject(signal.reason);
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
          return okResult();
        },
      },
    ]);

    await firstStarted;
    queue.pause();
    expect(queue.getProgress().paused).toBe(true);
    await new Promise((r) => setTimeout(r, 40));
    // P2 should not have started while paused
    expect(executed).toEqual(["P1"]);

    queue.resume();
    expect(queue.getProgress().paused).toBe(false);

    // Wait briefly until P3 starts, then cancelAll
    await new Promise((r) => setTimeout(r, 30));
    queue.cancelAll();
    await queue.waitForIdle();

    expect(queue.getProgress().cancelled).toBe(true);
    expect(queue.getProgress().inFlight).toBe(0);
  });
});
