import { checkPublishGate } from '@knowsis/core';
import { renderSpotTest } from '@knowsis/engines';
import { type SpotItem, type SpotJob, type TextRun, pageId, paperYear, photoId, readStation, spotDoc, spotLabel } from '@knowsis/pipelines';
import { fileDataUrl } from './files.ts';
import { fileUrl } from './jobs.ts';
import { openPdf, toJpeg } from './pdf.ts';

/** A spot-test station from a key's page: its questions, and the page's picture with every arrow and label. */
export interface ReadStation {
  page: number;
  items: SpotItem[];
  photo: Blob;
}

const WIDTH = 1600;
const distance = (data: Uint8ClampedArray, i: number) => 765 - data[i]! - data[i + 1]! - data[i + 2]!;

/**
 * The average colour of what is drawn in a text's box, leaving out the white paper, and whether a picture lies behind it:
 * letters never fill most of a square of their own height.
 */
function inkIn({ data, width }: ImageData, [x0, y0, x1, y1]: number[]): { ink: TextRun['ink']; behind: boolean } {
  const sum = [0, 0, 0];
  let dark = 0;
  let behind = false;
  const [left, right, top, bottom] = [Math.max(0, Math.floor(x0!)), Math.min(width, Math.ceil(x1!)), Math.max(0, Math.floor(y0!)), Math.ceil(y1!)];
  const side = bottom - top;
  for (let from = left; from < right; from += side) {
    const to = Math.min(from + side, right);
    let drawn = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = from; x < to; x++) {
        const i = (y * width + x) * 4;
        if (distance(data, i) > 60) drawn++;
        if (!(distance(data, i) > 240)) continue;
        for (const c of [0, 1, 2]) sum[c]! += data[i + c]!;
        dark++;
      }
    }
    behind ||= drawn > (to - from) * side * 0.7;
  }
  return { ink: dark ? [sum[0]! / dark, sum[1]! / dark, sum[2]! / dark] : [0, 0, 0], behind };
}

/** The box that holds everything drawn, or undefined for a blank page. */
function drawnBox({ data, width, height }: ImageData) {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (distance(data, (y * width + x) * 4) < 30) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = y;
    }
  }
  return x1 < 0 ? undefined : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Reads every station of a typed spot-test key, in the key's order. `unread` gives the pages that hold a question but
 * cannot be read for certain, or have no picture. A key whose pages mostly cannot be read is not laid out one station a
 * page, so none of it is trusted. When `signal` aborts, no further page is read.
 */
export async function readSpotPdf(bytes: Uint8Array, signal?: AbortSignal): Promise<{ stations: ReadStation[]; unread: number[] }> {
  const { task } = await openPdf(bytes);
  const doc = await task.promise;
  const stations: ReadStation[] = [];
  const unread: number[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      const context = canvas.getContext('2d')!;
      const drawn = context.getImageData(0, 0, canvas.width, canvas.height);
      // From a run's baseline, down past its descenders and up past its capitals.
      const box = ({ x, y, width, height }: Omit<TextRun, 'ink'>) => {
        const [left, bottom] = viewport.convertToViewportPoint(x, y - height * 0.3) as [number, number];
        const [right, top] = viewport.convertToViewportPoint(x + width, y + height) as [number, number];
        return [left, top, right, bottom];
      };
      const runs = (await page.getTextContent()).items.flatMap((item) => {
        if (!('str' in item) || !item.str.trim()) return [];
        const run = { text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, width: item.width, height: item.height };
        return [{ ...run, ...inkIn(drawn, box(run)) }];
      });
      const erase = (texts: TextRun[]) => {
        context.fillStyle = '#ffffff';
        for (const run of texts) {
          const [left, top, right, bottom] = box(run) as [number, number, number, number];
          context.fillRect(left - 2, top - 2, right - left + 4, bottom - top + 4);
        }
      };
      const station = readStation(runs);
      if (station && 'continues' in station && stations.at(-1)?.page === n - 1) unread.push(stations.pop()!.page);
      const readable = station && 'items' in station && !runs.some((run) => run.behind && station.typed.includes(run));
      const drawnNow = () => drawnBox(context.getImageData(0, 0, canvas.width, canvas.height));
      let photo: HTMLCanvasElement | undefined;
      if (readable) {
        // What is left after the typed text is the picture, whole: no arrow or letter can be cropped off it.
        erase(station.typed);
        const picture = drawnNow();
        if (picture) {
          photo = document.createElement('canvas');
          [photo.width, photo.height] = [picture.width, picture.height];
          photo.getContext('2d')!.drawImage(canvas, picture.x, picture.y, picture.width, picture.height, 0, 0, picture.width, picture.height);
          // A page number or a label alone is no picture.
          erase(runs);
          if (!drawnNow()) photo = undefined;
        }
      }
      if (photo && readable) stations.push({ page: n, items: station.items, photo: await toJpeg(photo) });
      else if (station) unread.push(n);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  unread.sort((a, b) => a - b);
  return unread.length < stations.length ? { stations, unread } : { stations: [], unread: [...stations.map((s) => s.page), ...unread].sort((a, b) => a - b) };
}

/** What a test is called until the tutor names it: the key's file name, read as the handouts read a mock spot test's. */
export const spotTitle = (fileName: string) =>
  spotLabel({ id: 'key', name: fileName, path: '', year: paperYear(fileName), kind: 'key', pages: [] }) ?? fileName.replace(/\.pdf$/i, '');

/** The test as one printable page. Its pictures, the key's and the handout pages it shows, are this browser's stored files: object URLs, or with `inline` data URLs, which a file can carry. */
export async function spotHtml(job: SpotJob, inline = false): Promise<string> {
  const stored: Array<[id: string, key: string]> = [
    ...job.stations.map((s): [string, string] => [photoId(s.page), `photo:${job.id}:${s.page}`]),
    ...job.written.flatMap((w) => w?.lecture ?? []).map((ref): [string, string] => [pageId(ref), `full:${job.id}:${ref.source}:${ref.page}`]),
  ];
  const urls = new Map<string, string>();
  for (const [id, key] of stored) {
    if (urls.has(id)) continue;
    const url = await (inline ? fileDataUrl(key) : fileUrl(key));
    if (!url) throw new Error(`The picture ${key} is missing from this browser, so nothing was ${inline ? 'saved' : 'printed'}. Start the test again.`);
    urls.set(id, url);
  }
  return renderSpotTest(spotDoc(job), (id) => urls.get(id));
}

/** Why a spot test cannot be printed yet, or an empty text when it can: the fact-check must be done and every high Flag must have a Review. */
export function spotPrintLock(job: SpotJob): string {
  if (!job.done.includes('factcheck')) return 'Printing waits for the fact-check.';
  const gate = checkPublishGate(job.flags, job.reviews);
  return gate.ok ? '' : `Printing stays locked until ${gate.blocking.length === 1 ? 'the high-severity flag is' : `${gate.blocking.length} high-severity flags are`} approved, edited or rejected.`;
}
