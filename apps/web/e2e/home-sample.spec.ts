import { readFileSync } from 'node:fs';
import { type Page, type Route, expect } from '@playwright/test';
import { CORS, connect, geminiJson, test } from './fixtures.ts';

const base64 = (file: string) => readFileSync(new URL(`../public/samples/${file}`, import.meta.url)).toString('base64');

/** Slide numbers are read from the page images; the planner's provider is out of credit, so a run stops after sending the PDF to the planner. */
async function mockModels(page: Page): Promise<string[]> {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const body = route.request().postDataJSON() as { contents: Array<{ parts: Array<{ text?: string }> }> };
    const asked = body.contents.flatMap((c) => c.parts).flatMap((p) => [...(p.text ?? '').matchAll(/^PDF page (\d+):$/gm)].map((m) => Number(m[1])));
    await route.fulfill({ json: geminiJson({ pages: asked.map((n) => ({ page: n, printed: n === 1 ? null : String(n) })) }), headers: CORS });
  });
  const planner: string[] = [];
  await page.route('https://api.anthropic.com/**', async (route) => {
    planner.push(route.request().postData() ?? '');
    await route.fulfill({ status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, headers: CORS });
  });
  return planner;
}
const handouts = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => { const open = indexedDB.open('synapse-jobs'); open.onsuccess = () => done(open.result); });
    return new Promise<number>((done) => { const count = db.transaction('jobs').objectStore('jobs').count(); count.onsuccess = () => done(count.result); });
  });

test('one tap on Home starts the Medicine sample handout, and a reload starts nothing more', async ({ page }) => {
  const planner = await mockModels(page);
  await page.goto('#/');
  const samples = page.locator('.hero .try');
  await expect(samples.getByRole('link')).toHaveText(['Biology', 'Medicine', 'Physics']);
  await samples.getByRole('link', { name: 'Try the Medicine sample handout' }).click();

  await expect(page.locator('.row', { hasText: 'cardiac-cycle.pdf' })).toContainText('10 pages · lecture handout', { timeout: 30_000 });
  await expect(page.getByRole('alert')).toContainText('Anthropic says this account has no credit left');
  expect(planner.some((body) => body.includes(base64('cardiac-cycle.pdf')))).toBe(true);
  // The sample has left the address, so neither a reload nor a shared link starts another handout.
  await expect(page).toHaveURL(/#\/handout$/);
  expect(await handouts(page)).toBe(1);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('cardiac-cycle');
  await page.waitForTimeout(1500);
  expect(await handouts(page)).toBe(1);
});

test('a sample tapped while another is being made opens that one and starts nothing more', async ({ page }) => {
  await mockModels(page);
  // The planner is kept waiting, so the first sample stays in its plan Stage.
  const waiting: Route[] = [];
  const hold = (route: Route) => void waiting.push(route);
  await page.route('https://api.anthropic.com/**', hold);
  await page.goto('#/');
  await page.getByRole('link', { name: 'Try the Medicine sample handout' }).click();
  await expect(page.locator('.row', { hasText: 'cardiac-cycle.pdf' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => waiting.length).toBe(1);
  await page.goBack();
  await page.getByRole('link', { name: 'Try the Physics sample handout' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'still being made' })).toHaveText('“cardiac-cycle” is still being made, so the Physics sample was not started.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('cardiac-cycle');
  await expect(page).toHaveURL(/#\/handout$/);
  expect(await handouts(page)).toBe(1);
  expect(waiting.length).toBe(1);

  // The planner answers that the account has no credit, so the run stops: the notice gives way to the reason.
  await page.unroute('https://api.anthropic.com/**', hold);
  await waiting[0]!.fallback();
  await expect(page.getByRole('alert')).toContainText('Anthropic says this account has no credit left');
  await expect(page.getByRole('status').filter({ hasText: 'still being made' })).toHaveCount(0);
});

test('says the sample is loading, and shows why when it does not load, on the first screen of a phone', async ({ page }) => {
  await mockModels(page);
  await page.setViewportSize({ width: 390, height: 844 });
  let answer = (_status: number) => {};
  const held = new Promise<number>((done) => (answer = done));
  await page.route(/samples\/cardiac-cycle\.pdf/, async (route) => route.fulfill({ status: await held, body: 'gone' }));
  await page.goto('#/');
  await page.getByRole('link', { name: 'Try the Medicine sample handout' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveText('Loading the Medicine sample…');
  // Meanwhile the form's own samples cannot start a second handout.
  await expect(page.getByRole('button', { name: 'Medicine' })).toBeDisabled();
  answer(404);
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText('The Medicine sample did not load (HTTP 404).');
  // The page stops with the reason at its lower edge, to within a fraction of a pixel.
  await expect(alert).toBeInViewport({ ratio: 0.95 });
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Medicine' })).toBeEnabled();
  expect(await handouts(page)).toBe(0);
});

test('an address that names no known sample opens the Handout screen as usual', async ({ page }) => {
  const planner = await mockModels(page);
  await page.goto('#/handout?sample=not-a-sample');
  await expect(page.getByRole('heading', { name: 'Start from a lecture PDF' })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(planner).toHaveLength(0);
  expect(await handouts(page)).toBe(0);
});

test('Home offers no samples until the Preset’s AI is connected, and offers them on Knowsis’s Claude', async ({ page }) => {
  await page.goto('#/');
  await expect(page.locator('.hero .status')).toContainText('No AI is connected yet');
  await expect(page.locator('.hero .try')).toHaveCount(0);
  // A sample runs the writer and the verifier, so one connected provider of Best quality's two is not enough.
  await page.evaluate(() => {
    localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best' }));
    localStorage.setItem('synapse.connections', JSON.stringify({ google: { apiKey: 'AIza-e2e' } }));
  });
  await page.reload();
  await expect(page.locator('.hero .status')).toContainText('One more step');
  await expect(page.locator('.hero .try')).toHaveCount(0);

  await page.route('**/api/hosted', (route) => route.fulfill({ json: { provider: 'anthropic' } }));
  await page.reload();
  await expect(page.locator('.hero .status')).toContainText('Ready');
  await expect(page.locator('.hero .status')).not.toContainText('One more step');
  await expect(page.locator('.hero .try').getByRole('link')).toHaveCount(3);
});

test('on Automatic, one key is enough for the samples, and a Role a handout needs that nothing fills hides them', async ({ page }) => {
  await page.goto('#/');
  // No transcriber with an Anthropic key alone, and a handout never asks for one.
  await page.evaluate(() => localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' } })));
  await page.reload();
  await expect(page.locator('.hero .status')).toContainText(/Ready.*No transcriber yet/);
  await expect(page.locator('.hero .try').getByRole('link')).toHaveCount(3);

  // gpt-oss reads no images, so a local server that lists only it fills neither the verifier nor the vision.
  await page.evaluate(() => {
    localStorage.setItem('synapse.connections', JSON.stringify({ local: { baseURL: 'http://localhost:11434/v1' } }));
    localStorage.setItem('synapse.ai', JSON.stringify({ localModels: ['gpt-oss:20b'] }));
  });
  await page.reload();
  await expect(page.locator('.hero .status')).toContainText('Nothing you connected can fill the verifier and vision.');
  await expect(page.locator('.hero .try')).toHaveCount(0);
});
