// Draws a thumbnail of every example, and every entry a student shared, in data/gallery.json into apps/web/public/gallery, from the live site.
// Run: pnpm build:gallery (needs Playwright's Chromium, and the network). One id as an argument redraws that one.
// The Studio's own check of the file (apps/web/src/gallery.ts) runs in pnpm check; this script only guards what it writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../apps/web/package.json', import.meta.url))('@playwright/test');
const { examples, shared = [] } = JSON.parse(readFileSync(new URL('../../data/gallery.json', import.meta.url), 'utf8'));
const out = new URL('../../apps/web/public/gallery/', import.meta.url);
const only = process.argv[2];
const chosen = [...examples, ...shared].filter((e) => !only || e.id === only);
if (!chosen.length) throw new Error(`No example or shared entry in data/gallery.json has the id "${only}".`);
// An id becomes a file name, so it may not hold a path.
for (const { id } of chosen) if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`"${id}" is not an id: lower-case letters, digits and hyphens.`);

const browser = await chromium.launch();
// A 960 x 600 window drawn at two thirds: a 640 x 400 picture, twice the width of a card.
const context = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 2 / 3, reducedMotion: 'reduce' });
for (const example of chosen) {
  const page = await context.newPage();
  const answer = await page.goto(example.url, { waitUntil: 'networkidle', timeout: 60_000 });
  if (!answer?.ok()) throw new Error(`${example.url} answered ${answer?.status()}, so no picture was drawn.`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1500);
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 78 });
  writeFileSync(new URL(`${example.id}.jpg`, out), jpeg);
  console.log(`${example.id}.jpg: ${Math.round(jpeg.length / 1024)} KB · ${await page.title()}`);
  await page.close();
}
await browser.close();
