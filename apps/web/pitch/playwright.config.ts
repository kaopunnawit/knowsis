import { defineConfig, devices } from '@playwright/test';

// Takes the pitch's pictures and its backup recording from the live site (docs/pitch/README.md). Every model call is
// answered by the capture itself, so a run costs nothing and sends nothing; see `guard` in shots.ts.
// PITCH_URL is the Studio to photograph. PITCH_CHROME is a Chrome to use where Playwright's own browser is not installed.
const chrome = process.env.PITCH_CHROME;
const launchOptions = chrome ? { executablePath: chrome } : {};

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.capture\.ts$/,
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  // The live site or YouTube can drop for a moment; a capture that failed is drawn once more before the run fails.
  retries: 1,
  expect: { timeout: 20_000 },
  reporter: 'list',
  // PITCH_RESULTS keeps two runs at once from clearing each other's traces.
  outputDir: process.env.PITCH_RESULTS ?? '../../../.audit/pitch-results',
  use: { baseURL: process.env.PITCH_URL ?? 'https://knowsis.vercel.app/', reducedMotion: 'reduce' },
  projects: [
    // A slide is 16:9. Twice the pixels keeps text sharp when a picture fills one.
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, launchOptions }, testIgnore: /.*\.phone\.capture\.ts$/ },
    { name: 'phone', use: { ...devices['Pixel 7'], launchOptions }, testMatch: /.*\.phone\.capture\.ts$/ },
  ],
});
