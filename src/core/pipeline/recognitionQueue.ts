import type { QueueProgress, RecognitionResult } from "../types";
import { isAbortError, isRateLimitError, ProviderHttpError } from "../llm/openaiProvider";

export interface RecognitionQueueTask {
  itemKey: string;
  title?: string;
  run: (signal: AbortSignal) => Promise<RecognitionResult>;
}

export interface RecognitionQueueOptions {
  maxConcurrency?: number;
  requestIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  onProgress?: (progress: QueueProgress) => void;
  onTaskComplete?: (task: RecognitionQueueTask, result: RecognitionResult) => void | Promise<void>;
  onTaskError?: (task: RecognitionQueueTask, error: unknown) => void | Promise<void>;
  onRateLimited?: (info: { itemKey: string; retryAfterMs: number; attempt: number }) => void;
}

interface InternalTaskEntry {
  task: RecognitionQueueTask;
}

function getRateLimitRetryMs(err: unknown): number | undefined {
  if (err instanceof ProviderHttpError && err.status === 429) {
    return err.retryAfterMs;
  }
  if (err && typeof err === "object" && (err as { status?: unknown }).status === 429) {
    const raw = (err as { retryAfterMs?: unknown }).retryAfterMs;
    return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
  }
  return undefined;
}

export class RecognitionQueue {
  private maxConcurrency: number;
  private requestIntervalMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly onProgress?: (progress: QueueProgress) => void;
  private readonly onTaskComplete?: (
    task: RecognitionQueueTask,
    result: RecognitionResult,
  ) => void | Promise<void>;
  private readonly onTaskError?: (task: RecognitionQueueTask, error: unknown) => void | Promise<void>;
  private readonly onRateLimited?: (info: {
    itemKey: string;
    retryAfterMs: number;
    attempt: number;
  }) => void;

  private pending: InternalTaskEntry[] = [];
  private activeKeys = new Set<string>();
  private inFlightControllers = new Set<AbortController>();
  private nextAllowedStartAt = 0;
  private cooldownUntil = 0;

  private paused = false;
  private cancelled = false;
  private total = 0;
  private completed = 0;
  private succeeded = 0;
  private needsReview = 0;
  private skipped = 0;
  private failed = 0;
  private currentTitle: string | undefined;

  private resumeWaiters: Array<() => void> = [];
  private idleWaiters: Array<() => void> = [];
  private sleepAbortCallbacks = new Set<() => void>();

  constructor(options?: RecognitionQueueOptions) {
    this.maxConcurrency = Math.max(1, Math.floor(options?.maxConcurrency ?? 2));
    this.requestIntervalMs = Math.max(0, Math.floor(options?.requestIntervalMs ?? 0));
    this.maxRetries = Math.max(0, Math.floor(options?.maxRetries ?? 3));
    this.baseBackoffMs = Math.max(10, Math.floor(options?.baseBackoffMs ?? 500));
    this.onProgress = options?.onProgress;
    this.onTaskComplete = options?.onTaskComplete;
    this.onTaskError = options?.onTaskError;
    this.onRateLimited = options?.onRateLimited;
  }

