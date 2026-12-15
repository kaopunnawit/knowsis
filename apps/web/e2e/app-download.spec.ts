import { type Page, expect } from '@playwright/test';
import { connect, test } from './fixtures.ts';

// Where the Studio sends a person for the Knowsis App follows their system (apps/web/src/app-download.ts, #422).
// Chromium reads the system from the user agent a test sets, so each block is a visitor on that system.
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const RELEASE = 'https://github.com/kaopunnawit/knowsis/releases/latest/download';

const card = (page: Page) => page.getByRole('region', { name: 'Sign in with ChatGPT' });
const noCompanion = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));

test.describe('a Windows visitor', () => {
  test.use({ userAgent: WINDOWS });

  test('is offered the .exe and the Windows steps on AI connections', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/connections');
    await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveAttribute('href', `${RELEASE}/KnowsisApp.exe`);
    await expect(card(page)).toContainText('The ChatGPT sign-in happens in the Knowsis App, which shows Knowsis Studio in a window of its own. Download it for Windows and open it, then sign in there.');
    await expect(card(page)).toContainText('choose More info, then Run anyway');
    await expect(card(page)).not.toContainText('macOS');
    await expect(card(page).getByRole('listitem')).toHaveCount(0);
    await expect(card(page).getByText('Not connected', { exact: true })).toBeVisible();
    await expect(card(page).getByText('Local only')).toHaveCount(0);
  });
});

test.describe('a Mac visitor', () => {
  test.use({ userAgent: MAC });

  test('is offered the .dmg and the Mac steps on AI connections, with nothing about browsers', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/connections');
    await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveAttribute('href', `${RELEASE}/KnowsisApp-mac.dmg`);
    await expect(card(page)).toContainText('The ChatGPT sign-in happens in the Knowsis App, which shows Knowsis Studio in a window of its own. Download it for Mac and open it, then sign in there.');
    await expect(card(page)).toContainText('Apple silicon');
    await expect(card(page)).not.toContainText('Safari');
    await expect(card(page).locator('b', { hasText: 'To let macOS open Knowsis App:' })).toBeVisible();
    await expect(card(page).getByRole('listitem')).toContainText([/Applications folder/, /System Settings/, /Privacy & Security/, /Open Anyway/, /Touch ID/]);
    await expect(card(page)).not.toContainText('Windows');
    await expect(card(page).getByText('Not connected', { exact: true })).toBeVisible();
    await expect(card(page).getByText('Local only')).toHaveCount(0);
  });

  test('is given the steps in the question that asks how to connect an AI', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/connections');
    await page.getByRole('button', { name: 'Choose how to connect' }).click();
    const dialog = page.getByRole('dialog', { name: 'How do you want to connect an AI?' });
    await dialog.getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
    await expect(dialog.locator('b', { hasText: 'To let macOS open Knowsis App:' })).toBeVisible();
    await expect(dialog.getByRole('listitem')).toContainText([/Applications folder/, /System Settings/, /Privacy & Security/, /Open Anyway/, /Touch ID/]);
  });

  test('is offered the same .dmg on the Lecture screen', async ({ page }) => {
    await connect(page);
    await noCompanion(page);
    await page.goto('#/lecture');
    await expect(page.getByRole('link', { name: 'Download it for Mac and open it' })).toHaveAttribute('href', `${RELEASE}/KnowsisApp-mac.dmg`);
    await expect(page.getByText('Apple silicon')).toBeVisible();
    await expect(page.getByText('not from Safari yet')).toHaveCount(0);
    await expect(page.locator('b', { hasText: 'To let macOS open Knowsis App:' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Open Anyway' })).toBeVisible();
  });
});

test.describe('a Linux visitor', () => {
  test.use({ userAgent: LINUX });

  test('is sent to the Companion from source on AI connections, with no file to download', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/connections');
    await expect(card(page).getByRole('link', { name: 'Run the Companion from source' })).toHaveAttribute('href', 'https://github.com/kaopunnawit/knowsis/blob/main/companion/README.md');
    await expect(card(page)).toContainText('There is no download for this computer');
    await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveCount(0);
    await expect(card(page).getByRole('listitem')).toHaveCount(0);
    await expect(card(page).getByText('Not connected', { exact: true })).toBeVisible();
    await expect(card(page).getByText('Local only')).toHaveCount(0);
  });
});
