import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { marked } from 'marked';
import { defineConfig } from 'vitest/config';

// The repository is private, so lecture-kit.html serves the Lecture Kit's README. It is drawn from the README on every
// serve and build, so the page never says something the README does not.
const README = new URL('../../packages/lecture-kit/README.md', import.meta.url);
const lectureKitReadme = {
  name: 'lecture-kit-readme',
  transformIndexHtml: (html: string) => html.replace(/<!-- README:.*-->/, () => marked.parse(readFileSync(README, 'utf8'), { async: false })),
};

// Vercel serves the Studio at its domain's root; the dev server and the Playwright specs use /knowsis/. `--mode app`
// (pnpm build:app) builds the Studio the Knowsis App serves at its own address's root, into dist-app beside the site's.
export default defineConfig(({ mode }) => ({
  base: process.env.VERCEL || mode === 'app' ? '/' : '/knowsis/',
  plugins: [vue(), lectureKitReadme],
  build: {
    ...(mode === 'app' ? { outDir: 'dist-app' } : {}),
    rolldownOptions: { input: ['index.html', 'lecture-kit.html'].map((page) => fileURLToPath(new URL(page, import.meta.url))) },
    // A small font file is not written into the stylesheet: every visit would then carry the faces of scripts it never
    // draws, in the one file that holds the first draw.
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
  },
  // The Playwright specs in e2e/ are not unit tests.
  test: { include: ['src/**/*.test.ts'] },
}));
