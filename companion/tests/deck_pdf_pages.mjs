// The deck engine's two PDF pages (AC-based learning and Tutor) of its LONG_FIXTURE, for test_mac_pdf.py:
// `node deck_pdf_pages.mjs <folder>` writes ac.html and tutor.html there. Vite loads the engine as the Studio's build does.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const [folder] = process.argv.slice(2);
const deck = new URL('../../packages/engines/src/deck/', import.meta.url).pathname;
const { createServer } = await import(createRequire(new URL('../../apps/web/', import.meta.url)).resolve('vite'));
const vite = await createServer({ root: deck, configFile: false, cacheDir: `${folder}/.vite`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { renderDeckPdf } = await vite.ssrLoadModule(`${deck}render.ts`);
  const { LONG_FIXTURE } = await vite.ssrLoadModule(`${deck}deck.fixture.ts`);
  for (const kind of ['ac', 'tutor']) writeFileSync(`${folder}/${kind}.html`, renderDeckPdf(LONG_FIXTURE, kind, { links: LONG_FIXTURE.links }));
} finally {
  await vite.close();
}
