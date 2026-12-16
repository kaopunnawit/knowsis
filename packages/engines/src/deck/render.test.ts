import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { FIXTURE, FLOW_FIXTURE, SUB_FIXTURE, WIDE_FLOW_FIXTURE, XSS_FLOW_FIXTURE } from './deck.fixture.ts';
import flowApp from './flow-app.js?raw';
import { type DeckConcept, type DeckDoc, type DeckFigure, deckSlug, renderDeck, renderDeckPdf } from './render.ts';

const student = renderDeck(FIXTURE, 'student');
const tutor = renderDeck(FIXTURE, 'tutor');
const script = (html: string) => html.slice(html.indexOf('<script>'), html.lastIndexOf('</script>'));

/** Runs a rendered deck's engine and data (lib.js, the sections, lite-engine.js, the card specs) as the page does, up to
 * the deck app, and returns the bundled engine's CVS with each concept card's html as the deck shows it. */
function engine(html: string) {
  const code = html.slice(html.indexOf('<script>\n') + 9);
  const page: Record<string, unknown> = {};
  page.window = page;
  runInNewContext(code.slice(0, code.indexOf('\n', code.indexOf('\nwindow.DECK = ') + 1)), page);
  const CVS = page.CVS as { sections: Array<{ items: Array<{ id: string; html?: string }> }>; li: (text: string) => string };
  return { CVS, card: (id: string) => CVS.sections.flatMap((s) => s.items).find((it) => it.id === id)!.html! };
}

/** Runs a rendered PDF page's script (the engine, the data and print-app.js) on a stand-in page where everything fits,
 * and returns all the html the page builder put on its pages. */
function printed(html: string) {
  const out: string[] = [];
  const node = () => {
    const el: Record<string, unknown> = { style: {}, childNodes: [], scrollHeight: 0, clientHeight: 0, append() {}, setAttribute() {}, toggleAttribute() {}, querySelectorAll: () => [] };
    el.insertAdjacentHTML = (_: string, h: string) => out.push(h);
    el.parentElement = el.firstElementChild = el.lastElementChild = el;
    return el;
  };
  const page: Record<string, unknown> = { document: { querySelector: node, createElement: node, documentElement: node(), fonts: { ready: Promise.resolve() }, images: [] } };
  page.window = page;
  runInNewContext(html.slice(html.indexOf('<script>\n') + 9, html.lastIndexOf('</script>')), page);
  return out.join('');
}

/** True when every element closes inside the one it opened in, so no list item holds half of a blank or a bold. */
function balanced(html: string) {
  const open: string[] = [];
  for (const [, end, name] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi)) {
    if (/^(br|img|hr|wbr)$/i.test(name!)) continue;
    if (!end) open.push(name!);
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}
/** SUB_FIXTURE with R-C1 written as these lines, run with the bundled engine: the card's html. */
const cardWith = (lines: string[]) => {
  const doc: DeckDoc = structuredClone(SUB_FIXTURE);
  (doc.sections[0]!.items[0] as DeckConcept).lines = lines;
  return engine(renderDeck(doc, 'student')).card('R-C1');
};

