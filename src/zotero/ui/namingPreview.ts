import { namingDifferences, type NamingPlan, type ReviewNaming } from "../namingBatch";

const NS = "http://www.w3.org/1999/xhtml";

export const showNamingPreview: ReviewNaming = async (review, signal) => {
  if (signal.aborted) return [];
  const win = Zotero.getMainWindow();
  const doc = win.document;
  const l10n = typeof Localization !== "undefined"
    ? new Localization(["zotero-report-meta-addon.ftl"], true) : undefined;
  const label = (key: string, fallback: string, args?: L10nArgs) => {
    const id = `zotero-report-meta-${key}`;
    const value = l10n?.formatValueSync(id, args);
    return value && value !== id ? value : fallback;
  };
  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K, parent: Element, style = "", text = "",
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElementNS(NS, tag) as HTMLElementTagNameMap[K];
    node.style.cssText = style;
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  }

  const dialog = element("dialog", doc.documentElement,
    "width:min(920px,88vw);max-height:86vh;padding:0;border:1px solid GrayText;border-radius:10px;"
    + "background:Canvas;color:CanvasText;font:menu;box-shadow:0 12px 60px #0004;color-scheme:light dark");
  const undo = review.action === "undo";
  const header = element("div", dialog, "padding:18px 22px 14px");
  const title = label(`preview-${review.action}`, undo ? "Undo previous batch" : "Preview report changes");
  dialog.setAttribute("aria-label", title);
  element("h2", header, "font-size:1.35em;margin:0 0 8px", title);
  const counts = { changed: review.plans.length, unchanged: review.unchanged,
    skipped: review.skipped, failed: review.failed };
  element("div", header, "line-height:1.6", label("preview-summary",
    `${counts.changed} changes · ${counts.unchanged} unchanged · ${counts.skipped} skipped · ${counts.failed} failed`, counts));
  element("div", header, "opacity:.8;line-height:1.5", undo
    ? label("preview-undo-hint", "Only unchanged items from the last batch in this library can be restored.")
    : label("preview-hint", "Only checked items will change. Zotero may add a suffix for duplicate filenames."));

  const scroll = element("div", dialog, "max-height:50vh;overflow:auto;overscroll-behavior:contain");
  const table = element("table", scroll, "width:100%;table-layout:fixed;border-spacing:0;font:inherit;color:inherit");
  const head = element("tr", element("thead", table));
  const th = "position:sticky;top:0;z-index:1;text-align:start;background:ButtonFace;color:ButtonText;padding:9px 12px";
  const all = element("input", element("th", head, th + ";width:26px;text-align:center"));
  all.type = "checkbox";
  all.checked = true;
  all.setAttribute("aria-label", label("preview-all", "Select all"));
  element("th", head, th + ";width:16%", label("preview-field", "Field"));
  element("th", head, th, label("preview-before", "Current"));
  element("th", head, th, label("preview-after", undo ? "Restore" : "Proposed"));

  const boxes = new Map<NamingPlan, HTMLInputElement>();
  const cell = "padding:4px 12px;vertical-align:top;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere";
  for (const plan of review.plans) {
    const body = element("tbody", table);
    const row = element("tr", body);
    const bar = "padding:10px 12px 5px;border-top:1px solid color-mix(in srgb, CanvasText 20%, transparent)";
    const box = element("input", element("td", row, bar + ";text-align:center"));
    box.type = "checkbox";
    box.checked = true;
    const text = plan.before.title || plan.before.filename;
    box.setAttribute("aria-label", text);
    boxes.set(plan, box);
    const name = element("td", row, bar + ";font-weight:600;overflow-wrap:anywhere");
    name.colSpan = 3;
    const link = element("label", name, "cursor:pointer", text);
    box.id = `zrm-change-${boxes.size}`;
    link.htmlFor = box.id;
    for (const diff of namingDifferences(plan)) {
      const line = element("tr", body);
      element("td", line);
      const prefix = ["filename", "attachmentTitle", "tags"].includes(diff.field) ? "preview" : "pane-field";
      element("td", line, cell, label(`${prefix}-${diff.field}`, diff.field));
      element("td", line, cell + ";opacity:.74", diff.before || "—");
      element("td", line, cell + ";font-weight:500", diff.after || "—");
    }
  }
  const footer = element("div", dialog, "display:flex;align-items:center;gap:10px;padding:16px 22px");
  const count = element("span", footer, "margin-inline-end:auto");
  const button = "padding:6px 18px;font:inherit;cursor:pointer";
  const cancel = element("button", footer, button, label("progress-cancel", "Cancel"));
  const apply = element("button", footer, button + ";font-weight:600",
    undo ? label("preview-restore", "Restore selected") : label("preview-apply", "Apply selected"));
  const selected = () => review.plans.filter(plan => boxes.get(plan)?.checked);
  const update = () => {
    const n = selected().length;
    all.checked = n === boxes.size;
    all.indeterminate = n > 0 && n < boxes.size;
    apply.disabled = n === 0;
    count.textContent = label("preview-selected", `${n} selected`, { count: n });
  };
  all.addEventListener("change", () => {
    for (const box of boxes.values()) box.checked = all.checked;
  });
  table.addEventListener("change", update);
  update();

  return new Promise((resolve, reject) => {
    const dismiss = () => finish([]);
    function finish(plans: NamingPlan[]) {
      signal.removeEventListener("abort", dismiss);
      win.removeEventListener("unload", dismiss);
      dialog.removeEventListener("close", dismiss);
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(plans);
    }
    cancel.addEventListener("click", dismiss);
    apply.addEventListener("click", () => finish(selected()));
    dialog.addEventListener("close", dismiss);
    win.addEventListener("unload", dismiss);
    signal.addEventListener("abort", dismiss);
    try {
      dialog.showModal();
      cancel.focus();
    } catch (error) {
      reject(error);
      dismiss();
    }
  });
};
