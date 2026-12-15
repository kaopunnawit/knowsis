import { type Page, expect } from '@playwright/test';
import { openMenu, test } from './fixtures.ts';

const FILES = { 'pdf:h-del1': [37, 80, 68, 70], 'full:h-del1:1': [1, 2, 3], 'view:h-del1:1': [4, 5] };
const HANDOUT = {
  id: 'h-del1', kind: 'handout', title: 'Heme', createdAt: '2026-12-08T10:00:00.000Z', done: ['inventory'],
  source: { id: 'h-del1', name: 'heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] },
  published: { url: 'https://example.github.io/heme/', at: '2026-12-08T11:00:00.000Z' },
};
const LECTURE = {
  id: 'l-del1', kind: 'lecture', createdAt: '2026-12-08T09:00:00.000Z', source: 'file', url: 'excitability.mp4', title: 'Excitability', durationSec: 1500,
  done: ['transcribe'], windowsDone: 0, segments: [{ start: 0, end: 5, text: 'hello' }], reviews: [], log: [],
};

/** The Library of a browser that holds a published handout with its three files, and a lecture or more. */
async function library(page: Page, handout: object = HANDOUT, lectures: object[] = [LECTURE]) {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async ({ handout, lectures, files }) => {
    const { saveJob, saveLecture, putFile } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await saveJob(handout as never);
    for (const lecture of lectures) await saveLecture(lecture as never);
    for (const [key, bytes] of Object.entries(files)) await putFile(key, new Uint8Array(bytes));
  }, { handout, lectures, files: FILES });
  await page.reload();
  await expect(page.locator('.row')).toHaveCount(1 + lectures.length);
}

