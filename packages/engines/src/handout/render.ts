import thai400 from '@fontsource/ibm-plex-sans-thai/files/ibm-plex-sans-thai-thai-400-normal.woff2?inline';
import thai700 from '@fontsource/ibm-plex-sans-thai/files/ibm-plex-sans-thai-thai-700-normal.woff2?inline';
import type { SpecialtyProfile } from '@knowsis/core';
import { generate } from 'lean-qr';
import { toSvgSource } from 'lean-qr/extras/svg';
import { COVER_GUIDE, TEMPLATE_CSS, TEMPLATE_SCRIPT } from './template.generated.ts';

// The handout Engine (ADR 0003): models return page data, and this module alone writes the HTML, using the
// template from prompts/handout/PROMPT.md unchanged. Text from models is always escaped; the only markup it may
// carry is [[tape target]], which becomes <span class="k">.

// The cover's how-to note says how the handout was made, so it is Knowsis's own text, not the source prompt's.
// Each sentence holds for every handout the Studio makes (#331): what a topic may lack is said with "some" or "if",
// and the AI's part is told Stage by Stage, the fact-check and the person's review of high Flags included (ADR 0004).
const COVER_ABOUT_TH = '<b>วิธีใช้:</b> สไลด์อาจารย์ครบทุกหน้าที่มีเนื้อหา วางเต็มหน้าไว้ด้านบน (ข้ามเฉพาะหน้าที่ไม่มีเนื้อหา เช่น หน้าปก สารบัญ หน้าคั่น และหน้าขอบคุณ) ใต้สไลด์มีสรุปของหัวข้อนั้น เน้นจุดสำคัญ บางหัวข้อมีจุดหลอก (x.) และ mnemonic (m.) ถ้ามีข้อสอบเก่า (AC หรือ Spot) ที่ตรงกับเรื่องนั้นจะใส่ไว้ไม่เกิน 5 ข้อ (ข้อ AC ไม่ได้เอามาทั้งหมด แค่ให้รู้ว่าจุดไหนสำคัญ) หัวข้อที่ไม่มีข้อ AC จะมีคำถามทบทวนที่ AI เขียนจากสไลด์ ติดป้าย Check บางหัวข้อที่ตรงกับตอนในรายชื่อซีรีส์หมอ จะบอกว่าเรื่องไหน ตอนไหน เผื่อเคยดูจะได้เชื่อมโยงง่าย เอาไว้ใช้ตอนเรียนเลย<br><b>AI ทำอะไรบ้าง:</b> อ่านเลขสไลด์และแบ่งหัวข้อ เรียบเรียงสไลด์เป็น bullet ย่อ และ highlight โดยไม่เอาข้อมูลนอกสไลด์มาใส่ใน bullet ทำ flowchart ในบางหัวข้อ และหน้าสรุปต่อจากหน้าหัวข้อ ถ้ามีข้อสอบเก่าจะจับให้ตรงหัวข้อ แล้วเขียนเฉลยโดยยึดเฉลยของรุ่นพี่ก่อน ถ้าไม่มีเฉลยจึงใช้สไลด์ ถ้าสไลด์ไม่มีจึงใช้ตำรา ถ้าเฉลยขัดกับสไลด์หรือสรุปไม่ได้จะ flag ไว้ จากนั้น AI ตรวจซ้ำอีกรอบ โดยเทียบกับสไลด์ของหัวข้อนั้น ส่วนความรู้นอกสไลด์ตรวจกับความรู้มาตรฐาน (flowchart ไม่ได้ตรวจ ให้เทียบกับสไลด์เอง) ข้อที่ขัดกับสไลด์หรือไม่มี AI ตรวจให้ได้จะขึ้น flag ระดับสูง และต้องมีคนตรวจ flag ระดับสูงทุกอันก่อนพิมพ์ ความรู้นอกสไลด์มีแค่ในบรรทัด m.) x.) [USMLE] กับคำอธิบายเฉลย หน้าหัวข้อมีสไลด์จริงอยู่หน้าเดียวกันให้เทียบได้เสมอ (หน้าสรุปไม่มีสไลด์)';

