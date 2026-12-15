import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { openMenu, test } from './fixtures.ts';

type Data = { collections: Array<{ id: string; title: string; when: string; url: string }>; examples: Array<{ kind: string }> };
const DATA = JSON.parse(readFileSync(new URL('../../../data/gallery.json', import.meta.url), 'utf8')) as Data;

test('For MDCU holds two large buttons, each opening its Google Drive folder in a new tab, and nothing else', async ({ page, viewport }) => {
  expect(DATA.collections.map((c) => c.id)).toEqual(['handouts', 'ac-learning']);
  await page.goto('#/mdcu');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('For MDCU');
  const doors = page.locator('a.door');
  await expect(doors.locator('h2')).toHaveText(['Handout ProMax™', 'AC-based learning']);
  await expect(doors.locator('[lang="th"]')).toHaveText(['ใช้ตอนเรียน', 'ใช้ทวนก่อนสอบ']);
  for (const [i, c] of DATA.collections.entries()) {
    const door = doors.nth(i);
    expect(c.url).toMatch(/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/);
    await expect(door).toHaveAttribute('href', c.url);
    await expect(door).toHaveAttribute('target', '_blank');
    await expect(door).toHaveAttribute('rel', 'noopener');
    await expect(door).toHaveAccessibleName(/Google Drive.*\(opens in a new tab\)/);
  }
  // Large, and side by side on a wide screen, one under the other on a phone.
  const [a, b] = [await doors.nth(0).boundingBox(), await doors.nth(1).boundingBox()];
  expect(Math.min(a!.height, b!.height)).toBeGreaterThanOrEqual(140);
  if (viewport!.width >= 1000) expect(a!.y).toBe(b!.y);
  else expect(b!.y).toBeGreaterThanOrEqual(a!.y + a!.height);
  // No example site is listed here: Examples and the start screens have them.
  await expect(page.locator('a.shot')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('the menu says For MDCU, and the old Gallery address opens it', async ({ page }) => {
  await page.goto('#/gallery');
  await expect(page).toHaveURL(/#\/mdcu$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('For MDCU');
  await page.goto('#/');
  // Home is in view: a click before the change of screen lands would be undone by it.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await openMenu(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Gallery' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'For MDCU' }).click();
  await expect(page).toHaveURL(/#\/mdcu$/);
});

test('a browser without URL.canParse still opens the Studio', async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(URL, 'canParse'));
  await page.goto('#/misc');
  // The owner's own examples, whatever students have shared beside them.
  await expect(page.locator('section[aria-labelledby^="term-"] a.shot')).toHaveCount(DATA.examples.filter((e) => ['case', 'game', 'flashcard'].includes(e.kind)).length);
  await page.goto('#/mdcu');
  await expect(page.locator('a.door')).toHaveCount(2);
});
