import { type Page, expect } from '@playwright/test';
import { CORS, SIGNED_OUT, connect, test } from './fixtures.ts';

// Chrome asks a person before a page from the internet reaches an app on their own computer. A page it refuses cannot
// tell that from no Knowsis App at all, so the Studio reads the browser's answer and says which it is (#61). The dev
// server is itself on this computer, which Chrome lets through without asking, so a test refuses the requests as
// Chrome would and sets what Chrome says about the permission.

const BLOCKED = 'Your browser is blocking this page from reaching the Knowsis App on this computer.';
const HOW = 'To allow it in Chrome, click the icon at the left of the address bar, choose Site settings, and set Apps on device (Local network access in an older Chrome) to Allow.';
const ASKING = 'Your browser is asking whether this page may reach apps on this computer. Choose Allow so this page can reach the Knowsis App.';
const NOT_RUNNING = 'The Knowsis App is not running on this computer.';
// Where no App answers, the ChatGPT card and question send a person to the App, where the sign-in happens (ADR 0007).
const GET_APP = 'The ChatGPT sign-in happens in the Knowsis App';

const card = (page: Page) => page.getByRole('region', { name: 'Sign in with ChatGPT' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'How do you want to connect an AI?' });
const COMPANION = 'http://127.0.0.1:8780/**';

/** Chrome's refusal: the request fails at once, as it does with no App listening. */
const refused = (page: Page) => page.route(COMPANION, (route) => route.abort('accessdenied'));

/** The Knowsis App, which answers once the browser lets the page through. */
async function app(page: Page) {
  await page.unroute(COMPANION);
  await page.route(COMPANION, (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path === '/health' ? { ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' } : path === '/chatgpt' ? SIGNED_OUT : { gpus: [], auto: null, whisperCpp: [] };
    return route.fulfill({ json: body, headers: CORS });
  });
}

/** What Chrome says about this page reaching this computer, set as a person sets it in Site settings. */
async function chromeSays(page: Page, baseURL: string | undefined, setting: 'denied' | 'granted') {
  const cdp = await page.context().newCDPSession(page);
  // Without the test's own browser context, the setting would go to the browser's default one.
  const { browserContextId } = (await cdp.send('Target.getTargetInfo')).targetInfo;
  await cdp.send('Browser.setPermission', { permission: { name: 'loopback-network' }, setting, origin: new URL(baseURL!).origin, browserContextId });
}

test('a browser that blocks the page is named on AI connections and in the question, with how to allow it, and the App is found once allowed', async ({ page, baseURL }) => {
  await chromeSays(page, baseURL, 'denied');
  await refused(page);
  await page.goto('#/connections');
  await expect(card(page)).toContainText(BLOCKED);
  await expect(card(page)).toContainText(HOW);
  await expect(card(page)).not.toContainText(GET_APP);
  // The App may well be on this computer, so the card offers no download.
  await expect(card(page).locator('a.btn')).toHaveCount(0);
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  await expect(card(page).getByText('Not connected', { exact: true })).toBeVisible();
  await expect(card(page).getByText('Local only')).toHaveCount(0);

  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await expect(dialog(page)).toContainText(`${BLOCKED} ${HOW}`);
  await expect(dialog(page)).not.toContainText(GET_APP);
  await expect(dialog(page).locator('a.btn')).toHaveCount(0);

  // The person chooses Allow in Site settings: the page finds the App with no reload.
  await app(page);
  await chromeSays(page, baseURL, 'granted');
  await expect(dialog(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  await expect(dialog(page)).not.toContainText(BLOCKED);
});

test('the Lecture screen names a browser that blocks the page in place of the download', async ({ page, baseURL }) => {
  await connect(page);
  await chromeSays(page, baseURL, 'denied');
  await refused(page);
  await page.goto('#/lecture');
  const note = page.getByText('is transcribed on this computer by the Knowsis™ App');
  await expect(note).toContainText(`${BLOCKED} ${HOW}`);
  await expect(note.getByRole('link')).toHaveCount(0);
  await expect(page.getByText('then reload this page')).toHaveCount(0);
});

test('a browser asking whether the page may reach this computer says so, not that the App is missing, and the App is found once allowed', async ({ page }) => {
  // Chrome holds each request while its question waits for an answer.
  await page.route(COMPANION, () => {});
  await page.goto('#/connections');
  await expect(card(page)).toContainText(ASKING);
  await expect(card(page)).not.toContainText(GET_APP);
  await expect(card(page).locator('a.btn')).toHaveCount(0);

  // The question about how to connect, and the Lecture screen, say the same and offer no download.
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await expect(dialog(page)).toContainText(ASKING);
  await expect(dialog(page)).not.toContainText(GET_APP);
  await expect(dialog(page).locator('a.btn')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toBeHidden();
  await page.goto('#/lecture');
  // The card is gone once the Lecture screen is drawn, so the words that follow are that screen's.
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByText(ASKING)).toBeVisible();
  await expect(page.getByText(NOT_RUNNING)).toHaveCount(0);
  await page.goto('#/connections');
  await expect(card(page)).toContainText(ASKING);

  await app(page);
  await page.context().grantPermissions(['local-network-access']);
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  await expect(card(page)).not.toContainText(ASKING);
});

test.describe('a browser that allows the page', () => {
  test.use({ permissions: ['local-network-access'] });

  test('says the App is not running when none answers, as before', async ({ page }) => {
    await page.route(COMPANION, (route) => route.abort('connectionrefused'));
    await page.goto('#/connections');
    await expect(card(page)).toContainText(GET_APP);
    await expect(card(page).locator('a.btn')).toHaveCount(1);
  });
});

test.describe('on a Mac', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36' });

  test('a browser that blocks the page is not told the steps of the App’s first run, which are for an App that is not there', async ({ page, baseURL }) => {
    await chromeSays(page, baseURL, 'denied');
    await refused(page);
    await page.goto('#/connections');
    await expect(card(page)).toContainText(BLOCKED);
    await expect(card(page).locator('ol.first-run')).toHaveCount(0);
    await page.goto('#/lecture');
    await expect(page.getByText(BLOCKED)).toBeVisible();
    await expect(page.locator('ol.first-run')).toHaveCount(0);
  });
});
