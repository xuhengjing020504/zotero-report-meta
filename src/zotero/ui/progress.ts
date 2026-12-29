import type { QueueProgress } from "../../core/types";
import type { NamingAction } from "../namingBatch";

export interface ProgressCallbacks {
  onPauseToggle?: () => boolean;
  onCancel?: () => void;
}

export interface ProgressCompletionSummary {
  succeeded: number;
  needsReview: number;
  skipped: number;
  failed: number;
  cancelled: boolean;
}

interface ProgressAction {
  label: string;
  onClick?: (button: HTMLButtonElement) => void | Promise<void>;
}

interface ProgressSession {
  window: Zotero.ProgressWindow;
  primary: _ZoteroTypes.ItemProgress;
  status?: _ZoteroTypes.ItemProgress;
  callbacks?: ProgressCallbacks;
  finished: boolean;
  actionRow?: HTMLElement;
  removeMouseoutListener?: () => void;
  mountTimer?: ReturnType<typeof setTimeout>;
}

const ADDON_FTL = "zotero-report-meta-addon.ftl";
const HTML_NS = "http://www.w3.org/1999/xhtml";
const COMPLETE_CLOSE_MS = 15_000;

export class ProgressController {
  private session?: ProgressSession;
  private readonly localization = typeof Localization === "undefined"
    ? undefined
    : new Localization([ADDON_FTL], true);

  start(
    headline = this.message("title", "Report Metadata Recognition"),
    statusText = this.message("scanning", "Scanning items…"),
    callbacks?: ProgressCallbacks,
  ): void {
    this.close();
    if (typeof Zotero === "undefined" || typeof Zotero.ProgressWindow !== "function") {
      return;
    }

    const progressWindow = new Zotero.ProgressWindow({ closeOnClick: false });
    progressWindow.show();
    progressWindow.changeHeadline(headline);
    const primary = new progressWindow.ItemProgress("attachment", statusText);
    const session: ProgressSession = {
      window: progressWindow,
      primary,
      callbacks,
      finished: false,
    };
    this.session = session;

    const actions: ProgressAction[] = [];
    const { onPauseToggle, onCancel } = callbacks ?? {};
    if (onPauseToggle) {
      const pauseLabel = this.message("pause", "Pause");
      const resumeLabel = this.message("resume", "Resume");
      actions.push({
        label: pauseLabel,
        onClick: button => {
          button.textContent = onPauseToggle() ? resumeLabel : pauseLabel;
        },
      });
    }
    if (onCancel) {
      actions.push({
        label: this.message("cancel", "Cancel"),
        onClick: button => {
          onCancel();
          button.disabled = true;
        },
      });
    }
    this.renderActions(session, actions);
  }

  updateProgress(done: number, total: number, title: string): void {
    const session = this.session;
    if (!session || session.finished) return;

    const percent = total > 0 ? Math.round((100 * done) / total) : 0;
    session.primary.setProgress(Number.isNaN(percent) ? 0 : Math.max(0, Math.min(100, percent)));
    session.primary.setText(
      this.message("item", `Recognizing "${title}" (${done}/${total})…`, {
        title,
        done,
        total,
      }),
    );
    session.status?.setText("");
  }

  updateFromQueue(progress: QueueProgress): void {
    const title = progress.currentTitle ?? "";
    this.updateProgress(progress.completed, progress.total, title);
  }

  showVlmFallback(title: string): void {
    const session = this.session;
    if (!session || session.finished) return;
    this.setStatus(
      session,
      this.message("vlm-fallback", `Falling back to VLM for "${title}"…`, { title }),
    );
  }

  showRateLimitCountdown(title: string, remainingMs: number, attempt: number): void {
    const session = this.session;
    if (!session || session.finished) return;
    const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
    this.setStatus(
      session,
      this.message(
        "rate-limit",
        `Rate limited — retrying "${title}" in ${seconds}s (attempt ${attempt})`,
        { title, seconds, attempt },
      ),
    );
  }

  complete(summary: ProgressCompletionSummary): void {
    const session = this.session;
    if (!session || session.finished) return;
    session.finished = true;

    const { succeeded, needsReview, skipped, failed, cancelled } = summary;
    const headline = cancelled
      ? this.message("cancelled", "Recognition cancelled")
      : this.message("complete", "Recognition complete");
    session.window.changeHeadline(headline);
    if (!cancelled) session.primary.setProgress(100);
    session.primary.setText(
      this.message(
        "summary",
        `Succeeded: ${succeeded}, Needs Review: ${needsReview}, Skipped: ${skipped}, Failed: ${failed}`,
        { succeeded, needsReview, skipped, failed },
      ),
    );
    session.status?.setText("");
    this.renderActions(session, []);
    session.window.startCloseTimer(COMPLETE_CLOSE_MS, true);
  }

