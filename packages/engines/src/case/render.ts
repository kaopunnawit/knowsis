import { CaseDoc, type CaseSlide } from '@knowsis/core';
import { generate } from 'lean-qr';
import { toSvgSource } from 'lean-qr/extras/svg';
import app from '../../../../prompts/case-presentation/engine/app.js?raw';
import indexHtml from '../../../../prompts/case-presentation/engine/index.html?raw';
import css from '../../../../prompts/case-presentation/engine/style.css?raw';
import tutorHtml from '../../../../prompts/case-presentation/engine/tutor.html?raw';
import { escapeHtml } from '../handout/render.ts';

// The case Engine (ADR 0003): the site of KAOPUNnawit/acute-limb-ischemia, copied unchanged into
// prompts/case-presentation/engine, drawn from case data. The only changes are the patches below, which swap that
// case's own names, address, figures and storage keys for this case's; each must match exactly once, so an Engine
// update that moves them fails here instead of shipping a case with another case's name on it. The Engine's live
// room (live.js, vendor/mqtt.min.js) is not in the page, so no case can reach a relay.

type Block = Extract<CaseSlide, { kind: 'concept' }>['body'][number];
type Figure = { file: string; caption: string; source: string };
type Occlusion = Extract<NonNullable<Extract<CaseSlide, { kind: 'poll' }>['figure']>, { figure: 'occlusion' }>;
type Lecture = NonNullable<Extract<CaseSlide, { kind: 'flowpoll' }>['lecture']>;

// Text carries only the marks CaseDoc lists; every other tag is escaped, and a link must start with https://.
const entity = (c: string) => `&#${c.charCodeAt(0)};`;
const safe = (text: string) =>
  escapeHtml(text)
    .replace(/&lt;(\/?)(b|i|sub|sup|code)&gt;/g, '<$1$2>')
    .replace(/&lt;(\/?)(src|hl)&gt;/g, (_, close: string, mark: string) => (close ? '</span>' : `<span class="${mark}">`))
    .replace(/&lt;a&gt;(https:\/\/[^\s<]+?)&lt;\/a&gt;/g, (_, url: string) => {
      const encoded = url.replace(/[{}[\]]/g, entity);
      return `<a href="${encoded}">${encoded}</a>`;
    });
const plain = (text: string) => escapeHtml(text.replace(/<\/?(?:b|i|sub|sup|code|src|hl|a)>/g, '')).replace(/[{}]/g, entity);
/** Every string of a value, made safe. Names, ids and file names are letters, digits and hyphens, so they pass through as they are. */
const esc = <T>(value: T): T =>
  typeof value === 'string'
    ? (safe(value) as T)
    : Array.isArray(value)
      ? (value.map(esc) as T)
      : value && typeof value === 'object'
        ? (Object.fromEntries(Object.entries(value).map(([k, v]) => [k, esc(v)])) as T)
        : value;

const figure = (f: Figure, cls = '') =>
  `<figure class="scan ${cls}"><div class="paperimg"><img src="img/${f.file}" alt="${plain(f.caption)}"></div><figcaption>${safe(f.caption)} <span class="src">${safe(f.source)}</span></figcaption></figure>`;

const pct = (px: number, of: number) => (px / (of / 100)).toFixed(2);
function occlusion(f: Occlusion) {
  const labels = f.labels.map(({ box: [x0, y0, x1, y1], text, answer }) => {
    const at = `left:${pct(x0, f.width)}%;top:${pct(y0, f.height)}%;width:${pct(x1 - x0, f.width)}%;height:${pct(y1 - y0, f.height)}%`;
    return `<span class="cxrlab ${answer ? 'laa' : ''}" style="${at}">${answer ? `<span class="whenrev">${safe(text)}</span><span class="whenq">?</span>` : safe(text)}</span>`;
  });
  return `<figure class="scan cxr"><div class="cxrwrap"><img src="img/${f.file}" alt="${plain(f.alt)}">${labels.join('')}</div><figcaption>${safe(f.caption)} <span class="src">${safe(f.source)}</span></figcaption></figure>`;
}

