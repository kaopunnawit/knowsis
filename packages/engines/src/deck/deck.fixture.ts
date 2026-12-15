import type { DeckConcept, DeckDoc, DeckFigure, DeckItem, DeckMcq, DeckSection, DeckTrueFalse } from './render.ts';

/** A one-section deck for the Engine's tests and the browser fixture page. */
export const FIXTURE: DeckDoc = {
  key: 'cvs1-fixture',
  brand: 'Peer support 82',
  course: 'CVS I · Physiology',
  title: 'CVS I: Regulation of blood pressure',
  subtitle: 'Regulation of blood pressure · 1 topic',
  sections: [
    {
      id: 'R',
      short: 'Regulation',
      title: 'Short-term regulation of blood pressure',
      kind: 'Lecture',
      blurb: 'The baroreceptor reflex.',
      items: [
        {
          t: 'c',
          id: 'R-C1',
          title: 'Baroreceptor reflex',
          src: 'Regulation slides',
          figures: [{ src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNjAiIGhlaWdodD0iOTAiPjxyZWN0IHdpZHRoPSIxNjAiIGhlaWdodD0iOTAiIGZpbGw9IiNlZWYiLz48dGV4dCB4PSIxMCIgeT0iNTAiIGZvbnQtc2l6ZT0iMTQiPlJlZmxleCBhcmM8L3RleHQ+PC9zdmc+', width: 160, height: 90, caption: 'Baroreceptor reflex arc', source: 'Regulation slides, p.12' }],
          lines: [
            '> BP ↑ → wall stretch → carotid sinus ({{CN IX}}) + aortic arch (CN X) → {{NTS}}',
            '> Then: vagus ↑ → HR ↓ · sympathetic ↓ → BP back down',
            '! Carotid sinus = {{baroreceptor}} · carotid body = chemoreceptor',
          ],
        },
        { t: 'q', id: 'R1', src: 'AC77', core: true, q: 'Which nerve carries the carotid sinus afferents?', o: ['Vagus nerve', 'Glossopharyngeal nerve', 'Facial nerve', 'Hypoglossal nerve'], a: 1, ex: 'The carotid sinus nerve is a branch of CN IX.' },
        { t: 'tf', id: 'R2', src: 'Lab quiz', core: false, q: 'The carotid body is a baroreceptor.', a: false, ex: 'It is a chemoreceptor.' },
        { t: 'open', id: 'R3', src: 'AC75', core: true, q: 'Why does standing up not drop blood pressure for long?', ans: 'The baroreceptor reflex raises heart rate and vascular tone within seconds.' },
        // An item with no settled answer, as the deck builder writes it: the marker stands where the answer would be.
        { t: 'open', id: 'R4', src: 'AC75', core: false, q: 'Which drug is first line?', ans: 'Answer uncertain. The recalled papers disagree.' },
      ],
    },
  ],
  thai: {
    sec: { R: { big: 'ความดันขึ้น → baroreceptor ส่งสัญญาณ → ปรับกลับ', traps: ['carotid <b>body</b> ไม่ใช่ baroreceptor'] } },
    concept: { 'R-C1': ['BP ↑ → HR ↓'] },
    question: { R1: ['Carotid sinus nerve มาจาก <b>CN IX</b>'] },
    explain: { 'R-C1': ['<b>Baroreflex</b> BP ↑ → vagus ↑ → HR ↓'] },
  },
  tutor: {
    notes: { 'R-C1': { b: ['เปรียบเหมือน thermostat ของความดัน'], d: 'BP -> sinus -> NTS -> vagus' } },
    plan: [['Video 1', ['R'], 'The baroreceptor reflex.', '10 min']],
    sec: { R: { open: 'Today we follow one reflex.', u: ['Stretch drives the reflex.'], say: { 'R-C1': 'Follow the arrows.', R1: 'Which nerve is it?' } } },
  },
  links: [{ href: 'https://example.github.io/cvs1-deck/', caption: 'Scan to open the interactive deck', label: 'example.github.io/cvs1-deck' }],
  pdfs: { acBased: 'cvs1-regulation-ac-based-learning.pdf', tutor: 'cvs1-regulation-tutor.pdf' },
};

/** FIXTURE republished with one past-paper question added before R2, so the questions after it take the next numbers, as the deck builder numbers them. */
const [CARD, R1, R2, R3, R4] = FIXTURE.sections[0]!.items as [DeckItem, DeckItem, DeckItem, DeckItem, DeckItem];
export const REPUBLISHED_FIXTURE: DeckDoc = {
  ...FIXTURE,
  sections: [
    {
      ...FIXTURE.sections[0]!,
      items: [
        CARD,
        R1,
        { t: 'q', id: 'R2', src: 'AC76', core: true, q: 'Which receptor senses a fall in arterial oxygen?', o: ['Carotid body', 'Carotid sinus', 'Aortic arch', 'Atrial stretch'], a: 0, ex: 'The carotid body is a chemoreceptor.' },
        { ...R2, id: 'R3' },
        { ...R3, id: 'R4' },
        { ...R4, id: 'R5' },
      ],
    },
  ],
};

/** FIXTURE republished with one edit, as a deck's builder makes them: R1's first and last options traded (same stem, same key), the card's first line reworded (same blanks), the card's slide another picture, R3 dropped. */
const edited = (change: (items: DeckItem[]) => DeckItem[]): DeckDoc => ({ ...FIXTURE, sections: [{ ...FIXTURE.sections[0]!, items: change(FIXTURE.sections[0]!.items) }] });
export const OPTIONS_EDITED_FIXTURE = edited(([c, q, ...rest]) => [c!, { ...(q as DeckMcq), o: [(q as DeckMcq).o[3]!, (q as DeckMcq).o[1]!, (q as DeckMcq).o[2]!, (q as DeckMcq).o[0]!] }, ...rest]);
export const CARD_EDITED_FIXTURE = edited(([c, ...rest]) => [{ ...(c as DeckConcept), lines: ['> BP ↑ → wall stretch → carotid sinus ({{CN IX}}) + aortic arch (CN X) → {{NTS}} (reworded)', ...(c as DeckConcept).lines.slice(1)] }, ...rest]);
export const FIGURE_EDITED_FIXTURE = edited(([c, ...rest]) => [{ ...(c as DeckConcept), figures: [{ ...(c as DeckConcept).figures[0]!, src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNjAiIGhlaWdodD0iOTAiLz4=' }] }, ...rest]);
export const DROPPED_FIXTURE = edited((items) => items.filter((it) => it.id !== 'R3'));

/** What a republished deck changes about a question's key: R1's key corrected (stem and options as they were), R2's True or False flipped, and both explanations reworded (key as it was). */
export const KEY_EDITED_FIXTURE = edited(([c, q, ...rest]) => [c!, { ...(q as DeckMcq), a: 2 }, ...rest]);
export const TRUE_FALSE_FLIPPED_FIXTURE = edited(([c, q, tf, ...rest]) => [c!, q!, { ...(tf as DeckTrueFalse), a: true }, ...rest]);
export const EXPLANATION_EDITED_FIXTURE = edited(([c, q, tf, ...rest]) => [c!, { ...(q as DeckMcq), ex: 'It is the nerve of the carotid sinus, a branch of CN IX.' }, { ...(tf as DeckTrueFalse), ex: 'It senses oxygen, so it is a chemoreceptor.' }, ...rest]);

/** R1 and R2 as two questions that differ only in their key, and the same deck with the two of them trading places (each keeps its key and takes the other's id). */
const twin = (id: string, a: number): DeckMcq => ({ t: 'q', id, src: 'AC77', core: true, q: 'Which nerve carries the carotid sinus afferents?', o: ['Vagus nerve', 'Glossopharyngeal nerve', 'Facial nerve', 'Hypoglossal nerve'], a, ex: 'The carotid sinus nerve is a branch of CN IX.' });
const twins = (first: number, second: number) => edited(([c, , , ...rest]) => [c!, twin('R1', first), twin('R2', second), ...rest]);
export const TWINS_FIXTURE = twins(1, 2);
export const TWINS_SWAPPED_FIXTURE = twins(2, 1);

const THAI = 'แรงดันเลือดที่สูงขึ้นกระตุ้น baroreceptor ที่ carotid sinus แล้วส่งสัญญาณผ่าน CN IX ไปยัง NTS ทำให้ vagus ทำงานมากขึ้นและ sympathetic ลดลง';
const SLIDE = FIXTURE.sections[0]!.items[0] as DeckConcept;
const figure = (n: number): DeckFigure => ({ ...SLIDE.figures[0]!, width: 1600, height: 900, caption: `Reflex arc ${n}`, source: `Regulation slides, p.${n}` });
const card = (id: string, lines: string[], figures = [figure(1)]): DeckConcept => ({ t: 'c', id, title: `Card ${id}`, src: 'Regulation slides', figures, lines });
const mcq = (id: string, n: number): DeckItem =>
  n % 5 === 4
    ? { t: 'open', id, src: 'AC75', core: false, q: `Question ${n}: why does standing up not drop blood pressure for long?`, ans: 'The baroreceptor reflex raises heart rate and vascular tone.' }
    : { t: 'q', id, src: 'AC77 · AC78', core: n % 3 === 0, q: `Question ${n}: which nerve carries the afferent signal?`, o: ['Vagus nerve', 'Glossopharyngeal nerve', 'Facial nerve', 'Hypoglossal nerve'], a: n % 4, ex: 'The carotid sinus nerve is a branch of CN IX.' };
const section = (id: string, items: DeckItem[]): DeckSection => ({ id, short: `Section ${id}`, title: `Regulation part ${id}`, kind: id === 'T' ? 'Lab' : 'Lecture', blurb: `The reflex, part ${id}.`, items });
const questions = (prefix: string, count: number) => Array.from({ length: count }, (_, n) => mcq(`${prefix}${n + 1}`, n + 1));
const wide = ['| Receptor | Stimulus | Afferent | Centre | Efferent | Effector | Response | Latency | Adaptation |', ...[1, 2].map((n) => `| Baroreceptor ${n} | Stretch ${n} | Glossopharyngeal | Nucleus tractus solitarius | Vagus | Sinoatrial node | Heart rate falls | Milliseconds | {{Rapid}} |`)];
const spread = Array.from({ length: 16 }, (_, n) => section(`P${n + 1}`, [card(`P${n + 1}-C1`, [`> Step ${n + 1} → {{CN IX}} → {{NTS}}`, '- Carotid sinus = {{baroreceptor}}']), ...questions(`P${n + 1}Q`, 1)]));

/** A long deck for the PDF's pagination: a quiz of 30 questions, a card too tall for one page, a wide table, a card without a quiz, 19 sections and a long Thai part. */
export const LONG_FIXTURE: DeckDoc = {
  ...FIXTURE,
  key: 'cvs1-long',
  title: 'CVS I: Regulation of blood pressure, the long deck',
  sections: [
    section('R', [card('R-C1', ['> BP ↑ → {{CN IX}} → {{NTS}}', '! Carotid sinus = {{baroreceptor}}']), ...questions('R', 30), card('R-C2', ['- {{Vagus}} slows the heart']), ...questions('RB', 2)]),
    section('T', [card('T-C1', wide, [figure(2)]), ...questions('TQ', 6)]),
    section('U', [
      card('U-C1', Array.from({ length: 34 }, (_, n) => `- Step ${n + 1}: {{keyword ${n + 1}}} changes the heart rate through the reflex arc`), [figure(3), figure(4)]),
      ...questions('UQ', 4),
      card('U-C2', ['> No quiz here → {{blank}}']),
    ]),
    ...spread,
  ],
  thai: {
    // Only the Tutor PDF prints a section's big picture and traps, so the AC-based learning PDF's pages stay as they were.
    sec: { U: { big: THAI, traps: Array.from({ length: 12 }, () => THAI) } },
    concept: {},
    question: Object.fromEntries(questions('R', 30).map((q) => [q.id, [THAI, THAI, THAI]])),
    explain: Object.fromEntries(['R-C1', 'R-C2', 'T-C1', 'U-C1', 'U-C2', ...spread.map((s) => s.items[0]!.id)].map((id) => [id, [THAI, THAI, THAI, THAI]])),
  },
  // The tutor layers the AC-based learning PDF never prints: a SAY line on every question of a 30-question quiz, five notes
  // and a diagram on the card that already shrinks, and a section page too long for one page.
  tutor: {
    notes: { 'R-C1': FIXTURE.tutor!.notes!['R-C1']!, 'U-C1': { b: Array.from({ length: 5 }, () => THAI), d: 'A -> B\n  |\n  v\nC' } },
    plan: [['Video 1', ['R', 'T'], 'The reflex and its table.', '20 min'], ['Video 2', ['U', 'P1', 'P2'], 'The rest.', '30 min']],
    sec: {
      R: { part: 'Video 1', time: '20 min', open: 'Today we follow one reflex.', u: ['Stretch drives the reflex.'], say: { 'R-C1': 'Follow the arrows.', ...Object.fromEntries(questions('R', 30).map((q) => [q.id, `Ask ${q.id}.`])) } },
      U: { part: 'Video 2', time: '30 min', open: 'Now the long one.', u: Array.from({ length: 60 }, (_, n) => `Point ${n + 1}: ${THAI}`), say: {} },
    },
  },
};

/** The recording-plan label of LABEL_FIXTURE: 120 characters, which the Tutor PDF must print whole. */
export const LONG_LABEL = 'Video 1: the baroreceptor reflex from the carotid sinus to the vagus nerve, then the lab and a case, recorded in one go.';

/** The fixture deck with a 120-character recording-plan label, on the cover's plan table and on the section's page chip. */
export const LABEL_FIXTURE: DeckDoc = {
  ...FIXTURE,
  tutor: {
    ...FIXTURE.tutor,
    plan: [[LONG_LABEL, ['R'], 'The baroreceptor reflex.', '10 min']],
    sec: { R: { ...FIXTURE.tutor!.sec!.R!, part: LONG_LABEL, time: '10 min' } },
  },
};

/** The fixture deck written with sub-points ('Head:\n- a\n- b'): in a bullet, a trap, a table cell that starts with one, the Thai layers, a tutor note and the 80% list. */
export const SUB_FIXTURE: DeckDoc = {
  ...FIXTURE,
  key: 'cvs1-sub',
  sections: [
    {
      ...FIXTURE.sections[0]!,
      items: [
        {
          ...(FIXTURE.sections[0]!.items[0] as DeckConcept),
          lines: [
            '- Baroreceptors:\n- carotid sinus ({{CN IX}})\n- aortic arch (CN X)',
            '| Site | Senses |',
            '| Carotid sinus | \n- {{stretch}} of the wall\n- signals via CN IX |',
            '! Not the same:\n- carotid sinus = {{baroreceptor}}\n- carotid body = chemoreceptor',
          ],
        },
        ...FIXTURE.sections[0]!.items.slice(1),
      ],
    },
  ],
  thai: {
    sec: { R: { big: FIXTURE.thai!.sec!.R!.big, traps: ['Carotid:\n- sinus = baroreceptor\n- body = chemoreceptor'] } },
    concept: { 'R-C1': ['Baroreceptor สองตำแหน่ง:\n- carotid sinus\n- aortic arch'] },
    question: { R1: ['Carotid sinus nerve:\n- มาจาก <b>CN IX</b>\n- ส่งสัญญาณไป NTS'] },
    explain: { 'R-C1': ['<b>Baroreflex</b>:\n- BP ↑ → vagus ↑\n- HR ↓'] },
  },
  tutor: {
    ...FIXTURE.tutor,
    notes: { 'R-C1': { ...FIXTURE.tutor!.notes!['R-C1']!, b: ['เปรียบเหมือน thermostat ของความดัน:\n- BP ↑ → vagus ↑\n- HR ↓'] } },
    sec: { R: { ...FIXTURE.tutor!.sec!.R!, u: ['Stretch drives the reflex:\n- carotid sinus (CN IX)\n- aortic arch (CN X)'] } },
  },
};

/** A deck with an interactive clinical flowchart on R-C1 for Engine, PDF, and Playwright tests. */
export const FLOW_FIXTURE: DeckDoc = {
  ...FIXTURE,
  key: 'cvs1-flow',
  sections: [
    {
      ...FIXTURE.sections[0]!,
      items: [
        { ...(FIXTURE.sections[0]!.items[0] as DeckConcept), lines: [...(FIXTURE.sections[0]!.items[0] as DeckConcept).lines, '---', '@flow:audiogram'] },
        ...FIXTURE.sections[0]!.items.slice(1),
      ],
    },
  ],
  flows: [
    {
      id: 'audiogram',
      title: 'Reading a pure-tone audiogram',
      cite: 'Sound slides, p.84',
      nodes: [
        { id: 'q1', label: 'Bone conduction normal?', kind: 'start', note: 'BC tests the cochlea and CN VIII.' },
        { id: 'q2', label: 'Air-bone gap present?', kind: 'decision', note: 'Compare AC against BC threshold.' },
        { id: 'norm', label: 'Normal or conductive', kind: 'outcome', note: 'Check AC threshold next.' },
        { id: 'mix', label: 'Mixed hearing loss', kind: 'outcome', note: 'Both outer/middle and inner ear affected.' },
        { id: 'snhl', label: 'Sensorineural hearing loss', kind: 'outcome', note: 'Inner ear or CN VIII affected.' },
      ],
      edges: [
        { from: 'q1', to: 'norm', label: 'yes', cutoff: 'BC ≤ 25 dB HL' },
        { from: 'q1', to: 'q2', label: 'no', cutoff: 'BC > 25 dB HL' },
        { from: 'q2', to: 'mix', label: 'gap', cutoff: 'AC − BC ≥ 10 dB' },
        { from: 'q2', to: 'snhl', label: 'no gap', cutoff: 'AC − BC < 10 dB' },
      ],
      cases: [
        { id: 'case_snhl', label: 'Sensorineural (p.87)', vignette: 'BC average 42 dB HL, AC average 43 dB HL.', path: ['q1', 'q2', 'snhl'], expected: 'snhl', cite: 'Sound slides p.87' },
        { id: 'case_mix', label: 'Mixed (p.89)', vignette: 'BC average 30 dB HL, AC average 58 dB HL.', path: ['q1', 'q2', 'mix'], expected: 'mix', cite: 'Sound slides p.89' },
      ],
    },
  ],
};

const XSS = '<img src=x onerror="window.pwned=1"></script><script>window.pwned=2</script>';

/** Hostile flowchart payloads in every text field to prove zero script execution in live decks and PDFs. */
export const XSS_FLOW_FIXTURE: DeckDoc = {
  ...FLOW_FIXTURE,
  key: 'cvs1-flow-xss',
  flows: [
    {
      id: 'audiogram',
      title: `Title ${XSS}`,
      cite: `Cite ${XSS}`,
      nodes: [
        { id: 'q1', label: `Start ${XSS}`, kind: 'start', note: `Note ${XSS}` },
        { id: 'out', label: `Outcome ${XSS}`, kind: 'outcome', note: `End ${XSS}` },
      ],
      edges: [{ from: 'q1', to: 'out', label: `Edge ${XSS}`, cutoff: `Cut ${XSS}` }],
      cases: [{ id: 'c1', label: `Case ${XSS}`, vignette: `Vignette ${XSS}`, path: ['q1', 'out'], expected: 'out', cite: `CaseCite ${XSS}` }],
    },
  ],
};

/** FLOW_FIXTURE republished with its flowchart edited: the same id, cases and boxes, but the second box now asks another question. */
export const EDITED_FLOW_FIXTURE: DeckDoc = {
  ...FLOW_FIXTURE,
  flows: FLOW_FIXTURE.flows!.map((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'q2' ? { ...n, label: 'Air-bone gap of 10 dB or more?' } : n)) })),
};

/** A 6-branch wide flowchart with a long space-free Thai label to test dynamic viewBox width and grapheme wrapping. */
export const WIDE_FLOW_FIXTURE: DeckDoc = {
  ...FLOW_FIXTURE,
  key: 'cvs1-flow-wide',
  flows: [
    {
      id: 'audiogram',
      title: 'Wide 6-branch clinical classification',
      cite: 'Clinical slides, p.10',
      nodes: [
        { id: 's', label: 'Initial finding?', kind: 'start' },
        { id: 'o1', label: 'ภาวะเลือดเป็นกรดและสูญเสียการได้ยินจากประสาทหูเสื่อม', kind: 'outcome' },
        { id: 'o2', label: 'Outcome two', kind: 'outcome' },
        { id: 'o3', label: 'Outcome three', kind: 'outcome' },
        { id: 'o4', label: 'Outcome four', kind: 'outcome' },
        { id: 'o5', label: 'Outcome five', kind: 'outcome' },
        { id: 'o6', label: 'Outcome six', kind: 'outcome' },
      ],
      edges: ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'].map((to, i) => ({ from: 's', to, label: `b${i + 1}` })),
      cases: [{ id: 'c1', label: 'Case 1', vignette: 'Branch one.', path: ['s', 'o1'], expected: 'o1' }],
    },
  ],
};
