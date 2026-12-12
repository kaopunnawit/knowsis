import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { test as base } from '../e2e/fixtures.ts';

/** docs/pitch/screens: one folder for each part of Knowsis, its pictures numbered in the order a person meets them. */
const SCREENS = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/pitch/screens');

/** The hosts a model call goes to, and the Studio's own /api for models, which runs judge mode on Knowsis's account. */
const MODELS = /^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.openai\.com|openrouter\.ai|[^/]+\/api\/(anthropic|gemini))/;

/**
 * The captures' `test`. No model is ever called for real: a request to a model host that a capture did not answer
 * itself is refused, and the run fails on it, so a picture can cost nothing and can show no answer a model gave.
 */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ context }, use, info) => {
      const leaked: string[] = [];
      await context.route(MODELS, (route) => {
        leaked.push(route.request().url());
        return route.abort();
      });
      await use();
      if (leaked.length) throw new Error(`${info.title}: ${leaked.length} model request(s) no capture answered, first ${leaked[0]}`);
    },
    { auto: true },
  ],
});

/**
 * Saves a picture as docs/pitch/screens/<name>.png, or under screens/phone/ for the phone project. `name` is
 * "<folder>/<nn>-<what-it-shows>". Give `of` to keep one part of the screen, or `fullPage` for a screen taller than a slide.
 */
export async function shot(page: Page, name: string, options: { of?: Locator; fullPage?: boolean } = {}) {
  if (!/^[a-z0-9-]+\/[0-9]{2}-[a-z0-9-]+$/.test(name)) throw new Error(`"${name}" is not <folder>/<nn>-<name> in lower case.`);
  const phone = (page.viewportSize()?.width ?? 1280) < 700;
  const path = resolve(SCREENS, phone ? 'phone' : '.', `${name}.png`);
  mkdirSync(dirname(path), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await (options.of ?? page).screenshot({ path, animations: 'disabled', ...(options.of ? {} : { fullPage: options.fullPage ?? false }) });
}