const lecture = (l: Lecture) =>
  `<div class="mini art ldcard onlyrev"><figure class="scan ldshot"><div class="paperimg"><img src="img/${l.file}" data-full="img/${l.full}" alt="${plain(l.alt)}"></div></figure>${l.text.map((p) => `<p>${safe(p)}</p>`).join('')}<p class="srcline">${safe(l.source)}<span class="zoomhint"> &#183; แตะรูปเพื่อดูทั้งสไลด์</span></p></div>`;

const items = (tag: string, list: string[]) => list.map((text) => `<${tag}>${safe(text)}</${tag}>`).join('');
function block(b: Block): string {
  switch (b.block) {
    case 'table':
      return `<div class="tblwrap"><table class="tbl${b.size ? ` ${b.size}` : ''}">${b.caption ? `<caption>${safe(b.caption)}</caption>` : ''}<thead><tr>${items('th', b.head)}</tr></thead><tbody>${b.rows.map((row) => `<tr>${items('td', row)}</tr>`).join('')}</tbody></table></div>`;
    case 'list':
      return b.style === 'refs' ? `<ul class="reflist">${items('li', b.items)}</ul>` : `<ol class="${b.style}">${items('li', b.items)}</ol>`;
    case 'note':
    case 'srcline':
      return `<p class="${b.block}">${safe(b.text)}</p>`;
    case 'search':
      return `<div class="searchbox"><b>${safe(b.heading)}</b><ul class="searches">${items('li', b.items)}</ul><p>${safe(b.text)}</p></div>`;
    case 'cards':
      return `<div class="cols2">${b.cards.map((c) => `<div class="mini${c.art ? ' art' : ''}"><h4>${safe(c.heading)}</h4><p>${safe(c.text)}</p></div>`).join('')}</div>`;
    case 'two':
      return `<div class="two"><div class="stack">${figure(b.figure)}</div>${block(b.right)}</div>`;
  }
}

/** A slide as app.js reads it: its text made safe, and its blocks and figures drawn as the HTML strings app.js inserts. */
function slide(s: CaseSlide) {
  switch (s.kind) {
    case 'concept':
    case 'end': {
      const { body, ...rest } = s;
      return { ...esc(rest), html: body.map(block).join('') };
    }
    case 'poll': {
      const { figure: fig, after, ...rest } = s;
      const figHtml = fig && (fig.figure === 'occlusion' ? occlusion(fig) : `<div class="jvpcompare">${figure(fig.normal, 'jvpn')}${figure(fig.abnormal, 'onlyrev')}</div>`);
      return { ...esc(rest), ...(figHtml && { figHtml }), ...(after && { figAfter: figure(after, 'small') }) };
    }
    case 'flowpoll': {
      const { lecture: card, ...rest } = s;
      return { ...esc(rest), ...(card && { afterChart: lecture(card) }) };
    }
    default:
      return esc(s);
  }
}

type Patch = [find: string | RegExp, replace: string];
function patch(name: string, source: string, patches: Patch[]): string {
  return patches.reduce((text, [find, replace]) => {
    const count = typeof find === 'string' ? text.split(find).length - 1 : (text.match(new RegExp(find.source, 'g')) ?? []).length;
    if (count !== 1) throw new Error(`The case engine's ${name} changed: a patch matched ${count} times. Update the patches in packages/engines/src/case/render.ts.`);
    return text.replace(find, () => replace);
  }, source);
}

/** Presenter details placed only on the hand-in PDF cover, never in published pages. */
export interface CasePresenter {
  name?: string;
  id?: string;
  group?: string;
}