  updateConfig(options: { maxConcurrency?: number; requestIntervalMs?: number }): void {
    if (options.maxConcurrency !== undefined) {
      this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency));
    }
    if (options.requestIntervalMs !== undefined) {
      this.requestIntervalMs = Math.max(0, Math.floor(options.requestIntervalMs));
    }
    this.pump();
  }

  enqueue(tasks: RecognitionQueueTask[]): number {
    if (tasks.length === 0) return 0;

    // Reset counters if starting a fresh batch after idle
    if (this.pending.length === 0 && this.inFlightControllers.size === 0 && this.activeKeys.size === 0) {
      this.total = 0;
      this.completed = 0;
      this.succeeded = 0;
      this.needsReview = 0;
      this.skipped = 0;
      this.failed = 0;
      this.cancelled = false;
      this.currentTitle = undefined;
    }

    let added = 0;
    for (const task of tasks) {
      if (!task.itemKey || this.activeKeys.has(task.itemKey)) {
        continue;
      }
      this.activeKeys.add(task.itemKey);
      this.pending.push({ task });
      this.total += 1;
      added += 1;
    }

    if (added > 0) {
      this.emitProgress();
      this.pump();
    }
    return added;
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.emitProgress();
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    const waiters = this.resumeWaiters.splice(0);
    for (const wake of waiters) wake();
    this.emitProgress();
    this.pump();
  }

  cancelAll(): void {
    this.cancelled = true;
    this.paused = false;

    for (const entry of this.pending) {
      this.activeKeys.delete(entry.task.itemKey);
    }
    this.pending = [];

    for (const controller of this.inFlightControllers) {
      controller.abort(new DOMException("Queue cancelled", "AbortError"));
    }

    const waiters = this.resumeWaiters.splice(0);
    for (const wake of waiters) wake();

    const sleepCallbacks = Array.from(this.sleepAbortCallbacks);
    for (const cb of sleepCallbacks) cb();

    this.emitProgress();
    this.checkIdle();
  }

  waitForIdle(): Promise<void> {
    if (this.isIdle()) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  getProgress(): QueueProgress {
    return {
      total: this.total,
      completed: this.completed,
      succeeded: this.succeeded,
      needsReview: this.needsReview,
      skipped: this.skipped,
      failed: this.failed,
      inFlight: this.inFlightControllers.size,
      paused: this.paused,
      cancelled: this.cancelled,
      currentTitle: this.currentTitle,
    };
  }

  private isIdle(): boolean {
    return this.pending.length === 0 && this.inFlightControllers.size === 0;
  }

  private checkIdle(): void {
    if (!this.isIdle()) return;
    const waiters = this.idleWaiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }

  private emitProgress(): void {
    this.onProgress?.(this.getProgress());
  }

  private pump(): void {
    if (this.cancelled || this.paused) {
      this.checkIdle();
      return;
    }

    while (
      !this.cancelled &&
      !this.paused &&
      this.inFlightControllers.size < this.maxConcurrency &&
      this.pending.length > 0
    ) {
      const next = this.pending.shift();
      if (!next) break;
      void this.runEntry(next);
    }

    this.checkIdle();
  }

  private async runEntry(entry: InternalTaskEntry): Promise<void> {
    const { task } = entry;
    const controller = new AbortController();
    this.inFlightControllers.add(controller);
    this.currentTitle = task.title ?? task.itemKey;
    this.emitProgress();

    try {
      let attempt = 0;
      while (true) {
        await this.waitIfPausedOrCancelled();
        if (this.cancelled || controller.signal.aborted) {
          throw new DOMException("Queue cancelled", "AbortError");
        }

        await this.waitForPacingAndCooldown();
        if (this.cancelled || controller.signal.aborted) {
          throw new DOMException("Queue cancelled", "AbortError");
        }

        try {
          const result = await task.run(controller.signal);
          this.recordOutcome(result);
          await this.onTaskComplete?.(task, result);
          break;
        } catch (err) {
          if (this.cancelled || controller.signal.aborted || isAbortError(err)) {
            throw err;
          }

          if (isRateLimitError(err) && attempt < this.maxRetries) {
            const explicitRetryMs = getRateLimitRetryMs(err);
            const backoffMs =
              explicitRetryMs !== undefined
                ? Math.max(0, explicitRetryMs)
                : this.baseBackoffMs * 2 ** attempt;
            attempt += 1;
            this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + backoffMs);
            this.onRateLimited?.({
              itemKey: task.itemKey,
              retryAfterMs: backoffMs,
              attempt,
            });
            await this.interruptibleSleep(backoffMs);
            continue;
          }

          this.completed += 1;
          this.failed += 1;
          await this.onTaskError?.(task, err);
          break;
        }
      }
    } catch (err) {
      if (!isAbortError(err)) {
        this.completed += 1;
        this.failed += 1;
        await this.onTaskError?.(task, err);
      }
    } finally {
      this.inFlightControllers.delete(controller);
      this.activeKeys.delete(task.itemKey);
      this.emitProgress();
      this.pump();
    }
  }

  private recordOutcome(result: RecognitionResult): void {
    this.completed += 1;
    if (result.outcome === "recognized") {
      if (result.metadata?.status === "needs_review") {
        this.needsReview += 1;
      } else {
        this.succeeded += 1;
      }
    } else if (result.outcome.startsWith("skipped_")) {
      this.skipped += 1;
    } else {
      this.failed += 1;
    }
  }

  private async waitIfPausedOrCancelled(): Promise<void> {
    while (this.paused && !this.cancelled) {
      await new Promise<void>((resolve) => {
        this.resumeWaiters.push(resolve);
      });
    }
  }

  private async waitForPacingAndCooldown(): Promise<void> {
    while (!this.cancelled) {
      await this.waitIfPausedOrCancelled();
      if (this.cancelled) return;

      const now = Date.now();
      const targetStart = Math.max(this.nextAllowedStartAt, this.cooldownUntil);
      if (now >= targetStart) {
        this.nextAllowedStartAt = now + this.requestIntervalMs;
        return;
      }

      const waitMs = targetStart - now;
      await this.interruptibleSleep(waitMs);
    }
  }

  private interruptibleSleep(ms: number): Promise<void> {
    if (ms <= 0 || this.cancelled) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.sleepAbortCallbacks.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      this.sleepAbortCallbacks.add(finish);
    });
  }
}
