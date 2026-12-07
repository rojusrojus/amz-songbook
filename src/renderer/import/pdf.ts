// Reading a chord-sheet PDF in the app (Mac, web, iPhone): pdf.js gives the text pieces and where they sit;
// pdfPagesToText (shared) rebuilds the chords-over-lyrics layout. Loaded only when a PDF is opened.
import type { PdfPiece } from '../../shared/pdfText';

export const isPdf = (f: File, head: Uint8Array) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || String.fromCharCode(...head.slice(0, 5)) === '%PDF-';

export async function pdfToText(data: ArrayBuffer): Promise<string> {
  const [pdfjs, { default: workerUrl }, { pdfPagesToText }] = await Promise.all([
    import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), import('../../shared/pdfText'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  try {
    const pages: PdfPiece[][] = [];
    for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const pieces: PdfPiece[] = [];
      for (const it of content.items) {
        if (!('str' in it) || !it.str) continue;
        const [a, b, c, d, x, y] = it.transform as number[];
        pieces.push({ str: it.str, x, y, w: it.width || Math.hypot(a, b) * it.str.length * 0.5, h: it.height || Math.hypot(c, d) || 10 });
      }
      pages.push(pieces);
    }
    return pdfPagesToText(pages);
  } finally { void task.destroy(); }
}