export interface Bullet { text: string; contrast?: string | null; pages: number[] }
export interface Section { heading: string; bullets: Bullet[] }
export interface ItemView {
  stem: string;
  gloss?: string | null;
  options?: string[] | null;
  /** The source tag: "AC70 · AC74 · AC81", "AC73–79" or "Check". */
  source: string;
  /** A letter for a multiple-choice item, or the answer itself for an open question. */
  answer: string;
  explanation: string;
  recallNote?: string | null;
}
/** A spot-test station: one photo and the items asked about it. */
export interface StationView {
  /** Names its photo, which `RenderOptions.station` finds. */
  id: string;
  /** The exam's own name for it, as in "Spot 5". */
  name: string;
  /** The year its photo comes from, then every other year that asked the same. */
  years: [string, ...string[]];
  items: Array<Omit<ItemView, 'source'>>;
  /** The lecture pages that teach it. */
  pages: [number, ...number[]];
}
export interface HookView { show: string; season: number; episode: number; title: string; topic: string; summary: string }
export interface TopicView {
  title: string;
  from: number;
  to: number;
  /** PDF pages shown whole in the slide grid, in order. */
  slides: number[];
  sections: Section[];
  mnemonic?: string | null;
  lookalike?: string | null;
  usmle?: string | null;
  diagram?: { title: string; mermaid: string } | null;
  items: ItemView[];
  stations?: StationView[];
  hook?: HookView | null;
}
export interface SummaryView { title: string; from: number; to: number; sections: Section[]; items: ItemView[] }
export interface HandoutDoc {
  title: string;
  course?: string | null;
  lecturer?: string | null;
  date?: string | null;
  sourceName: string;
  pageCount: number;
  subject?: string | undefined;
  numbering: { source: 'slides' | 'pages'; labels: Record<string, string> };
  topics: TopicView[];
  summaries: SummaryView[];
  /** The stations that did not fit on their topic page, for the Spot review pages. */
  spotReview?: StationView[];
  /** Where the handout is published, printed beside the title as QR codes that are also links (the prompt's QR block). */
  links?: Array<{ href: string; label: string }>;
}
export interface RenderOptions {
  /** The Specialty profile: the template's subject colours and every exam, Hook and board-note label the handout prints. */
  profile: SpecialtyProfile;
  /** URL of a lecture page's image; without one the slide box stays empty for the template's PDF loader. */
  image?: (page: number) => string | undefined;
  /** URL of a spot station's photo. */
  station?: (id: string) => string | undefined;
  /** Inline the study layer (study.css and study.js) for the interactive web page. */
  study?: { css: string; js: string };
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ESCAPES[c]!);
export const inline = (text: string) => escapeHtml(text.trim()).replace(/\[\[(.+?)\]\]/g, '<span class="k">$1</span>');

// Thai is set in IBM Plex Sans Thai (#248). The template's Thai faces, Leelawadee UI on Windows, print to PDFs whose Thai
// the Chrome and Edge viewers read back garbled, so a student cannot search or copy it. The font travels inside the page
// as data, so the preview, the print, the ZIP and the published page all draw it with no server. Its range holds Thai
// letters only, and it comes after Arial, so Latin text keeps the template's faces. Semibold text (600) uses the bold file.
const THAI = 'IBM Plex Sans Thai';
const THAI_RANGE = 'U+02D7, U+0303, U+0331, U+0E01-0E5B, U+200C-200D, U+25CC';
export const THAI_FACES = `/* ${THAI}: Copyright © 2017 IBM Corp. with Reserved Font Name "Plex", under the SIL Open Font License 1.1 (https://openfontlicense.org) */\n${([[400, thai400], [700, thai700]] as const)
  .map(([weight, url]) => `@font-face { font-family: "${THAI}"; font-weight: ${weight}; src: url("${url}") format("woff2"); unicode-range: ${THAI_RANGE} }\n`)
  .join('')}`;

// A font held as data loads only when layout first meets a Thai letter, which can be inside the template's fit(). A page
// measured with the fallback's narrower Thai and printed in this font lost its last lines with no "too long" mark. So
// fit() waits for both faces, and still runs if one cannot load.
const FIT_AFTER_THAI = `{
  const faces = Promise.all([400, 700].map(weight => document.fonts.load(weight + ' 10pt "${THAI}"', 'ก')));
  const measure = fit;
  fit = () => { faces.then(() => measure(), () => measure()); };
}
`;

