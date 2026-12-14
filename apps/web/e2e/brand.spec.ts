import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { test } from './fixtures.ts';

const asset = (file: string) => readFileSync(new URL(`../public/${file}`, import.meta.url));
const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
/** A PNG's width and height, from its IHDR chunk. */
const pngSize = (png: Buffer) => [png.subarray(1, 4).toString('latin1'), png.readUInt32BE(16), png.readUInt32BE(20)];

test('the tab icon is the mark the sidebar draws, and it loads under the Studio’s base path', async ({ page, request }) => {
  await page.goto('#/');
  const href = (link: string) => page.locator(link).evaluate((el: HTMLLinkElement) => el.href);
  const response = await request.get(await href('link[rel="icon"][type="image/svg+xml"]'));
  expect(response.headers()['content-type']).toContain('image/svg+xml');
  // The sidebar draws every shape of the file, in the file's own frame.
  const file = await response.text();
  const drawn = await page.evaluate((svg) => {
    const icon = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    const shapes = (root: Element) => [...root.querySelectorAll('path, circle, ellipse, rect, polygon, polyline, line')].map((s) => [...s.attributes].map((a) => `${s.tagName} ${a.name}=${a.value}`).join(' '));
    const side = document.querySelector('.brand svg')!;
    return { icon: shapes(icon), side: shapes(side), iconBox: icon.getAttribute('viewBox'), sideBox: side.getAttribute('viewBox') };
  }, file);
  expect(drawn.icon.length).toBeGreaterThan(0);
  expect(drawn.side).toEqual(drawn.icon);
  expect(drawn.sideBox).toBe(drawn.iconBox);
  // One colour for a light tab bar, another for a dark one.
  expect(file).toContain('prefers-color-scheme: dark');

  // The home-screen icon, and a PNG for a browser that does not read an SVG icon. Its sizes let the others prefer the SVG.
  const touch = await request.get(await href('link[rel="apple-touch-icon"]'));
  expect(pngSize(await touch.body())).toEqual(['PNG', 180, 180]);
  await expect(page.locator('link[rel="icon"][type="image/png"]')).toHaveAttribute('sizes', '32x32');
  const fallback = await request.get(await href('link[rel="icon"][type="image/png"]'));
  expect(pngSize(await fallback.body())).toEqual(['PNG', 32, 32]);
});

test('a shared link carries a title, a description and a 1200 by 630 picture at an absolute address', async ({ page }) => {
  await page.goto('#/');
  const meta = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).getAttribute('content');
  expect(await meta('og:title')).toContain('Knowsis');
  expect(await meta('og:type')).toBe('website');
  expect(await meta('og:url')).toBe('https://knowsis.vercel.app/');
  expect((await meta('og:description'))!.length).toBeGreaterThan(60);
  expect((await meta('description'))!.length).toBeGreaterThan(60);
  // With one key or the plan, the checking model is the writer's own, so neither description promises a second AI.
  for (const name of ['description', 'og:description']) {
    expect(await meta(name), name).toContain('a model checks it');
    expect(await meta(name), name).not.toContain('second AI');
  }
  expect((await meta('og:image:alt'))!.length).toBeGreaterThan(20);
  expect(await meta('twitter:card')).toBe('summary_large_image');
  expect(await meta('og:image')).toBe('https://knowsis.vercel.app/og.png');
  expect(pngSize(asset('og.png'))).toEqual(['PNG', Number(await meta('og:image:width')), Number(await meta('og:image:height'))]);
  expect(pngSize(asset('og.png'))).toEqual(['PNG', 1200, 630]);
});

test('the pictures were drawn from the mark and the share page as they are now', () => {
  // pnpm build:brand writes this hash. A mark or a share page changed without it leaves the pictures behind.
  const now = createHash('sha256').update(text('../public/favicon.svg')).update(text('../../../scripts/brand/share.html')).digest('hex');
  expect(text('../../../scripts/brand/built-from.txt').trim(), 'run pnpm build:brand').toBe(now);
});