describe('deck Engine', () => {
  it('names the deck after this course everywhere the source deck named its own', () => {
    for (const html of [student, tutor]) {
      for (const theirs of ['NS I', 'nsdeck', 'nstutor', 'ns-peer-82', 'kaopunnawit', 'Peer Support 82</b><small>Anatomy']) expect(html).not.toContain(theirs);
      expect(html).toContain('<b>Peer support 82</b>');
    }
    expect(student).toContain('<small>Regulation of blood pressure · 1 topic</small>');
    expect(student).toContain("localStorage.getItem(DECK.key + ':deck:' + k)");
    expect(tutor).toContain("localStorage.getItem(DECK.key + ':deck:pos')");
    expect(tutor).toContain('new BroadcastChannel(DECK.key)');
    expect(student).toContain('window.DECK = {"key":"cvs1-fixture"');
  });

  it('gives the student deck its Reset progress button and the tutor deck its notes, script and PDF links', () => {
    expect(student).toContain('id="resetBtn" title="Clear the revealed blanks, answers and your place saved in this browser">Reset progress</button>');
    expect(tutor).not.toContain('resetBtn');
    expect(tutor).toContain('window.TUTOR_NOTES = {"R-C1":{"b":["เปรียบเหมือน thermostat ของความดัน"],"d":["BP -> sinus -> NTS -> vagus"]}}');
    expect(tutor).toContain('"say":{"R-C1":"Follow the arrows.","R1":"Which nerve is it?"}');
    expect(tutor).toContain('href=\\"cvs1-regulation-tutor.pdf\\" download>Tutor PDF<\\/a>');
    expect(student).not.toContain('TUTOR_SCRIPT');
  });

  it('says that progress is kept in this browser, follows the deck’s own key when another tab saves, and links the tutor deck to the student deck a published site has', () => {
    expect(student).toContain('the deck goes back to the first card. This clears what is saved in this browser.');
    expect(student).toContain("e.key === DECK.key + ':deck:state'");
    expect(student).not.toContain('nsdeck');
    // A published deck has index.html beside tutor.html; a file downloaded alone, or the Studio's preview, has no sibling.
    expect(tutor).toContain('<a class="decklink" id="studentLink" href="index.html"');
    expect(tutor).not.toContain('student.html');
    expect(tutor).toContain("if (!/^https?:$/.test(location.protocol)) document.getElementById('studentLink').hidden = true;");
    expect(student).not.toContain('studentLink');
  });

  it('keeps a tutor diagram from ending or swallowing the page script', () => {
    const hostile: DeckDoc = structuredClone(FIXTURE);
    hostile.tutor!.notes!['R-C1']!.d = 'A <!-- B\n<script> C\n</script> D';
    const html = renderDeck(hostile, 'tutor');
    expect(script(html)).not.toMatch(/<!--|<\/script/);
    expect(html).toContain('"d":["A <\\!-- B","<script> C","<\\/script> D"]');
  });

  it('keeps each card line’s block syntax and escapes the text after it', () => {
    const hostile: DeckDoc = structuredClone(FIXTURE);
    const card = hostile.sections[0]!.items[0] as Extract<DeckDoc['sections'][0]['items'][0], { t: 'c' }>;
    card.lines = ['> A → {{B}}', '- <img src=x onerror=alert(1)> and <b>bold</b>', '@F1'];
    const html = renderDeck(hostile, 'student');
    expect(html).toContain('S_("R-C1", ["> A → {{B}}","- &lt;img src=x onerror=alert(1)&gt; and <b>bold<\\/b>","@F1"]);');
  });

  it('never lets model text close the script or add a tag', () => {
    const hostile: DeckDoc = structuredClone(FIXTURE);
    hostile.title = 'Regulation </script><script>alert(1)</script>';
    const q = hostile.sections[0]!.items[1] as Extract<DeckDoc['sections'][0]['items'][0], { t: 'q' }>;
    q.q = '<iframe src=//x></iframe> which nerve?';
    const html = renderDeck(hostile, 'student');
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(script(html)).not.toMatch(/<iframe|<script>alert/);
  });

  it('refuses a figure or link that is not a web address, an image or a relative path, and a key with spaces', () => {
    const bad: DeckDoc = structuredClone(FIXTURE);
    (bad.sections[0]!.items[0] as { figures: Array<{ src: string }> }).figures[0]!.src = 'javascript:alert(1)';
    expect(() => renderDeck(bad, 'student')).toThrow(/must be a web address/);
    expect(() => renderDeck({ ...FIXTURE, key: 'cvs 1' }, 'student')).toThrow(/letters, digits and hyphens/);
  });

  it('reads the engine files exactly as copied from ns-peer-tutoring at ff3df6e, with the sub-points of cellbio-peer-tutoring at 287655a and Knowsis’s two fixes to them (#371), and the saved state of ns-peer-tutoring at a6c6136 in deck-app.js', () => {
    const pinned: Record<string, string> = {
      'base.css': 'fe8f91ac098a2ce86c6fbac6aa9ee1a61abe37fc54078b97ed81223aedc78990',
      'deck-app.js': 'c8e700d5135584599626dfc4f7f70f6475cbca85ba5e493bae37916d5059d1c9',
      'deck-body.html': 'd0d5a6e4cf8a09382f14101ab765cffc48c9f5ab79dac96d9cad9208b50bd815',
      'deck.css': 'e69676afc10bcdd2d8d360311f62b45f4ec79da47e34f089b3f062f15200dc39',
      'lib.js': 'e026d1db16edf3129d66d9f790ae41f2c763a24d378cfcad24ba4f9e2455a9c4',
      'lite-engine.js': 'df999e3dc6b60150b6479dfb9e65e8b5e09159cae2890c9b08ee33f5af321971',
      'notes-app.js': 'b225e2a62b75f70047655c7371f8848c26097bdeebb0a2e1572d9d991114582e',
      'notes-body.html': 'de744a93ccab3cad5f3bb11dc6d61064610446e77a771bcb01298c8467de11a4',
      'notes.css': 'cde520975b04b5fecad2eaaf8f8a7ef4e89aa6f82adbff962286bf33f82f992b',
      'print.css': 'eb9f831b428592dec56e05094b01926ab6a7906e3a9354fd8c02fd703afd501d',
    };
    const dir = new URL('../../../../prompts/peer-tutoring/engine/', import.meta.url);
    const actual = Object.fromEntries(Object.keys(pinned).map((f) => [f, createHash('sha256').update(readFileSync(new URL(f, dir))).digest('hex')]));
    expect(actual).toEqual(pinned);
  });
});

