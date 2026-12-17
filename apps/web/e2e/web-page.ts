import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, type Download, type Page, expect } from '@playwright/test';

/** What a web page file still loads from the internet: its fonts, and the diagram library of a spot test. */
const FROM_THE_INTERNET = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

/** How long a page is watched after its network went quiet. */
const AFTER_QUIET_MS = 1500;

/**
 * Reads a downloaded web page file and opens it from disk in a fresh page, as the student who is handed the file would.
 * The file must be one HTML document with its pictures inside it: no blob: address, no img/ file, and, once the page has
 * loaded and gone quiet, no request but the page itself, its inline data: pictures and the font and library hosts above.
 * So no stylesheet, script or picture beside it, and no call back to the Studio's own server, is needed or made.
 */
export async function openWebPage(download: Download, host: Pick<Browser, 'newPage'>): Promise<{ page: Page; html: string }> {
  // Saved under its own name, so the browser takes it for a web page as it does on a person's disk.
  const file = join(mkdtempSync(join(tmpdir(), 'knowsis-web-page-')), download.suggestedFilename());
  await download.saveAs(file);
  const html = readFileSync(file, 'utf8');
  expect(html).toMatch(/^<!doctype html>/i);
  expect(html.match(/<html[\s>]/gi)).toHaveLength(1);
  expect(html).not.toContain('blob:');
  expect(html).not.toMatch(/img\/[\w-]+\.(?:jpe?g|png|webp)/);
  const page = await host.newPage();
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  const address = pathToFileURL(file).href;
  await page.goto(address, { waitUntil: 'networkidle' });
  // A page that asks for something a moment after the network went quiet, as a timer or a lazy load does, is caught too.
  await page.waitForTimeout(AFTER_QUIET_MS);
  const elsewhere = asked.filter((url) => url !== address && !url.startsWith('data:') && !(url.startsWith('https:') && FROM_THE_INTERNET.includes(new URL(url).host)));
  expect(elsewhere).toEqual([]);
  return { page, html };
}

/** Whether every picture the page shows has loaded from inside the file, and there is at least one. */
export const picturesLoaded = (page: Page) =>
  page.evaluate(() => {
    const images = [...document.images].filter((image) => image.getAttribute('src'));
    return images.length > 0 && images.every((image) => image.src.startsWith('data:') && image.naturalWidth > 0);
  });
