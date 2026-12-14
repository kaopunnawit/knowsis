import type { PageInfo } from '@knowsis/pipelines';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/** pdf.js arrives when a PDF is first opened: it is about 445 kB, and no screen needs it to draw (#361). */
async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

export interface RenderedPage {
  info: PageInfo;
  /** 1600 px wide, as the handout template prints it. */
  full: Blob;
  /** 1024 px wide, for models that read the page as an image. */
  view: Blob;
}

export async function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('Could not encode a page image.'))), 'image/jpeg', 0.85));
}

/** Opens a PDF, held in an object so that awaiting it never waits for the document itself. */
export async function openPdf(bytes: Uint8Array) {
  const pdfjs = await loadPdfjs();
  // Character maps let PDF.js read the text layer of Thai and CJK lecture PDFs.
  const assets = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/`;
  return { task: pdfjs.getDocument({ data: bytes.slice(), cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/` }) };
}

/**
 * How many pages each file has, nothing drawn; undefined for a file pdf.js cannot open. One worker opens them all: a worker
 * for each costs about 0.3 s a file, most of what counting a block takes. When `signal` aborts, no further file is opened.
 */
export async function countPages(files: File[], signal?: AbortSignal): Promise<Array<number | undefined>> {
  const pdfjs = await loadPdfjs();
  const worker = new pdfjs.PDFWorker();
  const count = async (file: File) => {
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), worker });
    try {
      return (await task.promise).numPages;
    } finally {
      await task.destroy();
    }
  };
  try {
    const counts: Array<number | undefined> = [];
    for (const file of files) {
      signal?.throwIfAborted();
      counts.push(await count(file).catch(() => undefined));
    }
    return counts;
  } finally {
    worker.destroy();
  }
}

/** Renders every page of a lecture PDF to images and reads its text layer, one page at a time. When `signal` aborts, no further page is read. */
export async function renderPdf(bytes: Uint8Array, onPage: (done: number, total: number) => void, signal?: AbortSignal): Promise<RenderedPage[]> {
  const { task } = await openPdf(bytes);
  const doc = await task.promise;
  const pages: RenderedPage[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1600 / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      const small = document.createElement('canvas');
      small.width = 1024;
      small.height = Math.round((canvas.height * 1024) / canvas.width);
      small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
      const text = (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim();
      pages.push({ info: { page: n, text, landscape: base.width >= base.height }, full: await toJpeg(canvas), view: await toJpeg(small) });
      page.cleanup();
      onPage(n, doc.numPages);
    }
  } finally {
    await task.destroy();
  }
  return pages;
}