describe('the fingerprint a saved card is kept or dropped by', () => {
  // The page's own fpOf, cut out of the rendered page. It reads only the item it is given: a card's html.
  const source = /function fpOf\(it\) \{[\s\S]*?\n  \}/.exec(student)?.[0];
  if (!source) throw new Error('The rendered page has no fpOf(it) to run. Update this test with the engine.');
  const fpOf = runInNewContext(`(${source})`) as (it: { t: 'c'; html: string }) => string;
  /** The fingerprint of FIXTURE's card R-C1 with its slide changed as given. */
  const fingerprint = (slide: Partial<DeckFigure>) => {
    const doc: DeckDoc = structuredClone(FIXTURE);
    const card = doc.sections[0]!.items[0] as DeckConcept;
    card.figures[0] = { ...card.figures[0]!, ...slide };
    return fpOf({ t: 'c', html: engine(renderDeck(doc, 'student')).card('R-C1') });
  };

  it('leaves only the blob: address of a slide out, so the Studio’s preview keeps a card’s blanks when opened again but not when the slide’s page, caption or size changed', () => {
    const slide = { src: 'blob:https://knowsis.test/1111', caption: 'Reflex arc', source: 'Regulation slides, p.12', width: 1600, height: 900 };
    const was = fingerprint(slide);
    expect(fingerprint({ ...slide, src: 'blob:https://knowsis.test/2222' })).toBe(was);
    for (const changed of [{ source: 'Regulation slides, p.13' }, { caption: 'Reflex arc, labelled' }, { width: 1200 }, { height: 1000 }]) {
      expect(fingerprint({ ...slide, ...changed }), JSON.stringify(changed)).not.toBe(was);
    }
  });

  it('keeps a published deck’s img/ path and a downloaded page’s data: URL of a slide in it', () => {
    const gif = (data: string) => `data:image/gif;base64,${data}`;
    expect(fingerprint({ src: 'img/reg-1.jpg' })).not.toBe(fingerprint({ src: 'img/reg-2.jpg' }));
    expect(fingerprint({ src: gif('R0lGODlhAQABAAAAACw=') })).not.toBe(fingerprint({ src: gif('R0lGODlhAgABAAAAACw=') }));
  });
});

