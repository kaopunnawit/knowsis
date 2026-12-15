import { type HandoutJob, type JobFile, handoutHtml, stationId } from '@knowsis/pipelines';
import studyCss from '../../../prompts/handout/study/study.css?raw';
import studyJs from '../../../prompts/handout/study/study.js?raw';
import { IN_APP } from './companion.ts';
import { fileUrl } from './jobs.ts';
import { pictures, slug } from './job-zip.ts';

/** Base64 of bytes, built in chunks so a page with embedded slides does not overflow the call stack. */
export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Saves a file through the browser's own download, nothing uploaded. */
export function download(name: string, content: Blob | string, type = 'text/plain'): void {
  const blob = typeof content === 'string' ? new Blob([content], { type: `${type};charset=utf-8` }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Opens a page the Studio made, a deck or a case to try, in a new tab. The Knowsis App's window opens no tabs, so there
 * it covers the Studio until its Close button. The page has the keyboard when it opens (a deck's Space and arrow keys
 * work at once, and Space does not press Close). A dialog gives focus back to the button that opened it when it closes.
 */
export function openPage(url: string): void {
  if (!IN_APP) {
    window.open(url, '_blank');
    return;
  }
  const over = document.createElement('dialog');
  over.className = 'page-over';
  over.innerHTML = '<form method="dialog"><button class="btn">Close</button></form><iframe title="The page"></iframe>';
  const frame = over.querySelector('iframe')!;
  frame.src = url;
  over.addEventListener('close', () => over.remove());
  document.body.append(over);
  over.showModal();
  frame.focus();
}

export const fileStem = (job: HandoutJob) => slug(job.plan?.lecture?.title ?? job.title) || 'handout';

async function dataUrl(blob: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** A stored picture as a data URL, so the page that shows it needs no other file; undefined when it is not stored. */
export async function fileDataUrl(key: string): Promise<string | undefined> {
  const url = await fileUrl(key);
  if (!url) return undefined;
  const data = await dataUrl(await (await fetch(url)).blob());
  URL.revokeObjectURL(url);
  return data;
}

/** Stored pictures as data URLs, by name. */
async function dataUrls<Name>(stored: Array<[name: Name, key: string]>): Promise<Map<Name, string>> {
  const urls = new Map<Name, string>();
  for (const [name, key] of stored) {
    const url = await fileDataUrl(key);
    if (url) urls.set(name, url);
  }
  return urls;
}

/**
 * The interactive study page: the same A4 pages with the study layer from the handout prompt (tape targets,
 * flowchart boxes and answers hidden until tapped), as one self-contained HTML file. `missing` names each picture the
 * page asked for that this browser no longer holds; its box is left empty.
 */
async function study(job: HandoutJob) {
  const urls = await dataUrls(pictures(job));
  const missing = new Set<number | string>();
  const html = handoutHtml(
    job,
    (name) => {
      const url = urls.get(name);
      if (!url) missing.add(name);
      return url;
    },
    { css: studyCss, js: studyJs },
  );
  return { html, missing };
}

export const studyPage = async (job: HandoutJob): Promise<string> => (await study(job)).html;

/**
 * Saves the handout as its study page, one self-contained HTML file named like its other downloads. A file with an empty
 * slide box goes to other students, so a picture this browser lost stops the save and is named instead.
 */
export async function downloadStudyPage(job: HandoutJob): Promise<void> {
  const { html, missing } = await study(job);
  const [first] = missing;
  if (first !== undefined) throw new Error(`${pictureFrom(job, first)} is missing from this browser, so no web page was saved. Start the handout again.`);
  download(`${fileStem(job)}-handout.html`, html, 'text/html');
}

/** Where a picture of the handout comes from, as a person reads it: "Page 4 of lecture.pdf". */
function pictureFrom(job: HandoutJob, name: number | string): string {
  if (typeof name === 'number') return `Page ${name} of ${job.source.name}`;
  for (const file of job.papers) for (const { page } of file.stations ?? []) if (stationId(file.id, page) === name) return `Page ${page} of ${file.name}`;
  return `A past-paper photo (${name})`;
}

/** Said beside a web page file made from lecturers' files, in the words of what the Publish dialog asks consent for. */
export const SLIDES_NOTICE = 'A downloaded web page holds the lecturers’ slides. Share it only where that is permitted.';
export const SPOT_NOTICE = 'A downloaded web page holds the lecturers’ slides and the answer key’s photos. Share it only where that is permitted.';
export const COURSE_NOTICE = 'A downloaded web page is made from your course files. Share it only where that is permitted.';

/** The Job and the page images its fact-check reads, as one file for the evals harness (evals/README.md). */
export async function jobFile(job: HandoutJob): Promise<string> {
  const images = Object.fromEntries([...(await dataUrls(job.source.pages.map(({ page }): [number, string] => [page, `view:${job.id}:${page}`])))].map(([page, url]) => [String(page), url.slice(url.indexOf(',') + 1)]));
  return JSON.stringify({ version: 1, job, images } satisfies JobFile);
}

/**
 * Prints a page from a hidden frame once `ready` says it has laid itself out. Chrome names the saved PDF after the page that
 * opened the dialog, so that page takes the frame's title meanwhile. Refuses with a plain message, and prints nothing,
 * when the page never lays out or `unfit` says it would print wrong.
 */
async function printFrame(
  html: string,
  ready: (doc: Document) => boolean,
  unfit: (doc: Document) => string | undefined = () => undefined,
  style = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0',
): Promise<void> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = style;
  frame.srcdoc = html;
  document.body.append(frame);
  await new Promise((done) => frame.addEventListener('load', done, { once: true }));
  const doc = frame.contentDocument!;
  for (let i = 0; i < 600 && !ready(doc); i++) {
    await new Promise((done) => setTimeout(done, 100));
  }
  const refusal = ready(doc) ? unfit(doc) : 'The page did not finish laying out, so nothing was printed. Try again.';
  if (refusal) {
    frame.remove();
    throw new Error(refusal);
  }
  const made = IN_APP && (await madeByTheApp(doc).catch((error: unknown) => (frame.remove(), Promise.reject(error))));
  if (made) return frame.remove();
  const title = document.title;
  document.title = doc.title || title;
  try {
    frame.contentWindow!.print();
  } finally {
    document.title = title;
  }
  setTimeout(() => frame.remove(), 60_000);
}

/**
 * In the Knowsis App's window on a Mac, which prints no page in a frame, the App makes the PDF: the page the frame laid
 * out goes to it with its pictures inlined and its scripts left out, and the PDF downloads, named as Chrome names it.
 * False where the App makes none (on Windows, or in a browser): the browser's print dialog opens instead.
 */
async function madeByTheApp(doc: Document): Promise<boolean> {
  const page = doc.documentElement.cloneNode(true) as HTMLElement;
  for (const script of page.querySelectorAll('script')) script.remove();
  for (const picture of page.querySelectorAll('img[src^="blob:"]')) picture.setAttribute('src', await dataUrl(await (await fetch(picture.getAttribute('src')!)).blob()));
  const made = await fetch('/pdf', { method: 'POST', headers: { 'content-type': 'text/html' }, body: `<!doctype html>${page.outerHTML}` });
  if (made.status === 404) return false;
  if (!made.ok) throw new Error(((await made.json().catch(() => undefined)) as { detail?: string } | undefined)?.detail ?? 'The Knowsis App could not make the PDF. Try again.');
  download(`${doc.title || 'Knowsis'}.pdf`, await made.blob());
  return true;
}

/** Prints a document once its template (the handout's) has fitted every `.page` to A4. */
export const printDocument = (html: string) => printFrame(html, (doc) => [...doc.querySelectorAll('.page')].every((p) => p.hasAttribute('data-fit')));

/** Prints a deck's PDF once its page has laid out every A4 page and settled the page numbers; a page that holds more than A4 fits, or numbers that never settled, are refused. */
export const printDeckPdf = (html: string) =>
  printFrame(
    html,
    (doc) => doc.documentElement.hasAttribute('data-fitted'),
    (doc) =>
      doc.querySelector('[data-overflow]')
        ? 'A page of the PDF holds more than an A4 page fits, so nothing was printed. Shorten that page’s content, or print the deck from Knowsis Web in Chrome or Edge.'
        : doc.documentElement.hasAttribute('data-unsettled')
          ? 'The page numbers in the PDF did not settle, so nothing was printed.'
          : undefined,
  );

/** Prints a spot test once its maps are drawn and every A4 page is laid out; a page that holds more than A4 fits is named and nothing is printed. */
export const printSpotTest = (html: string) =>
  printFrame(
    html,
    (doc) => doc.documentElement.hasAttribute('data-fitted'),
    (doc) => {
      const over = [...doc.querySelectorAll('.page')].flatMap((page, i) => {
        const station = page.querySelector('.nth')?.textContent?.split(' /')[0];
        return page.hasAttribute('data-overflow') ? [`page ${i + 1}${station ? ` (${station})` : ''}`] : [];
      });
      return over.length ? `A4 cannot hold ${over.join(' or ')}, so nothing was printed.` : undefined;
    },
  );

/** Prints a case hand-in PDF once every slide page has rendered and flowchart edges are drawn at 1280×720. */
export const printCasePdf = (html: string) =>
  printFrame(
    html,
    (doc) => doc.documentElement.hasAttribute('data-ready'),
    undefined,
    'position:fixed;left:-2000px;top:0;width:1280px;height:720px;border:0;opacity:0;pointer-events:none',
  );

/** Scales the A4 pages inside a preview frame to the frame's width, so a page is never cut off at the side. */
export function fitPreview(frame: HTMLIFrameElement | undefined): void {
  const doc = frame?.contentDocument;
  if (!frame || !doc?.documentElement) return;
  doc.documentElement.style.zoom = String(Math.min(1, (frame.clientWidth - 24) / 820).toFixed(3));
}