const LETTERS = 'ABCDEFGH';
/** The template's run of per-subject colour rules, which the Specialty profile's subjects replace. */
const SUBJECT_RULES = /(?:^body\[data-subject="[^"]*"\] \{[^}]*\}\n)+/m;

function labels(doc: HandoutDoc) {
  const label = (page: number) => escapeHtml(doc.numbering.labels[String(page)] ?? String(page));
  const range = (from: number, to: number) => (label(from) === label(to) ? label(from) : `${label(from)}–${label(to)}`);
  const tag = (pages: number[]) => {
    if (!pages.length) return '';
    const prefix = doc.numbering.source === 'slides' ? 's' : 'p. ';
    return prefix + range(Math.min(...pages), Math.max(...pages));
  };
  const caption = (page: number) => (doc.numbering.source === 'slides' ? `s${label(page)}` : `p. ${page}`);
  const word = doc.numbering.source === 'slides' ? 'Slides' : 'Pages';
  return { range, tag, caption, word };
}

function sectionsHtml(sections: Section[], tag: (pages: number[]) => string): string {
  return sections
    .map((s) => {
      const pages = s.bullets.flatMap((b) => b.pages);
      const items = s.bullets
        .map((b) => `        <li>${inline(b.text)}${b.contrast ? `<br>* ${inline(b.contrast)}` : ''}</li>`)
        .join('\n');
      return `      <h2>${inline(s.heading)} <small>${tag(pages)}</small></h2>\n      <ul>\n${items}\n      </ul>`;
    })
    .join('\n');
}

const bareOption = (option: string) => option.replace(/^\s*[A-H][.)]\s*/, '');

function itemHtml(item: ItemView, attrs = '', photo = ''): string {
  const gloss = item.gloss ? ` <span class="gloss">(${escapeHtml(item.gloss.replace(/^\(|\)$/g, ''))})</span>` : '';
  const opts = item.options?.length
    ? `\n        <div class="opts">${item.options.map((o, i) => `<span>${LETTERS[i]}. ${escapeHtml(bareOption(o))}</span>`).join('')}</div>`
    : '';
  return `      <li${attrs}>${photo}${inline(item.stem)}${gloss} <span class="src">${escapeHtml(item.source)}</span>${opts}</li>`;
}

function stationHtml({ id, name, years: [year, ...also], items }: StationView, src: string | undefined): string[] {
  const source = [year, name, ...(also.length ? [`also ${also.join(' · ')}`] : [])].join(' · ');
  const photo = src ? `<span class="spot"><img src="${escapeHtml(src)}" alt="${escapeHtml(name)}"><b>Spot</b></span>` : '';
  return items.map((item, i) => itemHtml({ ...item, source }, ` class="spotq${i ? '' : ' first'}" data-spot="${escapeHtml(id)}"`, i ? '' : photo));
}

function itemsHtml(items: ItemView[], heading: string, stations: string[] = []): string {
  const lis = [...items.map((item) => itemHtml(item)), ...stations].join('\n');
  if (!lis) return '';
  return `  <section class="pp">\n    <h3>${heading}</h3>\n    <ol class="qs">\n${lis}\n    </ol>\n  </section>\n`;
}

/** `revise` ends a key line with the lecture pages to go back to. */
function keyHtml(items: Array<Omit<ItemView, 'source'> & { revise?: string }>): string {
  if (!items.length) return '';
  const lines = items
    .map((item, i) => {
      const letter = item.options?.length ? ` ${escapeHtml(item.answer)}` : '';
      const body = item.options?.length ? item.explanation : `${item.answer}${item.explanation ? `. ${item.explanation}` : ''}`;
      const note = item.recallNote ? ` Recall note: ${item.recallNote}` : '';
      return `    <p><b>${i + 1}.${letter}</b> ${inline(body.replace(/\.\.$/, '.'))}${escapeHtml(note)}${item.revise ? ` (${item.revise})` : ''}</p>`;
    })
    .join('\n');
  return `  <div class="foot"><div class="key">\n    <h3>Answers</h3>\n${lines}\n  </div></div>\n`;
}