describe('sub-points, run with the bundled engine', () => {
  const html = renderDeck(SUB_FIXTURE, 'student');
  const { CVS, card } = engine(html);

  it('renders a line written "Head:\\n- a\\n- b" as the head and a nested list, in a bullet and in a trap box', () => {
    expect(card('R-C1')).toContain('<ul class="lt-pts"><li>Baroreceptors:<ul class="sub"><li>carotid sinus (<span class="cz">CN IX</span>)</li><li>aortic arch (CN X)</li></ul></li></ul>');
    expect(card('R-C1')).toContain('<div class="lt-trap">Not the same:<ul class="sub"><li>carotid sinus = <span class="cz">baroreceptor</span></li><li>carotid body = chemoreceptor</li></ul></div>');
  });

  it('keeps the first sub-point of a table cell that starts with one, with no literal "- "', () => {
    expect(card('R-C1')).toContain('<td>Carotid sinus</td><td><ul class="sub"><li><span class="cz">stretch</span> of the wall</li><li>signals via CN IX</li></ul></td>');
    expect(card('R-C1')).not.toMatch(/<td>-|<li>- /);
  });

  it('renders a Thai bullet with sub-points as its head and a nested list, in every Thai list the decks draw', () => {
    expect(CVS.li('Carotid sinus nerve:\n- มาจาก <b>CN IX</b>\n- ส่งสัญญาณไป NTS')).toBe('<li>Carotid sinus nerve:<ul class="sub"><li>มาจาก <b>CN IX</b></li><li>ส่งสัญญาณไป NTS</li></ul></li>');
    expect(CVS.li('BP ↑ → HR ↓')).toBe('<li>BP ↑ → HR ↓</li>');
    // The deck and notes apps, after the data: every Thai, trap, note and 80% list goes through CVS.li.
    for (const page of [html, renderDeck(SUB_FIXTURE, 'tutor')]) {
      const app = script(page).slice(script(page).indexOf('\nwindow.DECK = '));
      expect(app).toContain('return CVS.li(');
      expect(app).not.toMatch(/'<li>' \+ \w+ \+ '<\/li>'/);
    }
  });

  it('renders a card with no sub-point to the same text as before; only its chain, trap and paragraph boxes are divs', () => {
    // R-C1 of the fixture deck as the engine at ns-peer-tutoring ff3df6e rendered it, without its figure.
    const before =
      '<div class="two lt-two"><div class="lt"><p class="lt-chain">BP ↑ <span class="lt-ar">→</span> wall stretch <span class="lt-ar">→</span> carotid sinus (<span class="cz">CN IX</span>) + aortic arch (CN X) <span class="lt-ar">→</span> <span class="cz">NTS</span></p><p class="lt-chain">Then: vagus ↑ <span class="lt-ar">→</span> HR ↓ · sympathetic ↓ <span class="lt-ar">→</span> BP back down</p><p class="lt-trap">Carotid sinus = <span class="cz">baroreceptor</span> · carotid body = chemoreceptor</p></div><div class="lt-figs"></div></div>';
    const plain = engine(student).card('R-C1').replace(/<figure[\s\S]*?<\/figure>/g, '');
    const text = (h: string) => h.replace(/<[^>]+>/g, '');
    expect(text(plain)).toBe(text(before));
    expect(plain).toBe(before.replace(/<p (class="lt-\w+")>/g, '<div $1>').replace(/<\/p>/g, '</div>'));
  });

  it('gives each piece of a blank or a bold that a sub-point break cuts its own complete markup', () => {
    const html = cardWith([
      '- {{Baroreceptors:\n- carotid sinus}}\n- aortic arch (CN X)',
      '! <b>Not the same:\n- carotid sinus = baroreceptor</b>\n- carotid body = chemoreceptor',
    ]);
    expect(html).toContain('<ul class="lt-pts"><li><span class="cz">Baroreceptors:</span><ul class="sub"><li><span class="cz">carotid sinus</span></li><li>aortic arch (CN X)</li></ul></li></ul>');
    expect(html).toContain('<div class="lt-trap"><b>Not the same:</b><ul class="sub"><li><b>carotid sinus = baroreceptor</b></li><li>carotid body = chemoreceptor</li></ul></div>');
    expect(balanced(html)).toBe(true);
    expect(CVS.li('<b>Baroreflex:\n- BP ↑ → vagus ↑</b>\n- HR ↓')).toBe('<li><b>Baroreflex:</b><ul class="sub"><li><b>BP ↑ → vagus ↑</b></li><li>HR ↓</li></ul></li>');
    // One element inside another closes inner first and opens outer first; a line break is never an open element.
    expect(CVS.li('<b><i>Baroreflex:\n- BP ↑ → vagus ↑</i></b>')).toBe('<li><b><i>Baroreflex:</i></b><ul class="sub"><li><b><i>BP ↑ → vagus ↑</i></b></li></ul></li>');
    expect(CVS.li('Baroreflex:<br>BP ↑\n- vagus ↑')).toBe('<li>Baroreflex:<br>BP ↑<ul class="sub"><li>vagus ↑</li></ul></li>');
  });

  it('renders a table row that ends in a line break with the columns it has, and trims a tab or no-break space at a cell edge', () => {
    const html = cardWith(['| Site | Senses |\n', '|\tCarotid sinus\t| {{stretch}} of the wall |\r\n']);
    expect(html).toContain('<thead><tr><th>Site</th><th>Senses</th></tr></thead><tbody><tr><td>Carotid sinus</td><td><span class="cz">stretch</span> of the wall</td></tr></tbody>');
  });
});

