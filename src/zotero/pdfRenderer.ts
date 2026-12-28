import type { PdfPageImage } from "../core/types";

interface PdfJsViewportLike {
  width: number;
  height: number;
}

interface PdfJsPageLike {
  getViewport(params: { scale: number }): PdfJsViewportLike;
  render(params: { canvasContext: unknown; viewport: PdfJsViewportLike }): { promise: Promise<void> };
  cleanup?(): void;
}

interface PdfJsDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPageLike>;
  destroy?(): Promise<void> | void;
}

interface PdfJsLoadingTaskLike {
  promise: Promise<PdfJsDocumentLike>;
  destroy?(): Promise<void> | void;
}

export interface PdfJsLibLike {
  getDocument(src: string | { data?: Uint8Array; url?: string; verbosity?: number }): PdfJsLoadingTaskLike;
}

export interface PdfRendererDeps {
  getMainWindow?: () => Window | null | undefined;
  getPdfJs?: (win: Window) => PdfJsLibLike | undefined;
  readBinaryFile?: (path: string) => Promise<Uint8Array>;
}

const HTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_WIDTH = 1400;
const JPEG_QUALITY = 0.8;

function resolveDefaultPdfJs(win: Window): PdfJsLibLike | undefined {
  const winRecord = win as unknown as Record<string, unknown>;
  const viewerApp = winRecord.PDFViewerApplication as { pdfjsLib?: PdfJsLibLike } | undefined;
  const candidate = (winRecord.pdfjsLib as PdfJsLibLike | undefined)
    ?? viewerApp?.pdfjsLib
    ?? ((globalThis as unknown as Record<string, unknown>).pdfjsLib as PdfJsLibLike | undefined);
  return candidate && typeof candidate.getDocument === "function" ? candidate : undefined;
}

async function readPdfBytesForRender(
  attachment: Zotero.Item,
  readBinaryFile?: (path: string) => Promise<Uint8Array>,
): Promise<Uint8Array | undefined> {
  const filePath = typeof attachment.getFilePathAsync === "function"
    ? await attachment.getFilePathAsync()
    : attachment.getFilePath?.();
  if (!filePath) return undefined;

  if (readBinaryFile) {
    return await readBinaryFile(filePath);
  }
  if (typeof IOUtils !== "undefined" && typeof IOUtils.read === "function") {
    return await IOUtils.read(filePath);
  }
  if (typeof Zotero !== "undefined" && typeof Zotero.File?.getBinaryContentsAsync === "function") {
    const binary = await Zotero.File.getBinaryContentsAsync(filePath);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i) & 0xff;
    }
    return bytes;
  }
  return undefined;
}

function createOffDomCanvas(doc: Document): HTMLCanvasElement | undefined {
  if (typeof doc.createElementNS === "function") {
    const el = doc.createElementNS(HTML_NS, "canvas") as unknown as HTMLCanvasElement;
    if (el && typeof el.getContext === "function") return el;
  }
  if (typeof doc.createElement === "function") {
    const el = doc.createElement("canvas");
    if (el && typeof el.getContext === "function") return el;
  }
  return undefined;
}

export async function renderAttachmentPagesToImages(
  attachment: Zotero.Item,
  maxPages = 2,
  deps: PdfRendererDeps = {},
): Promise<PdfPageImage[]> {
  const targetPages = Math.max(1, Math.floor(maxPages));
  let loadingTask: PdfJsLoadingTaskLike | undefined;
  let pdfDoc: PdfJsDocumentLike | undefined;

  try {
    const win = deps.getMainWindow
      ? deps.getMainWindow()
      : (typeof Zotero !== "undefined" ? Zotero.getMainWindow?.() : undefined);
    if (!win?.document) return [];

    const pdfjs = deps.getPdfJs ? deps.getPdfJs(win) : resolveDefaultPdfJs(win);
    if (!pdfjs) return [];

    const bytes = await readPdfBytesForRender(attachment, deps.readBinaryFile);
    const localUrl = !bytes && typeof attachment.getLocalFileURL === "function"
      ? attachment.getLocalFileURL()
      : undefined;
    if (!bytes && !localUrl) return [];

    loadingTask = pdfjs.getDocument(
      bytes ? { data: bytes, verbosity: 0 } : { url: localUrl, verbosity: 0 },
    );
    pdfDoc = await loadingTask.promise;
    const pageLimit = Math.min(targetPages, pdfDoc.numPages || 0);
    if (pageLimit <= 0) return [];

    const images: PdfPageImage[] = [];
    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber++) {
      let page: PdfJsPageLike | undefined;
      let canvas: HTMLCanvasElement | undefined;
      try {
        page = await pdfDoc.getPage(pageNumber);
        const unscaled = page.getViewport({ scale: 1 });
        const scale = unscaled.width > 0 ? Math.min(2, MAX_WIDTH / unscaled.width) : 1;
        const viewport = page.getViewport({ scale });

        canvas = createOffDomCanvas(win.document);
        if (!canvas) break;
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const context = canvas.getContext("2d");
        if (!context) break;

        await page.render({ canvasContext: context, viewport }).promise;
        const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
        const commaIndex = dataUrl.indexOf(",");
        const base64Data = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
        if (base64Data) {
          images.push({
            pageNumber,
            mimeType: "image/jpeg",
            base64Data,
          });
        }
      } finally {
        try {
          page?.cleanup?.();
        } catch {
          // Ignore PDF.js page cleanup errors.
        }
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    }
    return images;
  } catch {
    return [];
  } finally {
    try {
      await pdfDoc?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
    try {
      await loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
  }
}