function topicHtml(doc: HandoutDoc, topic: TopicView, n: number, pageNo: number, options: RenderOptions): string {
  const { range, tag, caption, word } = labels(doc);
  const { boardNote, exam, hooks } = options.profile;
  const stations = topic.stations ?? [];
  const figures = topic.slides
    .map((page) => {
      const src = options.image?.(page);
      return `    <figure class="slide" data-page="${page}">${src ? `<img src="${escapeHtml(src)}" alt="">` : ''}<figcaption>${caption(page)}</figcaption></figure>`;
    })
    .join('\n');
  const diagram = topic.diagram
    ? `  <figure class="diagram">\n    <figcaption><b>${escapeHtml(topic.diagram.title)}</b><span>AI-generated diagram · check against slides</span></figcaption>\n    <pre class="mermaid">\n${escapeHtml(topic.diagram.mermaid.trim())}\n    </pre>\n  </figure>\n`
    : '';
  const aids = [
    topic.mnemonic && `m.) ${topic.mnemonic.replace(/^m\.\)\s*/, '')}`,
    topic.lookalike && `x.) ${topic.lookalike.replace(/^x\.\)\s*/, '')}`,
    topic.usmle && `${boardNote} ${topic.usmle.startsWith(boardNote) ? topic.usmle.slice(boardNote.length).trimStart() : topic.usmle}`,
  ].filter(Boolean) as string[];
  const aidHtml = aids.length ? `\n      <div class="aid">\n${aids.map((a) => `        <p>${inline(a)}</p>`).join('\n')}\n      </div>` : '';
  const hook = topic.hook && hooks
    ? `  <p class="screen"><b>${escapeHtml(hooks.heading)}</b> · ${escapeHtml(topic.hook.show)} S${topic.hook.season}E${topic.hook.episode} “${escapeHtml(topic.hook.title)}” (${escapeHtml(topic.hook.topic)}): ${escapeHtml(topic.hook.summary)}</p>\n`
    : '';
  return `<section class="page">
  <div class="top"><span>${escapeHtml(doc.title)} · Topic ${n} of ${doc.topics.length}</span><span><b>${word} ${range(topic.from, topic.to)}</b> · p. ${pageNo}</span></div>
  <h1>${inline(topic.title)}</h1>
  <div class="slides">
${figures}
  </div>
${diagram}  <div class="body">
    <div class="concept">
${sectionsHtml(topic.sections, tag)}${aidHtml}
    </div>
    <div class="notes">Notes</div>
  </div>
${itemsHtml(topic.items, escapeHtml(exam.heading), stations.flatMap((s) => stationHtml(s, options.station?.(s.id))))}${hook}${keyHtml([...topic.items, ...stations.flatMap((s) => s.items)])}</section>`;
}

function summaryHtml(doc: HandoutDoc, summary: SummaryView, pageNo: number): string {
  const { range, tag, word } = labels(doc);
  return `<section class="page">
  <div class="top"><span>${escapeHtml(doc.title)} · Summary</span><span><b>${word} ${range(summary.from, summary.to)}</b> · p. ${pageNo}</span></div>
  <h1>${inline(summary.title)}</h1>
  <div class="body">
    <div class="concept">
${sectionsHtml(summary.sections, tag)}
    </div>
    <div class="notes">Notes</div>
  </div>
${itemsHtml(summary.items, 'Quiz and think')}${keyHtml(summary.items)}</section>`;
}

const REVIEW_STATIONS = 8;
/** The Spot review pages, each the stations it holds. */
const reviewPages = ({ spotReview = [] }: HandoutDoc) =>
  Array.from({ length: Math.ceil(spotReview.length / REVIEW_STATIONS) }, (_, i) => spotReview.slice(i * REVIEW_STATIONS, (i + 1) * REVIEW_STATIONS));
const reviewRange = (doc: HandoutDoc, stations: StationView[]) => {
  const pages = stations.flatMap((s) => s.pages);
  return labels(doc).range(Math.min(...pages), Math.max(...pages));
};

function reviewHtml(doc: HandoutDoc, stations: StationView[], n: number, of: number, pageNo: number, options: RenderOptions): string {
  const { tag, word } = labels(doc);
  const title = of > 1 ? `Spot review ${n} of ${of}` : 'Spot review';
  const repeated = n === 1 ? doc.spotReview!.filter((s) => s.years.length > 1) : [];
  const years = [...new Set(repeated.flatMap((s) => s.years))].sort();
  const asked = ({ items }: StationView) => items.map((item) => inline(bareOption(item.options?.[LETTERS.indexOf(item.answer)] ?? item.answer))).join('; ');
  const again = repeated.length
    ? `      <h2>Asked in more than one year <small>${escapeHtml(`${years[0]}–${years.at(-1)}`)}</small></h2>
      <ul>
${repeated.map((s) => `        <li>${asked(s)}: ${escapeHtml([...s.years].sort().join(' · '))} (${tag(s.pages)})</li>`).join('\n')}
      </ul>
`
    : '';
  return `<section class="page spotreview">
  <div class="top"><span>${escapeHtml(doc.title)} · ${title}</span><span><b>${word} ${reviewRange(doc, stations)}</b> · p. ${pageNo}</span></div>
  <h1>${title}</h1>
  <div class="body">
    <div class="concept">
${again}      <h2>Stations that did not fit on their topic page</h2>
      <ul>
        <li>Each key line gives the slide pages to revise.</li>
      </ul>
    </div>
    <div class="notes">Notes</div>
  </div>
${itemsHtml([], 'Spot stations', stations.flatMap((s) => stationHtml(s, options.station?.(s.id))))}${keyHtml(stations.flatMap((s) => s.items.map((item) => ({ ...item, revise: tag(s.pages) }))))}</section>`;
}