describe('sub-points in the PDFs, run with the page builder', () => {
  it('renders a sub-point in the Tutor PDF’s 80% list, tutor notes and traps as its head and a nested list', () => {
    const pdf = printed(renderDeckPdf(SUB_FIXTURE, 'tutor'));
    expect(pdf).toContain('<div class="tu80"><div class="tp-head">Understand it: the 80%</div><ol><li>Stretch drives the reflex:<ul class="sub"><li>carotid sinus (CN IX)</li><li>aortic arch (CN X)</li></ul></li></ol></div>');
    expect(pdf).toContain('<div class="tnotes"><div class="tn-head">โน้ตผู้สอน · นอกเหนือจากสไลด์</div><ul><li>เปรียบเหมือน thermostat ของความดัน:<ul class="sub"><li>BP ↑ → vagus ↑</li><li>HR ↓</li></ul></li></ul>');
    expect(pdf).toContain('<div class="ttraps"><div class="tp-head">จุดหลอกข้อสอบที่พบบ่อย (Exam Traps)</div><ul><li>Carotid:<ul class="sub"><li>sinus = baroreceptor</li><li>body = chemoreceptor</li></ul></li></ul></div>');
  });

  it('renders a sub-point in the AC-based learning PDF’s Thai explanations as its head and a nested list', () => {
    const pdf = printed(renderDeckPdf(SUB_FIXTURE, 'ac'));
    expect(pdf).toContain('<ul class="xtx"><li><b>Baroreflex</b>:<ul class="sub"><li>BP ↑ → vagus ↑</li><li>HR ↓</li></ul></li></ul>');
    expect(pdf).not.toContain('tu80');
  });
});

