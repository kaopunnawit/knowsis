import { defineConfig, devices } from '@playwright/test';

// Screens are checked at desktop and phone width against the dev server; model APIs are mocked per test.
// The dev server the tests open. It is also their proxy: see `proxy` below.
const SERVER = 'http://localhost:5173';
// The Studio as the Knowsis App serves it (`--mode app`, what `pnpm build:app` builds), at its address's root, for the
// specs named app-*.app.spec.ts.
const APP = 'http://localhost:5174';
// E2E_REAL_FONTS=1 lets the font hosts through, for a run whose pictures must show the real faces.
const DIRECT = `localhost,127.0.0.1${process.env.E2E_REAL_FONTS === '1' ? ',fonts.googleapis.com,fonts.gstatic.com' : ''}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  // The runner shares its PC with other test runs and local models, so there an assertion and a test get three times the default wait.
  ...(process.env.CI ? { timeout: 90_000, expect: { timeout: 15_000 } } : {}),
  // The runner's network changes now and then, and Chromium then drops every request in flight, the dev server's
  // included: whichever tests are loading fail, a different few each run (#352). A failed test gets one more try there.
  // One that passes the second time is counted as flaky in the run's summary, not as passed. Only the runner retries:
  // `scripts/pw.sh` also sets CI, and a run on a person's or an agent's own port should fail when a test does.
  retries: process.env.GITHUB_ACTIONS ? 1 : 0,
  use: {
    baseURL: `${SERVER}/knowsis/`,
    trace: 'retain-on-failure',
    // No test waits on a server outside this machine. A request no test answers goes to the dev server as if it were a
    // proxy: it is always up, and it is no proxy, so an https request fails at once and a plain http one gets its 403.
    // The Studio's page linked Google Fonts once, and one slow answer from there held every page a test opened (#315).
    // A port nobody listens on will not do: on the CI runner's Linux a connection to one hangs.
    proxy: { server: SERVER, bypass: DIRECT },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } }, testIgnore: /\.app\.spec/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testIgnore: /\.app\.spec/ },
    { name: 'app', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 }, baseURL: `${APP}/` }, testMatch: /\.app\.spec/ },
    // Safari Private Browsing is a WebKit context with no stored state, which is what every Playwright context is.
    { name: 'webkit', use: { ...devices['iPad (gen 11)'] }, testMatch: /private-browsing|playground-webkit|deck-fit/ },
  ],
  webServer: [
    { command: `pnpm exec vite --port ${new URL(SERVER).port} --strictPort`, url: `${SERVER}/knowsis/`, reuseExistingServer: !process.env.CI },
    { command: `pnpm exec vite --mode app --port ${new URL(APP).port} --strictPort`, url: `${APP}/`, reuseExistingServer: !process.env.CI },
  ],
});
