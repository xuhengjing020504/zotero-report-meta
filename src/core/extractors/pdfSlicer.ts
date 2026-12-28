import { PDFDocument } from "pdf-lib";

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(""));
}

export async function slicePdfFirstPages(
  pdfBytes: Uint8Array,
  maxPages = 2,
): Promise<{
  base64Data: string;
  slicedPageCount: number;
  totalPageCount: number;
} | null> {
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    return null;
  }

  const limit = Math.max(1, Math.trunc(maxPages));

  try {
    const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    if (srcDoc.isEncrypted) {
      return null;
    }

    const totalPageCount = srcDoc.getPageCount();
    if (totalPageCount <= 0) {
      return null;
    }

    const slicedPageCount = Math.min(limit, totalPageCount);
    const outDoc = await PDFDocument.create();
    const indices = Array.from({ length: slicedPageCount }, (_v, idx) => idx);
    const copiedPages = await outDoc.copyPages(srcDoc, indices);
    for (const page of copiedPages) {
      outDoc.addPage(page);
    }

    const slicedBytes = await outDoc.save();
    if (slicedBytes.byteLength === 0) {
      return null;
    }

    return {
      base64Data: uint8ArrayToBase64(slicedBytes),
      slicedPageCount,
      totalPageCount,
    };
  } catch {
    return null;
  }
}
