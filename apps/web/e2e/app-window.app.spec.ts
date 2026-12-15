import { expect } from '@playwright/test';
import { test } from './fixtures.ts';

// The Studio as the Knowsis App serves it, in the App's own window (ADR 0007). The window shows only the Studio and has
// no Back button, so nothing a person clicks or drops may take its place.

test('a link to a website opens beside the Studio, and a link to a file on this computer opens nowhere', async ({ context, page }) => {
  await context.route('https://example.com/**', (route) => route.fulfill({ body: 'another site' }));
  await page.goto('/');
  const home = page.url();
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<a id="site" href="https://example.com/x">site</a> <a id="file" href="file:///etc/hosts">file</a>');
  });
  // Chrome itself opens no file from a website; the App's web view would hand a link that asks for a new window to the
  // person's computer, so the Studio cancels the click.
  const cancelled = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        document.addEventListener('click', (event) => resolve(event.defaultPrevented), { once: true });
        document.querySelector<HTMLElement>('#file')!.click();
      }),
  );
  expect(cancelled).toBe(true);
  expect(page.url()).toBe(home);
  const [site] = await Promise.all([page.waitForEvent('popup'), page.click('#site')]);
  await site.waitForLoadState();
  expect(site.url()).toBe('https://example.com/x');
  expect(page.url()).toBe(home);
});

test('a file dropped outside a file input is refused, and one dropped on a file input is not', async ({ page }) => {
  await page.goto('/');
  // A drop the page does not refuse is the browser's to act on, and a web view then opens the file in place of the Studio.
  const refused = await page.evaluate(() => {
    const input = Object.assign(document.createElement('input'), { type: 'file' });
    document.body.append(input);
    const drop = (target: Element, type: string) => {
      const data = new DataTransfer();
      data.items.add(new File(['%PDF-1.7'], 'lecture.pdf', { type: 'application/pdf' }));
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return { page: [drop(document.body, 'dragover'), drop(document.body, 'drop')], input: [drop(input, 'dragover'), drop(input, 'drop')] };
  });
  expect(refused).toEqual({ page: [true, true], input: [false, false] });
});
