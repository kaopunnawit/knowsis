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

test('a link to this Studio stays in the window, and only http and https links go to the browser', async ({ page }) => {
  await page.goto('/');
  const clicked = await page.evaluate(() => {
    const links: Record<string, string> = {
      same: `${location.origin}/#/lecture`,
      http: 'http://example.com/x',
      https: 'https://example.com/x',
      mail: 'mailto:someone@example.com',
      data: 'data:text/html,hello',
    };
    const results: Record<string, { target: string; cancelled: boolean }> = {};
    for (const [name, href] of Object.entries(links)) {
      const link = Object.assign(document.createElement('a'), { href, textContent: name });
      document.body.append(link);
      let cancelled = false;
      // Stops after the Studio's own listener, so that the click goes nowhere in this test.
      const stop = (event: Event) => ((cancelled = event.defaultPrevented), event.preventDefault());
      document.addEventListener('click', stop, { once: true });
      link.click();
      results[name] = { target: link.target, cancelled };
    }
    return results;
  });
  // Same origin: the Studio's own page, left as it is. Outside: a website opens in a new window, which the App hands to
  // the browser; mail and data have no such place, so the click is cancelled.
  expect(clicked).toEqual({
    same: { target: '', cancelled: false },
    http: { target: '_blank', cancelled: false },
    https: { target: '_blank', cancelled: false },
    mail: { target: '', cancelled: true },
    data: { target: '', cancelled: true },
  });
});

test('text and a link can be dropped into a text field, and a file cannot, in a text field or elsewhere', async ({ page }) => {
  await page.goto('/');
  const refused = await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<input id="link" type="url"><textarea id="text"></textarea><div id="rich" contenteditable="true"></div><input id="file" type="file">');
    const drop = (target: Element, type: string, files: boolean) => {
      const data = new DataTransfer();
      if (files) data.items.add(new File(['%PDF-1.7'], 'lecture.pdf', { type: 'application/pdf' }));
      else data.setData('text/plain', 'https://www.youtube.com/watch?v=x');
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const both = (id: string, files: boolean) => ['dragover', 'drop'].map((type) => drop(document.querySelector(id)!, type, files));
    return {
      textIntoUrlField: both('#link', false),
      textIntoTextarea: both('#text', false),
      textIntoEditable: both('#rich', false),
      textOnPage: both('body', false),
      textOnFileInput: both('#file', false),
      fileOnFileInput: both('#file', true),
      fileIntoUrlField: both('#link', true),
      fileIntoTextarea: both('#text', true),
    };
  });
  expect(refused).toEqual({
    textIntoUrlField: [false, false],
    textIntoTextarea: [false, false],
    textIntoEditable: [false, false],
    textOnPage: [true, true],
    textOnFileInput: [true, true],
    fileOnFileInput: [false, false],
    fileIntoUrlField: [true, true],
    fileIntoTextarea: [true, true],
  });
});