/** Deletes a Job from its Library row, through the dialog. */
async function remove(page: Page, title: string) {
  await page.getByRole('button', { name: `Delete ${title}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

/** What the browser holds: the ids of its Jobs, and the bytes of each of the handout's files that is still stored. */
const stored = (page: Page) =>
  page.evaluate(async (keys) => {
    const { listAllJobs, fileBytes } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const files: Record<string, number[]> = {};
    for (const key of keys) await fileBytes(key).then((bytes: Uint8Array) => (files[key] = [...bytes]), () => undefined);
    return { jobs: (await listAllJobs()).map((j: { id: string }) => j.id), files };
  }, Object.keys(FILES));

const everything = { jobs: ['h-del1', 'l-del1'], files: FILES };

test('a Job deleted from the Library leaves this browser with its files, and Undo brings all of it back', async ({ page }) => {
  await library(page);
  const dialog = page.getByRole('dialog');

  // Cancel deletes nothing.
  await page.getByRole('button', { name: 'Delete Heme' }).click();
  await expect(dialog.getByRole('heading')).toHaveText('Delete this handout?');
  await expect(dialog).toContainText('“Heme” and its files are removed from this browser.');
  await expect(dialog).toContainText('Its published page stays online.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(await stored(page)).toEqual(everything);

  await page.getByRole('button', { name: 'Delete Heme' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.row b')).toHaveText(['Excitability']);
  const said = page.locator('.toast');
  await expect(said).toContainText('Deleted the handout “Heme”.');
  await expect(said).toBeInViewport();
  expect(await stored(page)).toEqual({ jobs: ['l-del1'], files: {} });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await said.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  await expect(said).toHaveText('Put back the handout “Heme”.');
  await expect(page.locator('.row', { hasText: 'Heme' })).toBeFocused();
  // Enter held down on Undo repeats on what the keyboard is on next: it opens nothing.
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/library/);
  expect(await stored(page)).toEqual(everything);
  await expect(said).toHaveCount(0, { timeout: 8_000 });
  await expect(page.locator('.row', { hasText: 'Heme' }).locator('.meta').first()).toHaveText('Handout · 1 of 8 Stages done');
});

test('a Job a tab is running is not deleted, and the Library says why and keeps the Undo it was offering', async ({ page }) => {
  await library(page);
  await remove(page, 'Heme');
  // Another run holds the lecture's lock, as a tab that is transcribing it does.
  await page.evaluate(() => void navigator.locks.request('knowsis-job-l-del1', () => new Promise(() => undefined)));
  await page.getByRole('button', { name: 'Delete Excitability' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Delete this lecture?');
  await expect(dialog).not.toContainText('published');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.inset[role=status]')).toHaveText('The lecture “Excitability” is running. Delete it when the run ends.');
  await expect(page.locator('.row b')).toHaveText(['Excitability']);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  expect(await stored(page)).toEqual(everything);
});

test('a delete of a Job that is already gone offers no Undo, and Undo leaves a Job that is back as it is', async ({ page, context }) => {
  await library(page);
  const other = await context.newPage();
  await other.goto('#/library');
  await expect(other.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  await remove(page, 'Heme');
  // The other tab still lists the handout. Its delete finds nothing to remove, so it has nothing to put back.
  await remove(other, 'Heme');
  await expect(other.locator('.row b')).toHaveText(['Excitability']);
  await expect(other.locator('.toast')).toHaveCount(0);
  await expect(other.locator('.inset[role=status]')).toHaveText('The handout “Heme” was already deleted.');
  await expect(other.locator('.inset[role=status]')).toBeFocused();

  // A newer copy of the handout arrives before Undo: Undo does not write the deleted one over it.
  await page.evaluate(async (newer) => {
    const { saveJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await saveJob(newer as never);
  }, { ...HANDOUT, title: 'Heme, newer' });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme, newer', 'Excitability']);
  await expect(page.locator('.toast')).toHaveText('The handout “Heme” is already back.');
  expect(await stored(page)).toEqual({ jobs: ['h-del1', 'l-del1'], files: {} });
});

test('a long title with no spaces stays inside the dialog, and the Undo line covers no row', async ({ page }) => {
  const title = 'GI_secretion_and_motility_'.repeat(5);
  const lectures = Array.from({ length: 6 }, (_, i) => ({ ...LECTURE, id: `l-del${i + 1}`, title: `Lecture ${i + 1}` }));
  await library(page, { ...HANDOUT, title }, lectures);
  await page.getByRole('button', { name: `Delete ${title}` }).click();
  const dialog = page.getByRole('dialog');
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.toast')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const [line, last] = [await page.locator('.toast').boundingBox(), await page.locator('.row').last().boundingBox()];
  expect(last!.y + last!.height).toBeLessThanOrEqual(line!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // A delete refused at the end of the list says why where the person can see it.
  const n = (await page.locator('.row b').last().textContent())!.replace('Lecture ', '');
  await page.evaluate((id) => void navigator.locks.request(`knowsis-job-${id}`, () => new Promise(() => undefined)), `l-del${n}`);
  await remove(page, `Lecture ${n}`);
  await expect(page.locator('.inset[role=status]')).toContainText('is running');
  await expect(page.locator('.inset[role=status]')).toBeInViewport();
});

test('the Undo line stays under the open menu, and an Undo that cannot run yet stays on offer', async ({ page }) => {
  await library(page);
  await remove(page, 'Heme');
  await expect(page.locator('.toast')).toBeVisible();
  // Another tab holds the handout's lock for a moment, as its own delete or run attempt does.
  await page.evaluate(() => void navigator.locks.request('knowsis-job-h-del1', () => new Promise((free) => ((window as never as { free: unknown }).free = free))));
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.inset[role=status]')).toHaveText('The handout “Heme” is in use in another tab. Try Undo again.');
  await expect(page.locator('.row b')).toHaveText(['Excitability']);
  await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.evaluate(() => (window as never as { free: () => void }).free());
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  expect(await stored(page)).toEqual(everything);

  await remove(page, 'Heme');
  await openMenu(page);
  // Playground is inside the Miscellaneous group, which is folded here.
  await page.getByRole('complementary', { name: 'Knowsis' }).getByText('Miscellaneous', { exact: true }).click();
  await page.getByRole('complementary', { name: 'Knowsis' }).getByRole('link', { name: /^Playground/ }).click();
  await expect(page).toHaveURL(/#\/playground/);
});

test('a delete from a list that is out of date removes the files the stored Job has by now', async ({ page }) => {
  await library(page);
  // Another tab has added a page to the handout since this Library listed it.
  await page.evaluate(async (grown) => {
    const { saveJob, putFile } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await saveJob(grown as never);
    await putFile('full:h-del1:2', new Uint8Array([9]));
    await putFile('view:h-del1:2', new Uint8Array([8]));
  }, { ...HANDOUT, source: { ...HANDOUT.source, pageCount: 2, pages: [...HANDOUT.source.pages, { page: 2, text: 'Porphyrias', landscape: true }] } });
  const later = () =>
    page.evaluate(async () => {
      const { fileUrl } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
      return [Boolean(await fileUrl('full:h-del1:2')), Boolean(await fileUrl('view:h-del1:2'))];
    });
  await remove(page, 'Heme');
  await expect(page.locator('.toast')).toBeVisible();
  expect(await later()).toEqual([false, false]);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  expect(await later()).toEqual([true, true]);
});

for (const where of ['a short list', 'the middle of a long list', 'the end of a long list'] as const) {
  test(`two quick taps on Undo in ${where} put the Job back once and reach no row`, async ({ page, hasTouch }) => {
    const lectures = Array.from({ length: where === 'a short list' ? 2 : 12 }, (_, i) => ({ ...LECTURE, id: `l-del${i + 1}`, title: `Lecture ${i + 1}` }));
    await library(page, HANDOUT, lectures);
    await remove(page, 'Heme');
    const undo = page.locator('.toast').getByRole('button', { name: 'Undo' });
    await expect(undo).toBeVisible();
    await page.evaluate((y) => window.scrollTo(0, y), where === 'the middle of a long list' ? 200 : where === 'the end of a long list' ? 99_999 : 0);
    const box = (await undo.boundingBox())!;
    const tap = () => (hasTouch ? page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2) : page.mouse.click(box.x + box.width / 2, box.y + box.height / 2));
    await tap();
    // The row is back and the line has changed: the second tap lands on whatever is at that spot now.
    await expect(page.locator('.toast')).toHaveText('Put back the handout “Heme”.');
    await tap();
    await page.waitForTimeout(250);
    await tap();
    await expect(page.locator('.row')).toHaveCount(1 + lectures.length);
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page).toHaveURL(/#\/library/);
    expect((await stored(page)).files).toEqual(FILES);
    // Once the list has settled, a row answers a tap again.
    await page.getByRole('button', { name: 'Delete Heme' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
}

test('an Undo that finishes after another delete leaves that delete its Undo', async ({ page }) => {
  await library(page);
  await remove(page, 'Heme');
  // The handout's lock is slow to come, as storage under load is.
  await page.evaluate(() => {
    const real = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
    (navigator.locks as never as { request: unknown }).request = (name: string, ...rest: unknown[]) =>
      name === 'knowsis-job-h-del1' ? new Promise((go) => setTimeout(go, 1500)).then(() => real(name, ...rest)) : real(name, ...rest);
  });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Delete Excitability' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Deleted the lecture “Excitability”.');
  await expect(page.locator('.row b')).toHaveText(['Heme']);
  await page.waitForTimeout(500);
  await expect(page.locator('.toast')).toContainText('Deleted the lecture “Excitability”.');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
});

test('a delete removes the files of the listed Job and of the stored one, whichever names more', async ({ page }) => {
  const two = { ...HANDOUT, source: { ...HANDOUT.source, pageCount: 2, pages: [...HANDOUT.source.pages, { page: 2, text: 'Porphyrias', landscape: true }] } };
  await library(page, two);
  // Another tab has stored the handout with one page fewer since this Library listed it; the second page's files are still here.
  await page.evaluate(async (shorter) => {
    const { saveJob, putFile } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await putFile('full:h-del1:2', new Uint8Array([9]));
    await saveJob(shorter as never);
  }, HANDOUT);
  await remove(page, 'Heme');
  await expect(page.locator('.toast')).toBeVisible();
  expect(await page.evaluate(async () => Boolean(await (await import(/* @vite-ignore */ '/knowsis/src/jobs.ts')).fileUrl('full:h-del1:2')))).toBe(false);
});

test('the rows still take no tap when a slow list brings the row back', async ({ page }) => {
  await library(page);
  await remove(page, 'Heme');
  // Reading the list again is slow, as on a phone with a full Library; the page notes whether the rows took taps when the row came back.
  await page.evaluate(() => {
    const real = IDBObjectStore.prototype.getAllKeys;
    IDBObjectStore.prototype.getAllKeys = function (...args) {
      for (const end = performance.now() + 300; performance.now() < end; );
      return real.apply(this, args);
    };
    const rows = document.querySelector('.rows')!;
    new MutationObserver(() => {
      if (rows.querySelectorAll('.row').length === 2) (window as never as { held: boolean }).held ??= rows.classList.contains('settling');
    }).observe(rows, { childList: true });
  });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  expect(await page.evaluate(() => (window as never as { held: boolean }).held)).toBe(true);
});

test('an Undo that storage refuses says so, stays on offer, and leaves the rows working', async ({ page }) => {
  await library(page);
  await remove(page, 'Heme');
  // The second write fails once, as a disk that fills up partway makes it.
  await page.evaluate(() => {
    const real = IDBObjectStore.prototype.put;
    let writes = 0;
    IDBObjectStore.prototype.put = function (...args) {
      if (++writes < 2) return real.apply(this, args);
      IDBObjectStore.prototype.put = real;
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
  });
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' });
  await undo.click();
  await expect(page.getByRole('alert')).toHaveText('The handout “Heme” could not be put back: The quota has been exceeded. Try Undo again.');
  await expect(page.locator('.row b')).toHaveText(['Excitability']);
  // The attempt leaves nothing half written.
  expect(await stored(page)).toEqual({ jobs: ['l-del1'], files: {} });
  // The rows answer again, and the second Undo brings everything back and takes its own alert away.
  await page.getByRole('button', { name: 'Delete Excitability' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await undo.click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await stored(page)).toEqual(everything);
});

test('an Import error stays on screen through a delete and its Undo', async ({ page }) => {
  await library(page);
  await page.getByLabel('Import ZIP').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  const error = page.getByRole('alert');
  await expect(error).toContainText('Nothing was imported.');
  await remove(page, 'Heme');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveText(['Heme', 'Excitability']);
  await expect(error).toContainText('Nothing was imported.');
});

test('a deck or case that was previewed leaves no saved progress behind when its Job is deleted, and no other Job loses any', async ({ page }) => {
  const source = { id: 'src', name: 'heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] };
  const at = '2026-12-08T10:00:00.000Z';
  const deck = { id: 'd-del1', kind: 'deck', createdAt: at, done: ['plan'], course: 'Heme deck', brand: 'Peer support', sources: [source] };
  const other = { ...deck, id: 'd-del10', createdAt: '2026-12-08T09:00:00.000Z', course: 'Other deck' };
  const kase = { id: 'c-del1', kind: 'case', createdAt: '2026-12-08T08:00:00.000Z', done: ['web'], course: 'Heme case', text: 'A case.', sources: [source] };
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async ({ deck, other, kase }) => {
    const { saveDeck, saveCase } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await saveDeck(deck as never);
    await saveDeck(other as never);
    await saveCase(kase as never);
    // What a previewed deck or case writes, by its key (`deck-<id>`, `case-<id>`), and what is not a Job's.
    for (const key of ['deck-d-del1:deck:state', 'deck-d-del1:deck:flows', 'deck-d-del1:deck:pos', 'deck-d-del1:tutor:sel', 'case-c-del1:pos', 'case-c-del1:rev', 'deck-d-del10:deck:state', 'knowsis.profile']) localStorage.setItem(key, '{}');
  }, { deck, other, kase });
  await page.reload();
  await expect(page.locator('.row')).toHaveCount(3);
  const keys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => /^(deck-|case-|knowsis\.profile$)/.test(k)).sort());

  await remove(page, 'Heme deck');
  await expect(page.locator('.row')).toHaveCount(2);
  expect(await keys()).toEqual(['case-c-del1:pos', 'case-c-del1:rev', 'deck-d-del10:deck:state', 'knowsis.profile']);
  await remove(page, 'Heme case');
  await expect(page.locator('.row')).toHaveCount(1);
  expect(await keys()).toEqual(['deck-d-del10:deck:state', 'knowsis.profile']);
});