const PDF_CSS = `
@page { size: 1280px 720px; margin: 0; }
:root { --fs: 18px; --rail: 218px; }
html, body { height: auto; overflow: visible; background: var(--paper); }
.pdf-page { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; width: 1280px; height: 720px; overflow: hidden; break-after: page; page-break-after: always; }
.pdf-page:last-child { break-after: auto; page-break-after: auto; }
.pdf-page .stage { min-width: 0; min-height: 0; overflow: hidden; padding: 14px 16px; }
.pdf-page .stage > .card { min-height: 100%; }
.pdf-page[data-kind="title"] .shell { grid-template-columns: minmax(0, 1fr); }
.pdf-page[data-kind="title"] .rail { display: none; }
body.pdf .pager .btn { display: none !important; }
@media print { * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }`;

const PDF_BOOT = `var pages = document.createElement('div');
  pages.id = 'pdf-pages';
  document.body.appendChild(pages);
  for (var pi = 0; pi < FIRST_BONUS; pi++) {
    render(S[pi].id);
    var copy = $('#app').cloneNode(true);
    copy.removeAttribute('id');
    copy.className = 'pdf-page';
    copy.setAttribute('data-kind', S[pi].kind);
    copy.setAttribute('data-slide', S[pi].id);
    copy.querySelector('#stage').className = 'stage';
    $$('[id]', copy).forEach(function (el) { el.removeAttribute('id'); });
    pages.appendChild(copy);
  }
  $('#app').remove();
  var done = function () { $$('.pdf-page .fc').forEach(drawEdges); document.documentElement.setAttribute('data-ready', '1'); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(done); else done();`;

const pdfTitle = (title: string) => {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9ก-๙]+/g, '-').replace(/^-|-$/g, '');
  return `${slug || 'case'}-hand-in`;
};

