// Prints each sample deck in this folder to a 16:9 PDF in apps/web/public/samples, and lists every statement on its slides in FACTS.md.
// Run: pnpm build:samples (needs Playwright's Chromium: pnpm --filter @knowsis/web exec playwright install chromium).
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../apps/web/package.json', import.meta.url))('@playwright/test');

const DECKS = [
  { file: 'cellular-respiration', field: 'Biology' },
  { file: 'cardiac-cycle', field: 'Medicine' },
  { file: 'laws-of-motion', field: 'Physics' },
];
// Knowsis's Claude sends the PDF through a proxy that takes 4.5 MB per request.
const MAX_BYTES = 1_000_000;
const out = new URL('../../apps/web/public/samples/', import.meta.url);

const facts = [
  '# Facts on the sample decks',
  '',
  'Written by `pnpm build:samples` from the slide sources in this folder; do not edit by hand.',
  'One line per statement on a slide, so a reviewer can check every one against an introductory textbook. Title slides and the footer are left out.',
  '',
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
for (const deck of DECKS) {
  await page.goto(new URL(`${deck.file}.html`, import.meta.url).href);
  const slides = await page.evaluate(() =>
    [...document.querySelectorAll('.slide')].map((slide, i) => {
      const body = slide.querySelector('.body');
      const svgs = [...slide.querySelectorAll('svg')];
      // A label's lines are tspans with their own x; a subscript tspan joins its word.
      const label = (text) => [...text.childNodes].map((n) => (n.nodeType === 1 && n.hasAttribute('x') ? ' ' : '') + n.textContent).join('').trim();
      const cut = svgs.flatMap((svg) => {
        const box = svg.viewBox.baseVal;
        return [...svg.querySelectorAll('text')].filter((t) => {
          const b = t.getBBox();
          return b.x < box.x || b.y < box.y || b.x + b.width > box.x + box.width || b.y + b.height > box.y + box.height;
        }).map(label);
      });
      return {
        n: i + 1,
        title: slide.querySelector('h1, h2').innerText,
        overflows: Boolean(body && (body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1)),
        cut,
        lines: [...(body?.querySelectorAll('li, p, tbody tr') ?? [])].map((el) =>
          el.matches('tr') ? [...el.cells].map((c) => c.innerText.trim()).join(' | ') : el.innerText.replace(/\s+/g, ' ').trim(),
        ),
        diagrams: svgs.map((svg) => [...svg.querySelectorAll('text')].map(label).join(' · ')),
      };
    }),
  );
  const problems = slides.flatMap((s) => [...(s.overflows ? [`slide ${s.n} overflows`] : []), ...s.cut.map((t) => `slide ${s.n} cuts off the label "${t}"`)]);
  if (problems.length) throw new Error(`${deck.file}.html: ${problems.join('; ')}`);
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  if (pdf.length > MAX_BYTES) throw new Error(`${deck.file}.pdf is ${pdf.length} bytes, over ${MAX_BYTES}`);
  writeFileSync(new URL(`${deck.file}.pdf`, out), pdf);
  console.log(`${deck.file}.pdf: ${slides.length} pages, ${Math.round(pdf.length / 1024)} KB`);
  facts.push(`## ${deck.field}: ${slides[0].title} (${deck.file}.pdf)`, '');
  for (const s of slides.slice(1)) {
    facts.push(`### Slide ${s.n}: ${s.title}`, '', ...s.lines.map((l) => `- ${l}`), ...s.diagrams.map((d) => `- Diagram labels: ${d}`), '');
  }
}
await browser.close();
writeFileSync(new URL('FACTS.md', import.meta.url), facts.join('\n'));
