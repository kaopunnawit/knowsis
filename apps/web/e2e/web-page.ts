import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, type Download, type Page, expect } from '@playwright/test';

/** What a web page file still loads from the internet: its fonts, and the diagram library of a spot test. */
const FROM_THE_INTERNET = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

/**
 * Reads a downloaded web page file and opens it from disk in a fresh page, as the student who is handed the file would.
 * The file must be one HTML document with its pictures inside it: no blob: address, no img/ file, and no request to
 * anything but the font and library hosts above, so the Studio's own server is never needed.
 */
export async function openWebPage(download: Download, host: Pick<Browser, 'newPage'>): Promise<{ page: Page; html: string }> {
  // Saved under its own name, so the browser takes it for a web page as it does on a person's disk.
  const file = join(mkdtempSync(join(tmpdir(), 'knowsis-web-page-')), download.suggestedFilename());
  await download.saveAs(file);
  const html = readFileSync(file, 'utf8');
  if (process.env.KEEP_PAGES) copyFileSync(file, join(process.env.KEEP_PAGES, download.suggestedFilename()));
  expect(html).toMatch(/^<!doctype html>/i);
  expect(html.match(/<html[\s>]/gi)).toHaveLength(1);
  expect(html).not.toContain('blob:');
  expect(html).not.toMatch(/img\/[\w-]+\.(?:jpe?g|png|webp)/);
  const page = await host.newPage();
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await page.goto(pathToFileURL(file).href);
  expect(asked.filter((url) => !/^(file|data):/.test(url) && !FROM_THE_INTERNET.includes(new URL(url).host))).toEqual([]);
  return { page, html };
}

/** Whether every picture the page shows has loaded from inside the file, and there is at least one. */
export const picturesLoaded = (page: Page) =>
  page.evaluate(() => {
    const images = [...document.images].filter((image) => image.getAttribute('src'));
    return images.length > 0 && images.every((image) => image.src.startsWith('data:') && image.naturalWidth > 0);
  });
