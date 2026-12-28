import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { slicePdfFirstPages } from "../../src/core/extractors/pdfSlicer";

describe("pdfSlicer", () => {
  it("slices multi-page PDF to first maxPages and returns base64", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([600, 800]);
    doc.addPage([600, 800]);
    doc.addPage([600, 800]);
    doc.addPage([600, 800]);
    const pdfBytes = await doc.save();

    const sliced = await slicePdfFirstPages(pdfBytes, 2);
    expect(sliced).not.toBeNull();
    expect(sliced?.totalPageCount).toBe(4);
    expect(sliced?.slicedPageCount).toBe(2);
    expect(sliced?.base64Data.length).toBeGreaterThan(100);

    const decodedBytes = Buffer.from(sliced!.base64Data, "base64");
    const reload = await PDFDocument.load(decodedBytes);
    expect(reload.getPageCount()).toBe(2);
  });

  it("handles PDFs shorter than maxPages", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([500, 700]);
    const pdfBytes = await doc.save();

    const sliced = await slicePdfFirstPages(pdfBytes, 3);
    expect(sliced).not.toBeNull();
    expect(sliced?.totalPageCount).toBe(1);
    expect(sliced?.slicedPageCount).toBe(1);
  });

  it("returns null gracefully on empty or invalid PDF bytes", async () => {
    expect(await slicePdfFirstPages(new Uint8Array(0))).toBeNull();
    expect(await slicePdfFirstPages(new TextEncoder().encode("not a pdf"))).toBeNull();
  });
});