function buildCase(input: CaseDoc, view: 'student' | 'tutor' | 'pdf', presenter?: CasePresenter): string {
  const doc = CaseDoc.parse(input);
  const slides = [{ id: 'start', kind: 'title', sec: -1, t: doc.cover.t, say: safe(doc.cover.say) }, ...doc.slides.map(slide)];
  const images = [...new Set([...JSON.stringify(slides).matchAll(/(?:src|data-full)=\\"img\/([\w.-]+)/g)].map((m) => m[1]!))];
  const qr = Object.fromEntries(
    slides.map(({ id }) => [id, toSvgSource(generate(doc.address + (id === 'start' ? '' : `#${id}`)), { on: '#000000', off: '#ffffff', pad: 4 })]),
  );
  const key = JSON.stringify(doc.key);
  const who = view === 'pdf' && presenter
    ? JSON.stringify({ name: escapeHtml((presenter.name ?? '').trim()), id: escapeHtml((presenter.id ?? '').trim()), group: escapeHtml((presenter.group ?? '').trim()) })
    : "{ name: '', id: '', group: '' }";
  const pdfPatches: Patch[] = view === 'pdf'
    ? [
        ['var PDF = /[?&]pdf=1/.test(location.search);', 'var PDF = true;'],
        ["var want = location.hash ? location.hash.slice(1) : 'start';\n  render(byId[want] !== undefined ? want : 'start');", PDF_BOOT],
      ]
    : [];
  // A learner who comes back opens the slide they left (the engine saves it as they go; a slide the case no longer has opens
  // the cover). A hash still wins, so a slide's QR code opens that slide. The tutor view starts on the cover, as the presenter
  // expects, and the PDF builds every slide.
  const reopenPatches: Patch[] = view === 'student'
    ? [["var want = location.hash ? location.hash.slice(1) : 'start';", "var want = location.hash ? location.hash.slice(1) : LS.get('pos', 'start');"]]
    : [];
  const script = [
    `window.ALI_BASE = ${JSON.stringify(doc.address)};`,
    // The presenter's details go on the PDF's cover only (never into the published site).
    `window.ALI_PRESENTER = ${who};`,
    `window.ALI_QR = ${JSON.stringify(qr)};`,
    `window.ALI = ${JSON.stringify({ slides, sections: esc(doc.sections), flow: esc(doc.flow) })};`,
    patch('app.js', app, [
      ["localStorage.getItem('ali:' + k)", `localStorage.getItem(${key} + ':' + k)`],
      ["localStorage.setItem('ali:' + k,", `localStorage.setItem(${key} + ':' + k,`],
      ["new BroadcastChannel('ali-case4')", `new BroadcastChannel(${key})`],
      [/var DOWNLOAD = '[^\n]*';/, `var DOWNLOAD = ${JSON.stringify(doc.pdf ? `<a class="btn dlbtn" href="${doc.pdf}" download>&#8595; Download PDF</a>` : '')};`],
      [/'<div class="kick">[^\n]*<\/div>' \+/, `'<div class="kick">' + ${JSON.stringify(`${safe(doc.course)} · Case presentation`)} + '</div>' +`],
      ["'<h1>Acute limb ischemia</h1>' +", `'<h1>' + ${JSON.stringify(safe(doc.title))} + '</h1>' +`],
      [/'<p class="lede">[^\n]*<\/p>' \+ presenterHtml\(\)/, `'<p class="lede">' + ${JSON.stringify(safe(doc.lede))} + '</p>' + presenterHtml()`],
      [/\['cxr-ac81\.jpg'[^\]]*\]/, JSON.stringify(images)],
      [/function qrSvg\(id\) \{[\s\S]*?\n  \}/, 'function qrSvg(id) { return window.ALI_QR[id] || window.ALI_QR.start; }'],
      ["e[1] === 'atp'", 'FLOW.nodes[e[1]].chip'],
      ["known: ['occl']", 'known: FLOW.order.length ? [FLOW.order[0]] : []'],
      ["arterial occlusion'", "' + (FLOW.nodes[FLOW.order[0]] ? FLOW.nodes[FLOW.order[0]].t.toLowerCase() : '')"],
      [
        `'<div class="score"><span id="scoreTxt"></span><button type="button" class="btn primary" id="morePractice">More practice (' + (S.length - FIRST_BONUS) + ')</button>'`,
        `'<div class="score"><span id="scoreTxt"></span>' + (S.length > FIRST_BONUS ? '<button type="button" class="btn primary" id="morePractice">More practice (' + (S.length - FIRST_BONUS) + ')</button>' : '')`,
      ],
      ...pdfPatches,
      ...reopenPatches,
    ]),
  ].join('\n');
  const style = view === 'pdf' ? `${css}\n${PDF_CSS}` : css;
  const shared: Patch[] = [
    ['<link rel="stylesheet" href="style.css">', `<style>\n${style}\n</style>`],
    [/<script src="config\.js"><\/script>[\s\S]*<script src="(?:live|app)\.js"><\/script>/, `<script>\n${script}\n</script>`],
  ];
  const [title, course] = [plain(doc.title), plain(doc.course)];
  return view === 'tutor'
    ? patch('tutor.html', tutorHtml, [...shared, [/<title>[^<]*<\/title>/, `<title>Tutor · ${title}</title>`]])
    : patch('index.html', indexHtml, [
        ...shared,
        [/<title>[^<]*<\/title>/, `<title>${view === 'pdf' ? pdfTitle(doc.title) : `${title} · ${course}`}</title>`],
        [/<meta name="description" content="[^"]*">/, `<meta name="description" content="Click-through case presentation: ${title}, ${course}.">`],
        ['<div><b>Acute limb ischemia</b><small>CVS I &#183; Case 4</small></div>', `<div><b>${safe(doc.title)}</b><small>${safe(doc.course)}</small></div>`],
        ['<div class="url">punnawit9285.github.io/ acute-limb-ischemia</div>', `<div class="url">${escapeHtml(doc.address.replace('https://', ''))}</div>`],
      ]);
}

/** One page of the case site as a single self-contained HTML file: the student view, or the tutor view with every answer open. Never accepts presenter details. */
export function renderCase(input: CaseDoc, view: 'student' | 'tutor'): string {
  return buildCase(input, view);
}

/** Printable hand-in PDF HTML: cover (with optional presenter details) and every talk slide, light theme, every answer open, one 1280×720 page per slide. */
export function renderCasePdf(input: CaseDoc, presenter?: CasePresenter): string {
  return buildCase(input, 'pdf', presenter);
}
