import type { Flag, Review } from '@knowsis/core';
import { describe, expect, it } from 'vitest';
import { HandoutJob, handoutHtml, jobClaims, newHandoutJob } from './job.ts';
import { decideNumbering } from './numbering.ts';
import { checkAcKeys, type TopicPage } from './pages.ts';
import { applyReview, keepTargets, openFlags, rawTextAt, reviewReport } from './review.ts';

const page: TopicPage = {
  sections: [{ heading: 'Porphyrias', bullets: [
    { text: '[[Porphyria cutanea tarda]]: deficiency of [[⟨ALA dehydratase⟩]] → photosensitive blistering.', contrast: null, pages: [3] },
    { text: 'Lead inhibits [[⟨ALA dehydratase⟩]].', contrast: 'whereas iron deficiency does not.', pages: [3] },
  ] }],
  mnemonic: null, lookalike: 'not AIP, which spares the skin.', usmle: null, diagram: null,
  checks: [{ stem: 'Which enzyme is deficient in PCT?', options: null, answer: 'UROD', explanation: 'Slide 3.', pages: [3] }],
  acKey: [],
};
const flags: Flag[] = [
  { id: 'flag-t1.s1.b1', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Slide 3 names UROD.', claimId: 't1.s1.b1', suggestion: 'Porphyria cutanea tarda: deficiency of ⟨uroporphyrinogen decarboxylase⟩ → photosensitive blistering.' },
  { id: 'flag-t1.x', origin: 'verifier', severity: 'medium', kind: 'uncertain', message: 'Hard to check.', claimId: 't1.x' },
  { id: 'flag-rule-build-1', origin: 'rule', severity: 'low', kind: 'layout', message: 'Topic 1 is still too long for one A4 page.' },
];
const job = (): HandoutJob => ({
  ...newHandoutJob('job', { id: 'src', name: 'heme.pdf', pageCount: 4, pages: [1, 2, 3, 4].map((p) => ({ page: p, text: `page ${p}`, landscape: true })) }),
  done: ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck'],
  numbering: decideNumbering(4, new Map([[1, null], [2, '2'], [3, '3'], [4, '4']])),
  plan: { lecture: { title: 'Heme metabolism', course: null, lecturer: null, date: null }, topics: [{ title: 'The porphyrias', from: 2, to: 3 }], skipped: [{ page: 1, reason: 'Title' }, { page: 4, reason: 'References' }] },
  pages: [page],
  flags,
});
const at = '2026-12-05T10:00:00.000Z';
const review = (flagId: string, decision: 'approve' | 'reject'): Review => ({ flagId, decision, reviewer: 'Tutor Ploy', at });

describe('reviews', () => {
  it('keeps tape targets whose words survive the fix', () => {
    expect(keepTargets(page.sections[0]!.bullets[0]!.text, flags[0]!.suggestion!)).toBe(
      '[[Porphyria cutanea tarda]]: deficiency of ⟨uroporphyrinogen decarboxylase⟩ → photosensitive blistering.',
    );
  });

  it('keeps a tape target on the same occurrence of its word when the fix repeats the word', () => {
    expect(keepTargets('[[ALA synthase]] is the rate-limiting enzyme of heme synthesis.', 'ALA synthase is the rate-limiting enzyme; heme represses ALA synthase.')).toBe(
      '[[ALA synthase]] is the rate-limiting enzyme; heme represses ALA synthase.',
    );
    expect(keepTargets('ALA synthase is rate-limiting; heme represses [[ALA synthase]].', 'ALA synthase is the rate-limiting enzyme; heme represses ALA synthase.')).toBe(
      'ALA synthase is the rate-limiting enzyme; heme represses [[ALA synthase]].',
    );
  });

  it('writes an approved fix into the page and re-renders it', () => {
    const next = applyReview(job(), review('flag-t1.s1.b1', 'approve'));
    expect(next.pages[0]!.sections[0]!.bullets[0]!.text).toContain('⟨uroporphyrinogen decarboxylase⟩');
    const html = handoutHtml(next);
    expect(html).toContain('deficiency of ⟨uroporphyrinogen decarboxylase⟩ → photosensitive blistering.');
    expect(html).not.toContain('⟨ALA dehydratase⟩</span> → photosensitive');
  });

  it('writes an edit where the Claim sits, and leaves the page alone on a rejection', () => {
    const edited = applyReview(job(), { flagId: 'flag-t1.x', decision: 'edit', editedText: 'not acute intermittent porphyria, which spares the skin.', reviewer: 'Tutor Ploy', at });
    expect(edited.pages[0]!.lookalike).toBe('not acute intermittent porphyria, which spares the skin.');
    const rejected = applyReview(job(), review('flag-t1.s1.b1', 'reject'));
    expect(rejected.pages).toEqual(job().pages);
    expect(rejected.reviews).toHaveLength(1);
  });

  describe('of an answer', () => {
    const quiz = { stem: 'Which enzyme does lead inhibit?', options: ['ALA synthase', 'ALA dehydratase'], answer: 'A', explanation: 'The first step.', pages: [3] };
    const asked = (): HandoutJob => ({
      ...job(),
      pool: [{ id: 'ac-1', topic: 1, stem: 'Which is deficient in PCT?', options: ['PBGD', 'ALAS', 'UROD'], gloss: null, years: ['AC80'], keyAnswer: null, sources: [{ file: 'a', number: '1' }] }],
      pages: [{ ...page, checks: [], acKey: [{ id: 'ac-1', answer: 'B', explanation: 'ALAS is low.', basis: 'handout', recallNote: 'Recalled as B.' }] }],
      summaries: [{ title: 'Summary', sections: page.sections, quiz: [quiz, { ...quiz, options: null, answer: 'ALA synthase' }] }],
    });
    const fixed = (claimId: string, suggestion: string, base = asked()) =>
      applyReview({ ...base, flags: [{ id: 'f', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Wrong.', claimId, suggestion }] }, review('f', 'approve'));
    /** The AC item as an open question, its options lost, with `answer` on the page and `keyAnswer` as the official key. */
    const open = (answer: string, keyAnswer: string | null = null): HandoutJob => {
      const base = asked();
      return { ...base, pool: [{ ...base.pool[0]!, options: null, keyAnswer }], pages: [{ ...base.pages[0]!, acKey: [{ id: 'ac-1', answer, explanation: 'Old reason.', basis: keyAnswer ? 'key' : 'handout', recallNote: null }] }] };
    };
    const key = (job: HandoutJob) => job.pages[0]!.acKey[0];

    it('moves the printed letter and its reason together, and drops the note about the old one', () => {
      const next = fixed('t1.ac.ac-1', 'Answer: C. UROD is deficient; give .5 of the dose.');
      expect(next.pages[0]!.acKey[0]).toEqual({ id: 'ac-1', answer: 'C', explanation: 'UROD is deficient; give .5 of the dose.', basis: 'handout', recallNote: null });
      expect(handoutHtml(next)).toContain('<b>1. C</b> UROD is deficient');
      expect(fixed('t1.ac.ac-1', 'Answer: B. .5 of ALAS is left.').pages[0]!.acKey[0]).toMatchObject({ answer: 'B', explanation: '.5 of ALAS is left.', recallNote: 'Recalled as B.' });
    });

    it('tells the reviewer an answer follows the official key, and a page moved off it says what the key says', () => {
      const base = asked();
      const keyed: HandoutJob = {
        ...base,
        pool: [{ ...base.pool[0]!, keyAnswer: 'B' }],
        pages: [{ ...base.pages[0]!, acKey: [{ id: 'ac-1', answer: 'B', explanation: 'ALAS is low.', basis: 'key', recallNote: 'Lecture slide 3 suggests C.' }] }],
      };
      const note = (job: HandoutJob) => jobClaims(job).find((c) => c.claim.id === 't1.ac.ac-1')?.note;
      expect(note(keyed)).toContain('official key');
      const moved = fixed('t1.ac.ac-1', 'Answer: C. Slide 3 names UROD.', keyed);
      expect(moved.pages[0]!.acKey[0]).toEqual({ id: 'ac-1', answer: 'C', explanation: 'Slide 3 names UROD.', basis: 'handout', recallNote: 'The official key says B.' });
      expect(handoutHtml(moved)).toContain('<b>1. C</b> Slide 3 names UROD. Recall note: The official key says B.');
      expect(note(moved)).toBeUndefined();
      expect(fixed('t1.ac.ac-1', 'Answer: B. ALAS is named on slide 3.', moved).pages[0]!.acKey[0]).toMatchObject({ answer: 'B', basis: 'key', recallNote: null });
      expect(fixed('t1.ac.ac-1', 'Answer: B. ALAS is named on slide 3.', keyed).pages[0]!.acKey[0]).toMatchObject({ basis: 'key', recallNote: 'Lecture slide 3 suggests C.' });
    });

    it('keeps a key of several marked letters when the fix repeats it whole', () => {
      const base = asked();
      const both: HandoutJob = {
        ...base,
        pool: [{ ...base.pool[0]!, keyAnswer: 'AC' }],
        pages: [{ ...base.pages[0]!, acKey: [{ id: 'ac-1', answer: 'AC', explanation: 'Both are marked on the key.', basis: 'key', recallNote: null }] }],
        flags: [{ id: 'f', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Wrong reason.', claimId: 't1.ac.ac-1' }],
      };
      expect(rawTextAt(both, 't1.ac.ac-1')).toBe('Answer: AC. Both are marked on the key.');
      const edit = (editedText: string) => applyReview(both, { flagId: 'f', decision: 'edit', editedText, reviewer: 'Tutor Ploy', at });
      expect(edit('Answer: AC. ALAS and UROD are both marked.').pages[0]!.acKey[0]).toEqual({ id: 'ac-1', answer: 'AC', explanation: 'ALAS and UROD are both marked.', basis: 'key', recallNote: null });
      expect(() => edit('Answer: BC. PBGD and UROD.')).toThrow('write the fix as "Answer: <letter A to C or AC>. <why>"');
    });

    it('moves a key of several letters to one and back, and the report shows what the key says', () => {
      const base = asked();
      const both: HandoutJob = {
        ...base,
        pool: [{ ...base.pool[0]!, keyAnswer: 'AC' }],
        pages: [{ ...base.pages[0]!, acKey: [{ id: 'ac-1', answer: 'AC', explanation: 'Both are marked on the key.', basis: 'key', recallNote: null }] }],
      };
      const moved = fixed('t1.ac.ac-1', 'Answer: C. Only UROD is deficient in PCT.', both);
      expect(moved.pages[0]!.acKey[0]).toMatchObject({ answer: 'C', basis: 'handout', recallNote: 'The official key says AC.' });
      expect(reviewReport(moved, { writer: 'w', label: (model) => model })).toContain('Answer: C. Only UROD is deficient in PCT. Recall note: The official key says AC. |');
      expect(fixed('t1.ac.ac-1', 'Answer: AC. Both are marked on the key.', moved).pages[0]!.acKey[0]).toMatchObject({ answer: 'AC', basis: 'key', recallNote: null });
    });

    it('reads an open answer to the full stop that ends it, past titles such as St. and Dr.', () => {
      expect(key(fixed('t1.ac.ac-1', 'Answer: St. Louis encephalitis. A mosquito spreads it.', open('West Nile virus')))).toMatchObject({ answer: 'St. Louis encephalitis', explanation: 'A mosquito spreads it.' });
      expect(key(fixed('t1.ac.ac-1', 'Answer: Dr. Snow. He mapped the pump.', open('Koch')))).toMatchObject({ answer: 'Dr. Snow', explanation: 'He mapped the pump.' });
      expect(key(fixed('t1.ac.ac-1', 'Answer: C. difficile toxin. It causes colitis.', open('Koch')))).toMatchObject({ answer: 'C. difficile toxin', explanation: 'It causes colitis.' });
      // An open item keyed by a letter, whose options the paper lost: "C. because …" could be C or an initial, so it is refused.
      expect(() => fixed('t1.ac.ac-1', 'Answer: C. because the slide says so.', open('B'))).toThrow('"C." may be the letter C or an initial');
      expect(() => fixed('t1.ac.ac-1', 'Answer: S. aureus.', open('B'))).toThrow('"S." may be the letter S or an initial');
      expect(key(fixed('t1.ac.ac-1', 'Answer: C. Because the slide says so. See slide 3.', open('B', 'B')))).toMatchObject({ answer: 'C', basis: 'handout', recallNote: 'The official key says B.' });
      // So is one with a second sentence, which would otherwise store "C. because the slide says so" off the key C, and an initial
      // on such an item: "E. coli" and "C. difficile toxin" read the same way as "C. because".
      expect(() => fixed('t1.ac.ac-1', 'Answer: C. because the slide says so. See slide 3.', open('C', 'C'))).toThrow('"C." may be the letter C or an initial');
      expect(() => fixed('t1.ac.ac-1', 'Answer: E. coli. Gram negative rod.', open('B', 'E'))).toThrow(
        'This question: "E." may be the letter E or an initial, as in "E. coli". For the letter, put it on a line of its own under "Answer:", with no full stop after it, and the reason on the next line; write a name in full, or with no space after the initial ("E.coli").',
      );
      // No name goes on from an initial with a number, so before one the letter is read; before "I.V." it may be an initial.
      expect(key(fixed('t1.ac.ac-1', 'Answer: B. 2 doses are given.', open('B', 'B')))).toMatchObject({ answer: 'B', explanation: '2 doses are given.', basis: 'key' });
      expect(() => fixed('t1.ac.ac-1', 'Answer: B. I.V. is faster.', open('B', 'B'))).toThrow('"B." may be the letter B or an initial');
      expect(key(fixed('t1.ac.ac-1', 'Answer:\nB\nI.V. is faster.', open('B', 'B')))).toMatchObject({ answer: 'B', explanation: 'I.V. is faster.', basis: 'key' });
      expect(key(fixed('t1.ac.ac-1', 'Answer: E.coli. Gram negative rod.', open('B', 'E')))).toMatchObject({ answer: 'E.coli', explanation: 'Gram negative rod.', recallNote: 'The official key says E.' });
      expect(() => fixed('t1.ac.ac-1', 'Answer: C. difficile toxin. It causes colitis.', open('C'))).toThrow('"C." may be the letter C or an initial');
      expect(() => fixed('t1.ac.ac-1', 'Answer: E. coli.', open('B', 'E'))).toThrow('"E." may be the letter E or an initial');
      expect(() => fixed('t1.ac.ac-1', 'Answer: C. because the slide says so.', open('C', 'C'))).toThrow('"C." may be the letter C or an initial');
      // An open official key moved off and back is the key again, whole; so is one stored cut short before this fix.
      const keyed = open('St. Louis encephalitis', 'St. Louis encephalitis');
      const off = fixed('t1.ac.ac-1', 'Answer: West Nile virus. The slide says so.', keyed);
      expect(key(fixed('t1.ac.ac-1', 'Answer: St. Louis encephalitis. A mosquito spreads it.', off))).toMatchObject({ answer: 'St. Louis encephalitis', basis: 'key', recallNote: null });
      const cut: HandoutJob = { ...keyed, pages: [{ ...keyed.pages[0]!, acKey: [{ id: 'ac-1', answer: 'St', explanation: 'Louis encephalitis. Old reason.', basis: 'handout', recallNote: 'The official key says St. Louis encephalitis.' }] }] };
      expect(key(fixed('t1.ac.ac-1', 'Answer: St. Louis encephalitis. A mosquito spreads it.', cut))).toMatchObject({ answer: 'St. Louis encephalitis', basis: 'key', recallNote: null });
    });

    // Shape probes: the full stop of a dotted abbreviation before a capital may end the answer ("Amoxicillin p.o. See slide
    // 3. It is on the list.") or be part of it ("U.S. Food and Drug Administration. See slide 3."); no rule tells them apart.
    it.each(['Amoxicillin p.o. See slide 3. It is on the list.', 'U.S. Food and Drug Administration. See slide 3.'])('refuses "Answer: %s" (shape probe)', (fix) => {
      expect(() => fixed('t1.ac.ac-1', `Answer: ${fix}`, open('West Nile virus'))).toThrow(/Answer:/);
      expect(() => fixed('t1.check.1', `Answer: ${fix}`, job())).toThrow(/Answer:/);
      expect(() => fixed('sum1.quiz2', `Answer: ${fix}`)).toThrow(/Answer:/);
    });

    it('reads an answer with a dotted abbreviation that the key repeats whole, and refuses one stored cut short at it', () => {
      const fda = 'U.S. Food and Drug Administration';
      expect(key(fixed('t1.ac.ac-1', `Answer: ${fda}. See slide 3.`, open(fda, fda)))).toMatchObject({ answer: fda, basis: 'key' });
      const base = open('West Nile virus');
      const cut: HandoutJob = { ...base, pages: [{ ...base.pages[0]!, acKey: [{ ...key(base)!, answer: 'U.S', explanation: 'Food and Drug Administration. See slide 3.' }] }] };
      expect(() => fixed('t1.ac.ac-1', `Answer: ${fda}. See slide 3.`, cut)).toThrow(/Answer:/);
    });

    // Shape probes: a lone capital letter that ends a sentence after a full stop. The answer may end in it ("Hep. B. See
    // slide 3.") or the reason may start with it ("Vagus nerve. X. See slide 3."); one shape, so both are refused. The answer
    // typed on a line of its own, or the key repeated whole, is saved.
    it.each(['Hep. B. See slide 3.', 'Vagus nerve. X. See slide 3.'])('refuses "Answer: %s" (shape probe)', (fix) => {
      expect(() => fixed('t1.ac.ac-1', `Answer: ${fix}`, open('West Nile virus'))).toThrow(/Answer:/);
      expect(() => fixed('t1.check.1', `Answer: ${fix}`, job())).toThrow(/Answer:/);
      expect(() => fixed('sum1.quiz2', `Answer: ${fix}`)).toThrow(/Answer:/);
    });

    it('saves "Hep. B" typed on a line of its own, or repeated whole as the key', () => {
      expect(key(fixed('t1.ac.ac-1', 'Answer:\nHep. B\nSee slide 3.', open('West Nile virus')))).toMatchObject({ answer: 'Hep. B', explanation: 'See slide 3.' });
      expect(fixed('t1.check.1', 'Answer:\nHep. B\nSee slide 3.', job()).pages[0]!.checks[0]).toMatchObject({ answer: 'Hep. B', explanation: 'See slide 3.' });
      expect(key(fixed('t1.ac.ac-1', 'Answer: Hep. B. See slide 3.', open('Hep. B', 'Hep. B')))).toMatchObject({ answer: 'Hep. B', basis: 'key' });
    });

    it.each(['approx. 5 mg', 'e.g. aspirin'])('reads the open answer "%s" whole, past the full stop of its abbreviation', (answer) => {
      expect(key(fixed('t1.ac.ac-1', `Answer: ${answer}. See slide 3.`, open('West Nile virus')))).toMatchObject({ answer, explanation: 'See slide 3.' });
      expect(fixed('t1.check.1', `Answer: ${answer}. See slide 3.`, job()).pages[0]!.checks[0]).toMatchObject({ answer, explanation: 'See slide 3.' });
      // With no reason after it, the abbreviation's full stop is not where the answer ends.
      expect(() => fixed('t1.ac.ac-1', `Answer: ${answer}.`, open('West Nile virus'))).toThrow('starting with a capital letter');
    });

    // Shape probes with the repo's answer and Thai bullet: a reason of two sentences, the first starting with a lower-case
    // word or a number. Its first full stop may end the answer or belong to it, as in "approx. 5 mg".
    it.each(['carotid sinus nerve มาจาก CN IX. See slide 2.', 'because slide 2 says so. See slide 2.', '2 slides say so. See slide 2.'])(
      'refuses "Answer: <answer>. %s" (shape probe) rather than store the answer glued to its reason',
      (reason) => {
        expect(() => fixed('t1.ac.ac-1', `Answer: Glossopharyngeal nerve. ${reason}`, open('Glossopharyngeal nerve', 'Glossopharyngeal nerve'))).toThrow(/Answer:/);
        expect(() => fixed('t1.check.1', `Answer: UROD. ${reason}`, job())).toThrow(/Answer:/);
        expect(() => fixed('sum1.quiz2', `Answer: ALA synthase. ${reason}`)).toThrow(/Answer:/);
      },
    );

    // The way out of such a refusal, typed in the Edit box: the answer on a line of its own under "Answer:", with no full stop
    // after it, and the reason on the next line. Every full stop in that line is the answer's.
    it.each([
      ['U.S. Food and Drug Administration', 'See slide 3.'],
      ['Glossopharyngeal nerve', 'carotid sinus nerve มาจาก CN IX. See slide 2.'],
      ['Glossopharyngeal nerve', '2 slides say so. See slide 2.'],
    ])('saves "%s" typed on a line of its own under "Answer:", with "%s" on the next line', (answer, reason) => {
      const typed = (base: HandoutJob, claimId: string) =>
        applyReview({ ...base, flags: [{ id: 'f', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Wrong.', claimId }] }, { flagId: 'f', decision: 'edit', editedText: `Answer:\n${answer}\n${reason}`, reviewer: 'Tutor Ploy', at });
      expect(key(typed(open('Glossopharyngeal nerve', 'Glossopharyngeal nerve'), 't1.ac.ac-1'))).toMatchObject({ answer, explanation: reason });
      expect(typed(job(), 't1.check.1').pages[0]!.checks[0]).toMatchObject({ answer, explanation: reason });
      expect(typed(asked(), 'sum1.quiz2').summaries[0]!.quiz[1]).toMatchObject({ answer, explanation: reason });
    });

    // Each class of fix the reader refuses where it once guessed (shape probes): the message names the full stop it cannot
    // place and says what to type, and the answer typed so is saved.
    it.each([
      ['a reason that opens with a number', 'Vagus nerve', '2 slides say so.'],
      ['a reason that opens lower-case', 'Vagus nerve', 'because the slide says so.'],
      ['an answer that ends in a dotted abbreviation', 'Amoxicillin p.o', 'See slide 3.'],
      ['a reason that opens with a lone letter', 'Vagus nerve', 'X. See slide 3.'],
    ])('refuses %s (shape probe), names its full stop, and saves the answer typed on a line of its own', (_, answer, reason) => {
      expect(() => fixed('t1.ac.ac-1', `Answer: ${answer}. ${reason}`, open('West Nile virus'))).toThrow(
        `This question: the full stop after "${answer}" may end the answer or be part of it. Put the answer on a line of its own under "Answer:", with no full stop after it, and the reason on the next line.`,
      );
      expect(() => fixed('t1.check.1', `Answer: ${answer}. ${reason}`, job())).toThrow(`the full stop after "${answer}"`);
      expect(key(fixed('t1.ac.ac-1', `Answer:\n${answer}\n${reason}`, open('West Nile virus')))).toMatchObject({ answer, explanation: reason });
      expect(fixed('t1.check.1', `Answer:\n${answer}\n${reason}`, job()).pages[0]!.checks[0]).toMatchObject({ answer, explanation: reason });
    });

    it('reads a line that holds a full stop ending the answer as before, and refuses one that ends in a full stop', () => {
      const text = 'Answer:\nGlossopharyngeal nerve. It carries the carotid sinus afferents\nSee slide 2.';
      expect(key(fixed('t1.ac.ac-1', text, open('West Nile virus')))).toMatchObject({ answer: 'Glossopharyngeal nerve', explanation: 'It carries the carotid sinus afferents\nSee slide 2.' });
      expect(() => fixed('t1.ac.ac-1', 'Answer:\nGlossopharyngeal nerve. because slide 2 says so.\nSee slide 2.', open('West Nile virus'))).toThrow(/Answer:/);
    });

    // Shape probes: the answer and a reason on the line of "Answer:", then a line break, as a reason of several lines may be
    // written. Only a line break right after "Answer:" sets the answer apart.
    it.each(['carotid sinus nerve มาจาก CN IX', '2 slides say so'])(
      'refuses "Answer: Glossopharyngeal nerve. %s", a line break and "See slide 2." (shape probe), rather than store its first line as the answer',
      (reason) => {
        const fix = `Answer: Glossopharyngeal nerve. ${reason}\nSee slide 2.`;
        expect(() => fixed('t1.ac.ac-1', fix, open('Glossopharyngeal nerve', 'Glossopharyngeal nerve'))).toThrow(/Answer:/);
        expect(() => fixed('t1.check.1', fix, job())).toThrow(/Answer:/);
        expect(() => fixed('sum1.quiz2', fix)).toThrow(/Answer:/);
      },
    );

    // Shape probes: the answer on the line of "Answer:" and the reason on the next. The line break may end the answer, so
    // the answer is not read past it, nor cut at a full stop before a lone letter that ends the line ("Hep. B").
    it.each([
      ['Glossopharyngeal nerve', 'carotid sinus nerve มาจาก CN IX. See slide 2.', 'line break'],
      ['Hep. B', 'See slide 3.', 'full stop'],
    ])('refuses "Answer: %s", a line break and "%s" (shape probe), and names the %s that may end the answer', (answer, reason, mark) => {
      const fix = `Answer: ${answer}\n${reason}`;
      expect(() => fixed('t1.ac.ac-1', fix, open('West Nile virus'))).toThrow(`This question: the ${mark} after "${answer.split('.')[0]}" may end the answer`);
      expect(() => fixed('t1.check.1', fix, job())).toThrow(`the ${mark} after`);
      expect(() => fixed('sum1.quiz2', fix)).toThrow(`the ${mark} after`);
    });

    it('reads an open official key written with a full stop, "C.", as the key C', () => {
      const base = open('C.', 'C.');
      const stop: HandoutJob = { ...base, pages: [{ ...base.pages[0]!, acKey: [{ ...key(base)!, recallNote: 'Recalled as B.' }] }] };
      const kept = fixed('t1.ac.ac-1', 'Answer: C. Because the slide says so. See slide 3.', stop);
      expect(key(kept)).toMatchObject({ answer: 'C', basis: 'key', recallNote: 'Recalled as B.' });
      expect(jobClaims(kept).find((c) => c.claim.id === 't1.ac.ac-1')?.note).toContain('official key');
      expect(checkAcKeys(kept.pages[0]!.acKey, kept.pool)).toEqual([]);
      const off = fixed('t1.ac.ac-1', 'Answer: B. Because the slide says so.', stop);
      expect(key(off)).toMatchObject({ answer: 'B', basis: 'handout', recallNote: 'The official key says C.' });
      expect(key(fixed('t1.ac.ac-1', 'Answer: C. Because the slide says so.', off))).toMatchObject({ answer: 'C', basis: 'key', recallNote: null });
    });

    it('saves the Edit box of a key stored as "C." unchanged as the key C, without its full stop, and keeps its recall note', () => {
      const base = open('C.', 'C.');
      const stop: HandoutJob = { ...base, pages: [{ ...base.pages[0]!, acKey: [{ ...key(base)!, recallNote: 'Recalled as B.' }] }] };
      const box = rawTextAt(stop, 't1.ac.ac-1')!;
      expect(box).toBe('Answer: C.. Old reason.');
      const flagged: HandoutJob = { ...stop, flags: [{ id: 'f', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Wrong.', claimId: 't1.ac.ac-1' }] };
      expect(key(applyReview(flagged, { flagId: 'f', decision: 'edit', editedText: box, reviewer: 'Tutor Ploy', at }))).toMatchObject({ answer: 'C', explanation: 'Old reason.', basis: 'key', recallNote: 'Recalled as B.' });
    });

    it('sends back the writer’s line "C." on a multiple-choice item keyed C, as a letter with a full stop is no letter', () => {
      const base = asked();
      expect(checkAcKeys([{ id: 'ac-1', answer: 'C.', explanation: 'Slide 3 names UROD.', basis: 'key', recallNote: null }], [{ ...base.pool[0]!, keyAnswer: 'C' }])).toEqual([
        'AC item ac-1 has an official key (C); keep that answer with basis "key", and add a recall note if the lecture disagrees.',
        'AC item ac-1 has 3 options, so its answer must be one letter from A to C.',
      ]);
    });

    it('keeps a short answer whole when it starts with an initial, as in S. aureus', () => {
      expect(fixed('t1.check.1', 'Answer: S. aureus. It is the commonest cause.', job()).pages[0]!.checks[0]).toMatchObject({ answer: 'S. aureus', explanation: 'It is the commonest cause.' });
      expect(fixed('sum1.quiz2', 'Answer: E. coli. Gram negative rod.').summaries[0]!.quiz[1]).toMatchObject({ answer: 'E. coli', explanation: 'Gram negative rod.' });
      expect(fixed('sum1.quiz2', 'Answer: B. It is the DNA virus.').summaries[0]!.quiz[1]).toMatchObject({ answer: 'B', explanation: 'It is the DNA virus.' });
    });

    it('is refused when the fix names no option, so the old letter never sits beside a new reason', () => {
      for (const prose of ['UROD is deficient.', 'Answer: UROD. It is deficient.', 'Answer: D. No such option.', 'Answer: C. Not answer: B.'])
        expect(() => fixed('t1.ac.ac-1', prose)).toThrow('write the fix as "Answer: <letter A to C>. <why>"');
    });

    it('covers the Check items and the Summary quiz, whose answers are Claims too', () => {
      expect(fixed('t1.check.1', 'Answer: URO-decarboxylase. Slide 3 says so.', job()).pages[0]!.checks[0]).toMatchObject({ answer: 'URO-decarboxylase', explanation: 'Slide 3 says so.' });
      expect(jobClaims(asked()).filter((c) => c.claim.id.startsWith('sum1.quiz')).map((c) => [c.claim.id, c.claim.text])).toEqual([
        ['sum1.quiz1', 'Question: Which enzyme does lead inhibit? Options: A. ALA synthase; B. ALA dehydratase. Answer: A. The first step.'],
        ['sum1.quiz2', 'Question: Which enzyme does lead inhibit? Answer: ALA synthase. The first step.'],
      ]);
      const next = fixed('sum1.quiz1', 'Answer: B. Lead inhibits ALA dehydratase.');
      expect(next.summaries[0]!.quiz[0]).toMatchObject({ answer: 'B', explanation: 'Lead inhibits ALA dehydratase.' });
      expect(next.summaries[0]!.quiz[1]).toEqual(asked().summaries[0]!.quiz[1]);
      for (const id of ['t1.ac.ac-1', 'sum1.quiz1', 'sum1.quiz2']) expect(fixed(id, rawTextAt(asked(), id)!).pages[0]!.acKey[0]!.answer).toBe('B');
    });

    it('settles one the writer left uncertain', () => {
      const base = asked();
      const unsure = { ...base, pages: [{ ...base.pages[0]!, acKey: [{ id: 'ac-1', answer: 'answer uncertain', explanation: 'Not in the lecture.', basis: 'uncertain' as const, recallNote: null }] }] };
      expect(jobClaims(unsure).some((c) => c.claim.id === 't1.ac.ac-1')).toBe(false);
      expect(fixed('t1.ac.ac-1', 'Answer: C. UROD.', unsure).pages[0]!.acKey[0]).toMatchObject({ answer: 'C', basis: 'handout' });
    });
  });

  it('opens the publish gate once every high Flag has a Review, and keeps the latest decision', () => {
    let next = applyReview(job(), review('flag-t1.x', 'approve'));
    expect(next.done).not.toContain('review');
    next = applyReview(next, review('flag-t1.s1.b1', 'reject'));
    expect(next.done).toContain('review');
    next = applyReview(next, review('flag-t1.s1.b1', 'approve'));
    expect(next.reviews.filter((r) => r.flagId === 'flag-t1.s1.b1').map((r) => r.decision)).toEqual(['approve']);
  });

  it('lists open Flags high first', () => {
    const next = applyReview(job(), review('flag-t1.x', 'approve'));
    expect(openFlags(next).map((f) => f.id)).toEqual(['flag-t1.s1.b1', 'flag-rule-build-1']);
  });

  it('reports every Flag with its decision, reviewer and the text on the page now', () => {
    const next = applyReview(applyReview(job(), review('flag-t1.s1.b1', 'approve')), review('flag-rule-build-1', 'reject'));
    const md = reviewReport(next, { writer: 'Claude Opus 5.5', label: (model) => model });
    expect(md).toContain('# Fact-check report: Heme metabolism');
    expect(md).toContain('Publish gate: open.');
    expect(md).toMatch(/\| 1 \| high \| contradicted \| Topic 1, “Porphyrias” \| Slide 3 names UROD\. \| Approved the fix \| Tutor Ploy \| 2026-12-05 10:00 \| Porphyria cutanea tarda: deficiency of ⟨uroporphyrinogen decarboxylase⟩/);
    expect(md).toContain('| 2 | medium | uncertain | Topic 1, lookalike | Hard to check. | Not reviewed |');
    expect(md).toContain('| 3 | low | layout | rule | Topic 1 is still too long for one A4 page. | Rejected the flag | Tutor Ploy |');
  });

  it('names every model that checked a Claim, and counts a Claim no model could check apart from those checked (#181)', () => {
    const LABELS: Record<string, string> = { 'anthropic:claude-opus-5-5': 'Claude Opus 5.5', 'google:gemini-4-carbon': 'Gemini 4 Carbon' };
    // Claude checked the line a fallback wrote; no model could check the lookalike.
    const verdicts: HandoutJob['verdicts'] = [
      { claimId: 't1.s1.b1', verdict: 'contradicted', model: 'anthropic:claude-opus-5-5', rationale: 'Slide 3 names UROD.', quote: null, fix: null },
      { claimId: 't1.s1.b2', verdict: 'supported', model: 'google:gemini-4-carbon', rationale: 'The page states it.', quote: null, fix: null },
      { claimId: 't1.x', verdict: 'uncertain', model: 'none', rationale: 'No model from another family could check this; a person must.', quote: null, fix: null },
    ];
    const md = reviewReport({ ...job(), verdicts }, { writer: 'Claude Opus 5.5', label: (model) => LABELS[model] ?? model });
    expect(md).toContain('Writer: Claude Opus 5.5. Verifier: Claude Opus 5.5, Gemini 4 Carbon.');
    expect(md).toContain('Claims checked: 2. Supported 1, contradicted 1, unsupported 0, uncertain 0.');
    expect(md).toContain('Not checked by any model: 1. A person must review its Flag.');
    expect(reviewReport(job(), { writer: 'Claude Opus 5.5', label: (model) => model })).not.toContain('Not checked by any model');
  });

  it('names as the writer the models that answered for the writer, as the Job’s log has them, and the Role’s model only for a Job whose log names none', () => {
    const at = '2026-12-15T00:00:00.000Z';
    const LABELS: Record<string, string> = { 'chatgpt:gpt-6.2-sol': 'GPT-6.2 Sol', 'chatgpt:gpt-6-luna': 'GPT-6 Luna' };
    const log: HandoutJob['log'] = [
      { at, stage: 'plan', kind: 'call', message: 'GPT-6.2 Astra answered', model: 'chatgpt:gpt-6.2-astra', unit: 'plan' },
      { at, stage: 'pages', kind: 'call', message: 'GPT-6.2 Sol answered', model: 'chatgpt:gpt-6.2-sol', unit: 't1' },
      { at, stage: 'pages', kind: 'fallback', message: 'GPT-6.2 Sol · high effort did not give a usable answer, so Knowsis asked GPT-6 Luna.', model: 'chatgpt:gpt-6-luna', from: 'chatgpt:gpt-6.2-sol', unit: 't2' },
      { at, stage: 'pages', kind: 'call', message: 'GPT-6 Luna answered', model: 'chatgpt:gpt-6-luna', unit: 't2' },
      { at, stage: 'build', kind: 'call', message: 'GPT-6.2 Sol answered', model: 'chatgpt:gpt-6.2-sol', unit: 't1' },
    ];
    const models = { writer: 'GPT-6.2 Sol · high effort', label: (model: string) => LABELS[model] ?? model };
    expect(reviewReport({ ...job(), log }, models)).toContain('Writer: GPT-6.2 Sol, GPT-6 Luna.');
    expect(reviewReport({ ...job(), log: [] }, models)).toContain('Writer: GPT-6.2 Sol · high effort.');
  });

  it('counts the Claims the verifier returned no Verdict for apart from those checked, and gives no other reason for them (#245)', () => {
    const skipped = (claimId: string): HandoutJob['verdicts'][number] => ({ claimId, verdict: 'uncertain', model: 'google:gemini-4-carbon', rationale: 'The verifier returned no verdict for this claim.', quote: null, fix: null });
    const verdicts: HandoutJob['verdicts'] = [
      { claimId: 't1.s1.b2', verdict: 'supported', model: 'google:gemini-4-carbon', rationale: 'The page states it.', quote: null, fix: null },
      skipped('t1.s1.b1'),
      skipped('t1.x'),
    ];
    const md = reviewReport({ ...job(), verdicts }, { writer: 'Claude Opus 5.5', label: (model) => model });
    expect(md).toContain('Claims checked: 1. Supported 1, contradicted 0, unsupported 0, uncertain 0.');
    expect(md).toContain('Not checked by any model: 2. A person must review each one’s Flag.');
    expect(md).not.toContain('family');
  });

  it('reads the medium Flag that code before #245 saved for a Claim the verifier left out as high, so publishing waits for its Review', () => {
    // As code before #245 saved it, and as this browser loads it: the stand-in Verdict, its Flag medium.
    const standIn = { claimId: 't1.x', verdict: 'uncertain', model: 'google:gemini-4-carbon', rationale: 'The verifier returned no verdict for this claim.', quote: null, fix: null };
    const old = flags.map((f) => (f.id === 'flag-t1.x' ? { ...f, message: `Topic 1, lookalike: ${standIn.rationale}` } : f));
    const saved = HandoutJob.parse(JSON.parse(JSON.stringify({ ...job(), verdicts: [standIn], flags: old })));
    const label = { writer: 'Claude Opus 5.5', label: (model: string) => model };
    // A person reviews the one Flag saved high.
    let next = applyReview(saved, review('flag-t1.s1.b1', 'reject'));
    expect(reviewReport(next, label)).toContain('| 2 | high | uncertain | Topic 1, lookalike |');
    expect(reviewReport(next, label)).toContain('Publish gate: closed (1 high-severity Flag without a Review).');
    expect(next.done).not.toContain('review');
    next = applyReview(next, review('flag-t1.x', 'approve'));
    expect(reviewReport(next, label)).toContain('Publish gate: open.');
    expect(next.done).toContain('review');
  });
});