describe('AC-based learning PDF page', () => {
  const pdf = renderDeckPdf(FIXTURE, 'ac', { links: FIXTURE.links });
  const withTitle = (title: string) => renderDeckPdf({ ...FIXTURE, title }, 'ac');

  it('is named after the deck, so Chrome offers that file name, and prints the deck title in the page footer', () => {
    expect(pdf).toContain('<title>cvs-i-regulation-of-blood-pressure-ac-based-learning</title>');
    expect(pdf).toContain('@bottom-left { content: "CVS I: Regulation of blood pressure · AC-based learning";');
    for (const theirs of ['NS I', 'nsdeck', 'nstutor', 'ns-peer-82', 'kaopunnawit.github.io', 'ns1-anatomy', 'Anatomy, Physiology']) expect(pdf).not.toContain(theirs);
  });

  it('carries the deck’s data and the page builder, with no tutor layers', () => {
    expect(pdf).toContain('window.DECK = {"key":"cvs1-fixture"');
    expect(pdf).toContain('CVS.add({"id":"R"');
    expect(pdf).toContain('S_("R-C1", ["> BP ↑ → wall stretch');
    expect(pdf).toContain('window.THAI_EXPLAIN = {"R-C1":["<b>Baroreflex<\\/b>');
    expect(pdf).toContain('window.PRINT = {"kind":"ac","label":"AC-based learning"};');
    expect(pdf).toContain("document.documentElement.setAttribute('data-fitted', '1')");
    expect(pdf).not.toMatch(/window\.TUTOR_\w+ =/);
    expect(pdf).not.toContain('deck-app');
  });

  it('draws a QR code for each link it is given and none without links', () => {
    expect(pdf).toContain('"caption":"Scan to open the interactive deck"');
    expect(pdf).toMatch(/"svg":"<svg xmlns=/);
    expect(withTitle('x')).toContain('"links":[]');
  });

  it('keeps a hostile title inside the footer string, the file name and the page script', () => {
    const html = withTitle('Heme </style><script>alert(1)</script> "x" \\');
    expect(html.match(/<\/style/gi)).toHaveLength(1);
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(html).toContain('<title>heme-style-script-alert-1-script-x-ac-based-learning</title>');
    expect(html).toContain('content: "Heme \\3c /style>\\3c script>alert(1)\\3c /script> \\22 x\\22  \\5c  · AC-based learning"');
  });

  it('names a Thai title by its letters and falls back when a title has none', () => {
    expect(deckSlug('CVS I: Regulation of blood pressure')).toBe('cvs-i-regulation-of-blood-pressure');
    expect(deckSlug('ระบบหัวใจ I · Café')).toBe('ระบบหัวใจ-i-cafe');
    expect(withTitle('★')).toContain('<title>deck-ac-based-learning</title>');
  });
});

describe('Tutor PDF page', () => {
  const pdf = renderDeckPdf(FIXTURE, 'tutor', { links: FIXTURE.links });

  it('is named <course-topic>-tutor, so Chrome offers that file name, and prints "Tutor guide" in the page footer', () => {
    expect(pdf).toContain('<title>cvs-i-regulation-of-blood-pressure-tutor</title>');
    expect(pdf).toContain('@bottom-left { content: "CVS I: Regulation of blood pressure · Tutor guide";');
    expect(renderDeckPdf({ ...FIXTURE, title: 'ระบบหัวใจ I' }, 'tutor')).toContain('<title>ระบบหัวใจ-i-tutor</title>');
    for (const theirs of ['NS I', 'nsdeck', 'nstutor', 'ns-peer-82', 'kaopunnawit.github.io', 'ns1-anatomy', '· AC-based learning"']) expect(pdf).not.toContain(theirs);
  });

  it('carries the tutor layers the AC-based learning PDF leaves out', () => {
    expect(pdf).toContain('window.PRINT = {"kind":"tutor","label":"Tutor guide"};');
    expect(pdf).toContain('window.TUTOR_NOTES = {"R-C1":{"b":["เปรียบเหมือน thermostat ของความดัน"],"d":["BP -> sinus -> NTS -> vagus"]}}');
    expect(pdf).toContain('"say":{"R-C1":"Follow the arrows.","R1":"Which nerve is it?"}');
    expect(pdf).toContain('window.THAI_SEC = {"R":{"big":"ความดันขึ้น');
    expect(renderDeckPdf(FIXTURE, 'ac')).not.toMatch(/window\.TUTOR_\w+ =/);
  });

  it('keeps a tutor diagram from ending or swallowing the page script', () => {
    const hostile: DeckDoc = structuredClone(FIXTURE);
    hostile.tutor!.notes!['R-C1']!.d = 'A <!-- B\n<script> C\n</script> D';
    const html = renderDeckPdf(hostile, 'tutor');
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(script(html)).not.toMatch(/<!--/);
    expect(html).toContain('"d":["A <\\!-- B","<script> C","<\\/script> D"]');
  });
});

describe('deck flowcharts (interactive and static PDF)', () => {
  it('embeds flowchart data, CSS and renderer only when flows are present', () => {
    expect(student).not.toContain('window.DECK_FLOWS');
    const live = renderDeck(FLOW_FIXTURE, 'student');
    const liveTutor = renderDeck(FLOW_FIXTURE, 'tutor');
    const acPdf = renderDeckPdf(FLOW_FIXTURE, 'ac');
    const tutorPdf = renderDeckPdf(FLOW_FIXTURE, 'tutor');
    for (const html of [live, liveTutor, acPdf, tutorPdf]) {
      expect(html).toContain('window.DECK_FLOWS = [{"id":"audiogram"');
      expect(html).toContain('.flowx {');
      expect(html).toContain('window.FLOWS = {');
      expect(html).toContain('"@flow:audiogram"');
    }
    expect(acPdf).toContain('window.FLOWS.printHtml(id)');
    expect(tutorPdf).toContain('window.FLOWS.printHtml(id)');
  });

  it('neutralizes hostile XSS and script-breakout payloads across every flowchart field and rejects unsafe ids', () => {
    for (const html of [renderDeck(XSS_FLOW_FIXTURE, 'student'), renderDeckPdf(XSS_FLOW_FIXTURE, 'ac')]) {
      expect(html.match(/<\/script/gi)).toHaveLength(1);
      expect(script(html)).not.toContain('</script>');
      expect(html).not.toContain('onclick=');
    }
    const badFlowId: DeckDoc = { ...FLOW_FIXTURE, flows: [{ ...FLOW_FIXTURE.flows![0]!, id: 'constructor' }] };
    expect(() => renderDeck(badFlowId, 'student')).toThrow(/Invalid flowchart id/);
    const badNodeId: DeckDoc = {
      ...FLOW_FIXTURE,
      flows: [{ ...FLOW_FIXTURE.flows![0]!, nodes: [{ id: '__proto__', label: 'x', kind: 'start' }] }],
    };
    expect(() => renderDeck(badNodeId, 'student')).toThrow(/Invalid flowchart node id/);
    const badNodeKind: DeckDoc = {
      ...FLOW_FIXTURE,
      flows: [{
        ...FLOW_FIXTURE.flows![0]!,
        nodes: [{ id: 'q1', label: 'x', kind: 'decision" onmouseover="window.pwned=4' as 'decision' }],
      }],
    };
    expect(() => renderDeck(badNodeKind, 'student')).toThrow(/Invalid flowchart node kind/);

    // Even if a direct caller bypasses checkedFlows, flow-app.js whitelists node.kind.
    const fakeWin: Record<string, unknown> = { PRINT: true, DECK_FLOWS: badNodeKind.flows };
    new Function('window', flowApp)(fakeWin);
    const rendered = (fakeWin.FLOWS as { printHtml: (id: string) => string }).printHtml('audiogram');
    expect(rendered).not.toContain('onmouseover');
    expect(rendered).toContain('class="fx-node k-decision"');
  });

  it('expands SVG viewBox for 6-box layers and wraps Thai text on grapheme boundaries', () => {
    const fakeWin: Record<string, unknown> = { PRINT: true, DECK_FLOWS: WIDE_FLOW_FIXTURE.flows };
    new Function('window', flowApp)(fakeWin);
    const svg = (fakeWin.FLOWS as { printHtml: (id: string) => string }).printHtml('audiogram');
    const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
    expect(vb).not.toBeNull();
    const W = Number(vb![1]);
    expect(W).toBeGreaterThan(760);
    const rects = [...svg.matchAll(/<g class="fx-node[^"]*"><rect x="(-?\d+)" y="\d+" width="(\d+)"/g)];
    expect(rects).toHaveLength(7);
    for (const [, xs, ws] of rects) {
      const x = Number(xs), w = Number(ws);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(W);
    }
    const lines = [...svg.matchAll(/<text class="fx-t"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]!);
    const thaiLines = lines.filter((l) => /[\u0E00-\u0E7F]/.test(l));
    expect(thaiLines.length).toBeGreaterThan(1);
    for (const line of thaiLines) expect(line, line).not.toMatch(/^[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/);
  });

  /** A deck page's flowchart widget on a browser with the given localStorage: what it draws, and a learner's clicks on it. */
  function flowPage(flows: DeckDoc['flows'], store: Record<string, string> = {}, extra: Record<string, unknown> = {}, flowId = 'audiogram') {
    const localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) };
    const win: Record<string, unknown> = { DECK: { key: 'cvs1-flow' }, DECK_FLOWS: flows, ...extra };
    const listeners: Record<string, (e: unknown) => void> = {};
    new Function('window', 'localStorage', 'document', flowApp)(win, localStorage, { addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners[type] = fn) });
    const attrs: Record<string, string> = { 'data-flow': flowId };
    const el = { innerHTML: '', classList: { contains: () => false }, getAttribute: (n: string) => attrs[n] ?? null, setAttribute: (n: string, v: string) => void (attrs[n] = v), querySelector: () => null };
    (win.FLOWS as { mount: (root: unknown) => void }).mount({ querySelectorAll: () => [el] });
    const click = (action: string, key?: string) => {
      const button = { disabled: false, getAttribute: (n: string) => (n === 'data-a' ? action : n === 'data-k' ? (key ?? null) : null) };
      listeners.click!({ target: { closest: (sel: string) => (sel === '.flowx' ? el : sel === '[data-a]' ? button : null) } });
    };
    return { html: () => el.innerHTML, click, store };
  }
  const FLOWS_KEY = 'cvs1-flow:deck:flows';
  /** The walk of the learner of the fixture's first flowchart: the sensorineural case, at its second step. */
  const walked = () => {
    const page = flowPage(FLOW_FIXTURE.flows);
    page.click('case', 'case_snhl');
    page.click('next');
    return page.store;
  };
  const edited = FLOW_FIXTURE.flows!.map((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'q2' ? { ...n, label: 'Air-bone gap of 10 dB or more?' } : n)) }));

  it('draws a saved walk as the learner left it, cut back to the steps and boxes the flowchart still has', () => {
    const store = walked();
    expect(flowPage(FLOW_FIXTURE.flows, { ...store }).html()).toMatch(/Step 2 of 3[\s\S]*<h4>Air-bone gap present\?<\/h4>/);
    const hand = (change: Record<string, unknown>) => ({ [FLOWS_KEY]: JSON.stringify({ audiogram: { ...JSON.parse(store[FLOWS_KEY]!).audiogram, ...change } }) });
    const cut = flowPage(FLOW_FIXTURE.flows, hand({ step: 9, sel: 'gone' })).html();
    expect(cut).toContain('Step 3 of 3');
    expect(cut).not.toContain('class="fx-explain"><h4>gone');
    expect(flowPage(FLOW_FIXTURE.flows, hand({ caseId: 'a_case_the_deck_lost' })).html()).toContain('fx-idle');
    expect(flowPage(FLOW_FIXTURE.flows, { [FLOWS_KEY]: '"not a walk"' }).html()).toContain('fx-idle');
  });

  it('applies a saved walk only to the flowchart it was made on', () => {
    const store = walked();
    expect(flowPage(FLOW_FIXTURE.flows, { ...store }).html()).toContain('Step 2 of 3');
    // The deck was republished with a box edited: the same ids, but not the same flowchart.
    expect(flowPage(edited, { ...store }).html()).toContain('fx-idle');
    // A walk saved without a fingerprint, or with one that is not the flowchart's, is not applied either.
    const { fp: _fp, ...bare } = JSON.parse(store[FLOWS_KEY]!).audiogram;
    expect(flowPage(FLOW_FIXTURE.flows, { [FLOWS_KEY]: JSON.stringify({ audiogram: bare }) }).html()).toContain('fx-idle');
    expect(flowPage(FLOW_FIXTURE.flows, { [FLOWS_KEY]: JSON.stringify({ audiogram: { ...bare, fp: 7 } }) }).html()).toContain('fx-idle');
    // What the learner does next on the republished flowchart replaces the old walk.
    const again = flowPage(edited, { ...store });
    again.click('case', 'case_mix');
    expect(flowPage(edited, { ...again.store }).html()).toContain('Mixed hearing loss');
  });

  it('applies a saved walk only while the flowchart’s cases are in the order they were walked in', () => {
    const store = walked();
    const reordered = FLOW_FIXTURE.flows!.map((f) => ({ ...f, cases: [...f.cases].reverse() }));
    expect(flowPage(FLOW_FIXTURE.flows, { ...store }).html()).toContain('Step 2 of 3');
    expect(flowPage(reordered, { ...store }).html()).toContain('fx-idle');
  });

  describe('in two tabs of one browser', () => {
    const two = [...FLOW_FIXTURE.flows!, { ...FLOW_FIXTURE.flows![0]!, id: 'second' }];
    const walks = (store: Record<string, string>) => Object.keys(JSON.parse(store[FLOWS_KEY] ?? '{}')).sort();

    it('does not bring back a walk another tab reset, when this tab walks another flowchart', () => {
      const a = flowPage(two);
      a.click('case', 'case_snhl');
      const b = flowPage(two, a.store, {}, 'second');
      // A resets: the deck's Reset progress removes the saved walks. B opened before it and still holds A's walk in memory.
      delete a.store[FLOWS_KEY];
      b.click('case', 'case_mix');
      expect(walks(a.store)).toEqual(['second']);
      expect(flowPage(two, a.store).html()).toContain('fx-idle');
    });

    it('keeps the walks of both tabs when each walks its own flowchart', () => {
      const store: Record<string, string> = {};
      const a = flowPage(two, store);
      const b = flowPage(two, store, {}, 'second');
      a.click('case', 'case_snhl');
      b.click('case', 'case_mix');
      expect(walks(store)).toEqual(['audiogram', 'second']);
      expect(flowPage(two, store).html()).toContain('Sensorineural');
      expect(flowPage(two, store, {}, 'second').html()).toContain('Mixed hearing loss');
    });
  });

  it('keeps no walk in the tutor deck', () => {
    const store = walked();
    expect(flowPage(FLOW_FIXTURE.flows, { ...store }, { TUTOR_NOTES: {} }).html()).toContain('fx-idle');
    const tutor = flowPage(FLOW_FIXTURE.flows, {}, { TUTOR_NOTES: {} });
    tutor.click('case', 'case_snhl');
    expect(tutor.store).toEqual({});
  });
});