  showNamingSummary(
    counts: { changed: number; unchanged: number; failed: number; skipped: number }, action: NamingAction,
  ): void {
    if (this.session && !this.session.finished) return;
    const summary = this.message("naming-summary",
      `Updated ${counts.changed}, unchanged ${counts.unchanged}, skipped ${counts.skipped}, failed ${counts.failed}`, counts);
    const empty = action === "undo" && Object.values(counts).every(value => !value);
    this.start(
      this.message(action, action === "undo" ? "Undo local changes" : "Report and PDF naming"),
      empty ? this.message("undo-empty", "No local batch to undo in this library during this session.") : summary,
    );
    if (!this.session) return;
    this.session.finished = true;
    this.session.primary.setProgress(100);
    this.session.window.startCloseTimer(counts.failed ? 10000 : 4000, true);
  }

  fail(message: string): void {
    const session = this.session;
    if (!session || session.finished) return;
    session.finished = true;

    this.renderActions(session, []);
    session.window.changeHeadline(
      this.message("failed", `Recognition failed: ${message}`, { message }),
    );
    session.primary.setText(message);
    session.primary.setError();
    session.status?.setText("");
    session.window.startCloseTimer(10_000);
  }

  close(): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    if (session.mountTimer !== undefined) {
      clearTimeout(session.mountTimer);
    }
    try {
      session.removeMouseoutListener?.();
      session.actionRow?.remove();
    } catch {
      // Gecko may have already destroyed the progress window DOM.
    }
    try {
      session.window.close();
    } catch {
      // Ignore close failures on already-closed windows.
    }
  }

  private setStatus(session: ProgressSession, text: string): void {
    if (session.status) {
      session.status.setText(text);
    } else if (text) {
      session.status = new session.window.ItemProgress("", text, session.primary);
      session.status.setProgress(100);
    }
  }

  private renderActions(session: ProgressSession, actions: ProgressAction[]): void {
    if (session.mountTimer !== undefined) {
      clearTimeout(session.mountTimer);
      session.mountTimer = undefined;
    }
    session.actionRow?.remove();
    session.actionRow = undefined;
    if (!actions.length) return;

    const mount = (retriesLeft: number): void => {
      if (this.session !== session) return;
      try {
        const item = session.primary as _ZoteroTypes.ItemProgress & { _hbox?: Element };
        const container = item._hbox?.parentElement;
        if (!container?.isConnected) {
          if (retriesLeft > 0) {
            session.mountTimer = setTimeout(() => mount(retriesLeft - 1), 50);
          }
          return;
        }

        const doc = container.ownerDocument;
        const row = doc.createElementNS(HTML_NS, "div") as HTMLElement;
        row.style.display = "flex";
        row.style.gap = "0.5em";
        row.style.marginBlockStart = "0.5em";
        for (const action of actions) {
          const button = doc.createElementNS(HTML_NS, "button") as HTMLButtonElement;
          button.type = "button";
          button.textContent = action.label;
          button.disabled = !action.onClick;
          button.addEventListener("click", async () => {
            if (this.session !== session || session.actionRow !== row) return;
            try {
              await action.onClick?.(button);
            } catch (error) {
              if (typeof Zotero !== "undefined") {
                Zotero.logError(error instanceof Error ? error : new Error(String(error)));
              }
            }
          });
          row.append(button);
        }
        container.append(row);
        session.actionRow = row;
        doc.defaultView?.sizeToContent?.();
        const win = doc.defaultView;
        if (session.finished && win) {
          const onMouseout = (event: MouseEvent) => {
            if (!event.relatedTarget && this.session === session) {
              session.window.startCloseTimer(COMPLETE_CLOSE_MS, true);
            }
          };
          win.addEventListener("mouseout", onMouseout);
          session.removeMouseoutListener = () => win.removeEventListener("mouseout", onMouseout);
        }
      } catch (error) {
        if (typeof Zotero !== "undefined") {
          Zotero.logError(error instanceof Error ? error : new Error(String(error)));
        }
      }
    };
    mount(100);
  }

  private message(id: string, fallback: string, args?: L10nArgs): string {
    try {
      return this.localization?.formatValueSync(`zotero-report-meta-progress-${id}`, args) ?? fallback;
    } catch {
      return fallback;
    }
  }
}

export { ProgressController as ReportProgressController };
