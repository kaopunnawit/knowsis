// The pages the Studio prints, for test_mac_pdf.py: the deck engine's two PDF pages (AC-based learning and Tutor) of its
// LONG_FIXTURE and the case's PDF page. `node deck_pdf_pages.mjs <folder>` writes ac.html, tutor.html and case.html
// there. Each deck figure is a picture the test draws: its address is `data:image/jpeg;base64,FIGURE<n>` and its
// caption, and so its alt text, `Figure <n>`. Vite loads the engines as the Studio's build does.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const [folder] = process.argv.slice(2);
const engines = new URL('../../packages/engines/src/', import.meta.url).pathname;
const { createServer } = await import(createRequire(new URL('../../apps/web/', import.meta.url)).resolve('vite'));
const vite = await createServer({ root: engines, configFile: false, cacheDir: `${folder}/.vite`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { renderDeckPdf } = await vite.ssrLoadModule(`${engines}deck/render.ts`);
  const { LONG_FIXTURE } = await vite.ssrLoadModule(`${engines}deck/deck.fixture.ts`);
  const deck = structuredClone(LONG_FIXTURE);
  let n = 0;
  for (const section of deck.sections) for (const item of section.items) if (item.figures) item.figures = item.figures.map((f) => ({ ...f, src: `data:image/jpeg;base64,FIGURE${n}`, caption: `Figure ${n++}` }));
  for (const kind of ['ac', 'tutor']) writeFileSync(`${folder}/${kind}.html`, renderDeckPdf(deck, kind, { links: deck.links }));
  const { renderCasePdf } = await vite.ssrLoadModule(`${engines}case/render.ts`);
  writeFileSync(`${folder}/case.html`, renderCasePdf((await vite.ssrLoadModule(`${engines}case/case.fixture.ts`)).FIXTURE));
} finally {
  await vite.close();
}
