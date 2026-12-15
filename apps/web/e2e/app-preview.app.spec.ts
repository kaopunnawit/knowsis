import { expect } from '@playwright/test';
import { test } from './fixtures.ts';

// The Knowsis App's window opens no tabs, so a deck or a case to try opens over the Studio, with a Close button
// (files.ts openPage; the website's new tab is case-studio.spec.ts's). The Studio module is loaded as the dev server
// serves it.
test('in the App a page to try covers the Studio until Close, and opens no tab', async ({ page }) => {
  await page.goto('/');
  const popups: string[] = [];
  page.on('popup', (popup) => popups.push(popup.url()));
  await page.evaluate(() => import(/* @vite-ignore */ '/src/files.ts').then((files: { openPage(url: string): void }) => files.openPage('/lecture-kit.html')));
  const over = page.locator('dialog.page-over[open]');
  await expect(over.locator('iframe')).toHaveAttribute('src', '/lecture-kit.html');
  await expect(page.frameLocator('dialog.page-over iframe').locator('body')).not.toBeEmpty();
  const box = await over.boundingBox();
  expect(box && [box.width, box.height]).toEqual([1280, 860]);
  await over.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog.page-over')).toHaveCount(0);
  expect(popups).toEqual([]);
});

test('a page opened over the Studio has the keyboard, and Close returns it to the button that opened it', async ({ page }) => {
  await page.goto('/');
  // A page that writes the last key it was sent into its title, as a deck's keys reach the deck.
  await page.evaluate(() => {
    const button = Object.assign(document.createElement('button'), { id: 'opener', textContent: 'Preview' });
    document.body.append(button);
    button.focus();
    const html = '<title>none</title><script>addEventListener("keydown", (event) => (document.title = event.key))</script>';
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    return import(/* @vite-ignore */ '/src/files.ts').then((files: { openPage(url: string): void }) => files.openPage(url));
  });
  const frame = page.frameLocator('dialog.page-over iframe');
  await expect(frame.locator('body')).toBeAttached();
  await expect(page.locator('dialog.page-over iframe')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.frames().find((f) => f !== page.mainFrame())?.title()).toBe('ArrowRight');
  await page.keyboard.press('Space'); // the deck's own key: it must not press Close
  await expect(page.locator('dialog.page-over[open]')).toHaveCount(1);
  await page.locator('dialog.page-over').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog.page-over')).toHaveCount(0);
  await expect(page.locator('#opener')).toBeFocused();
});