// Each code is an inline SVG made here, never fetched from an online QR service.
function qrBlock(links: Array<{ href: string; label: string }>): string {
  if (!links.length) return '';
  const codes = links.map(
    (l) => `      <a href="${escapeHtml(l.href)}">${toSvgSource(generate(l.href), { on: '#18202c', off: '#ffffff', pad: 1 })}<span>${escapeHtml(l.label)}</span></a>`,
  );
  return `    <div class="qr">\n${codes.join('\n')}\n    </div>\n`;
}

function coverHtml(doc: HandoutDoc, { exam, cover }: SpecialtyProfile): string {
  const { range } = labels(doc);
  const review = reviewPages(doc);
  const items = doc.topics.flatMap((t) => t.items);
  const ac = items.filter((i) => i.source.startsWith(exam.label));
  const years = [...new Set(ac.flatMap((i) => i.source.match(new RegExp(`${exam.label}\\d{2}`, 'g')) ?? []))].sort();
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const counts = [
    count(doc.topics.length, 'topic'),
    ac.length
      ? `${count(ac.length, 'past-paper item')} from ${years[0]}${years.length > 1 ? `–${years.at(-1)}` : ''}`
      : count(items.length, 'Check item'),
    count(doc.summaries.length, 'summary page'),
    ...(review.length ? [count(review.length, 'spot review page')] : []),
  ].join(' · ');
  const who = [doc.lecturer, doc.date].filter(Boolean).join(' · ');
  let page = 1;
  const rows = [
    ...doc.topics.map((t, i) => `    <tr><td>${i + 1}</td><td>${inline(t.title)}</td><td>${range(t.from, t.to)}</td><td>${++page}</td></tr>`),
    ...doc.summaries.map((s) => `    <tr><td></td><td>${inline(s.title)}</td><td>${range(s.from, s.to)}</td><td>${++page}</td></tr>`),
    ...(review.length ? [`    <tr><td></td><td>Spot review</td><td>${reviewRange(doc, doc.spotReview!)}</td><td>${page + 1}${review.length > 1 ? `–${page + review.length}` : ''}</td></tr>`] : []),
  ].join('\n');
  return `<section class="page cover">
  <div class="top"><span>${escapeHtml(doc.course ?? '')}</span><span>Lecture handout</span></div>
  <div class="masthead">
  <div>
  <h1>${escapeHtml(doc.title)}</h1>
${who ? `  <p class="meta">${escapeHtml(who)}</p>\n` : ''}  <p class="meta">Source: ${escapeHtml(doc.sourceName)} (${doc.pageCount} pages)</p>
  <p class="meta">${counts}</p>
  </div>
${qrBlock(doc.links ?? [])}  </div>
  <p class="about" lang="${cover?.lang ?? 'th'}">${cover ? escapeHtml(cover.about) : COVER_ABOUT_TH}</p>
  <table class="toc">
    <tr><th>#</th><th>Topic</th><th>${labels(doc).word}</th><th>Page</th></tr>
${rows}
  </table>
  <div class="guide">
    ${COVER_GUIDE}
  </div>
</section>`;
}

/** The whole handout as one HTML file: the template's CSS and script, a cover, one page per topic, summaries, then Spot review pages. */
export function renderHandout(doc: HandoutDoc, options: RenderOptions): string {
  let pageNo = 1;
  const pages = [
    coverHtml(doc, options.profile),
    ...doc.topics.map((t, i) => topicHtml(doc, t, i + 1, ++pageNo, options)),
    ...doc.summaries.map((s) => summaryHtml(doc, s, ++pageNo)),
    ...reviewPages(doc).map((stations, i, all) => reviewHtml(doc, stations, i + 1, all.length, ++pageNo, options)),
  ];
  const css = TEMPLATE_CSS.replace(SUBJECT_RULES, () =>
    options.profile.subjects.map((s) => `body[data-subject="${s.id}"] { --accent: ${s.accent}; --accent-soft: ${s.soft} }\n`).join(''),
  ).replace('Arial, Thonburi,', `Arial, "${THAI}", Thonburi,`);
  const study = options.study ? `<style>\n${options.study.css}\n</style>\n` : '';
  const studyScript = options.study ? `<script>\n${options.study.js}\n</script>\n` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.title)} · lecture handout</title>
<style>
${THAI_FACES}${css}</style>
${study}</head>
<body${doc.subject ? ` data-subject="${escapeHtml(doc.subject)}"` : ''}>
<div class="loader" hidden>Choose the lecture PDF to place its pages: <input type="file" accept="application/pdf"> <span class="status"></span></div>

${pages.join('\n\n')}

<script>
${TEMPLATE_SCRIPT}${FIT_AFTER_THAI}</script>
${studyScript}</body>
</html>
`;
}
