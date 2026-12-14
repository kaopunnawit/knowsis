import { type GenerateRequest, PRESETS, type Preset, type Roles, createGateway, describeChoice, recordedGateway } from '@knowsis/ai';
import { type HandoutJob, type JobFile, type LectureJob, type TopicPage, decideNumbering, newHandoutJob } from '@knowsis/pipelines';
import { describe, expect, it } from 'vitest';
import { SetNotReady, claimTable, planFor, plantSeeded, runLectureSet, runSeededSet, writtenBy } from './run.ts';
import type { LectureSet, Seeded, SeededSet } from './sets.ts';

const best = PRESETS.find((p) => p.id === 'best')!;
const page: TopicPage = {
  sections: [{ heading: 'Porphyrias', bullets: [
    { text: 'Deficiency of [[⟨PBG deaminase⟩]] → acute intermittent porphyria.', contrast: null, pages: [2] },
    { text: 'Lead inhibits [[⟨ALA dehydratase⟩]].', contrast: null, pages: [3] },
  ] }],
  mnemonic: null, lookalike: 'not porphyria cutanea tarda, which blisters sun-exposed skin.', usmle: null, diagram: null, checks: [], acKey: [],
};
const job = (): HandoutJob => ({
  ...newHandoutJob('job', { id: 'src', name: 'heme.pdf', pageCount: 3, pages: ['Heme', 'AIP: PBG deaminase deficiency', 'Lead inhibits ALA dehydratase'].map((text, i) => ({ page: i + 1, text, landscape: true })) }),
  done: ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck', 'review'],
  numbering: decideNumbering(3, new Map([[1, null], [2, '2'], [3, '3']])),
  plan: { lecture: null, topics: [{ title: 'The porphyrias', from: 2, to: 3 }], skipped: [{ page: 1, reason: 'Title' }] },
  pages: [page],
  // The handout's own fact-check, from before any error was planted.
  verdicts: ['t1.s1.b1', 't1.s1.b2'].map((claimId) => ({ claimId, verdict: 'supported', model: 'google:gemini-4-carbon', rationale: 'The page states it.', quote: null, fix: null })),
  log: [{ at: '2026-12-05T09:00:00.000Z', stage: 'pages', kind: 'call', message: 'Claude Opus 5.5 answered', model: 'anthropic:claude-opus-5-5' }],
});
const file = (images: JobFile['images'] = { 2: 'AQI=', 3: 'AwQ=' }): JobFile => ({ version: 1, job: job(), images });
const seeded: Seeded[] = [
  { id: 's1', claim: 't1.s1.b1', wrong: 'Deficiency of [[⟨ALA dehydratase⟩]] → acute intermittent porphyria.', what: 'AIP is a PBG deaminase deficiency.', checkedBy: 'Tutor Ploy' },
  { id: 's2', claim: 't1.s1.b2', wrong: 'Lead inhibits [[⟨ALA synthase⟩]].', what: 'Lead inhibits ALA dehydratase.', checkedBy: 'Tutor Ploy' },
];
const set = (errors = seeded): SeededSet => ({ kind: 'handout', name: 'Heme seeded', jobFile: 'jobs/heme.job.json', source: 'Planted by hand.', seeded: errors });

/** A verifier that contradicts each Claim whose text, as sent, is one of `catches`, and doubts the lookalike line. */
const verifier = (catches: string[]) => (req: GenerateRequest<unknown>) => {
  const text = req.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
  const claims = [...text.matchAll(/- claim (\S+?)(?: \(cites[^)]*\))?: (.+)/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
  return {
    verdicts: claims.map((c) => ({
      claim: c.id,
      verdict: catches.includes(c.text) ? 'contradicted' : c.id === 't1.x' ? 'uncertain' : 'supported',
      rationale: 'Judged against the cited page.',
      quote: null,
      fix: null,
    })),
  };
};

function gateways(preset: Preset, cross: string[], single: string[]) {
  const made: Array<{ roles: Roles; calls: GenerateRequest<unknown>[] }> = [];
  const gatewayFor = (roles: Roles) => {
    const reply = verifier(JSON.stringify(roles.verifier) === JSON.stringify(preset.roles.verifier) ? cross : single);
    const gateway = recordedGateway({ 'factcheck.evidence': reply, 'factcheck.outside': reply }, roles);
    made.push({ roles, calls: gateway.calls });
    return gateway;
  };
  return { made, gatewayFor };
}

describe('seeded-errors set', () => {
  it('plants each error, then scores the cross-family verifier against the writer checking alone', async () => {
    const plain = (s: Seeded) => s.wrong.replace(/\[\[|\]\]/g, '');
    const { made, gatewayFor } = gateways(best, seeded.map(plain), [plain(seeded[0]!)]);
    const runs = await runSeededSet(set(), file(), best, gatewayFor);

    expect(runs.map((r) => r.label)).toEqual(['Cross-family: Gemini 4 Carbon · high effort', 'Single model: Claude Opus 5.5 · high effort']);
    expect(runs.map((r) => r.score.rows.map((row) => row.found?.kind ?? 'missed'))).toEqual([
      ['contradicted', 'contradicted'],
      ['contradicted', 'missed'],
    ]);
    // The doubted lookalike line is an extra Flag, so precision is 2 of 3 Flags.
    expect(runs[0]!.score.extra.map((f) => f.claimId)).toEqual(['t1.x']);
    expect(runs[0]!.score.precision).toBeCloseTo(2 / 3);
    expect(made[1]!.roles.verifier).toEqual(best.roles.writer);
    expect(made.every((g) => g.calls.length > 0 && g.calls.every((c) => c.role === 'verifier'))).toBe(true);
  });

  it('refuses an unchecked, unknown, doubled or unchanged seeded error before any model is called', async () => {
    const errors: Seeded[] = [
      { ...seeded[0]!, checkedBy: ' ' },
      { ...seeded[1]!, id: 's2', claim: 't9.s1.b1' },
      { ...seeded[1]!, id: 's3', wrong: 'Lead inhibits [[⟨ALA dehydratase⟩]].' },
    ];
    const { made, gatewayFor } = gateways(best, [], []);
    const run = runSeededSet(set(errors), file(), best, gatewayFor);
    await expect(run).rejects.toBeInstanceOf(SetNotReady);
    await run.catch((error: SetNotReady) =>
      expect(error.problems).toEqual([
        expect.stringContaining('s1: checkedBy is empty'),
        expect.stringContaining('s2: the handout has no Claim t9.s1.b1'),
        expect.stringContaining('s3: the wrong text leaves Claim t1.s1.b2 as it was'),
      ]),
    );
    expect(() => plantSeeded(job(), [seeded[0]!, { ...seeded[0]!, id: 's9' }])).toThrow(/another seeded error also uses Claim t1\.s1\.b1/);
    // An answer planted in the old form, without "Answer: B. <why>", names its seeded error too.
    const check = { stem: 'Which enzyme does lead inhibit?', options: ['ALA synthase', 'ALA dehydratase'], answer: 'B', explanation: 'Slide 3.', pages: [3] };
    const asked = { ...job(), pages: [{ ...page, checks: [check] }] };
    expect(() => plantSeeded(asked, [{ ...seeded[0]!, id: 's4', claim: 't1.check.1', wrong: 'A, the first enzyme.' }])).toThrow(/s4: This question: write the fix as "Answer: <letter A to B>/);
    expect(made).toEqual([]);
  });

  it('refuses a Preset whose verifier is the writer’s own family', async () => {
    const same: Preset = { ...best, id: 'same', name: 'Same family', roles: { ...best.roles, verifier: best.roles.writer } };
    const { made, gatewayFor } = gateways(same, [], []);
    await expect(runSeededSet(set(), file(), same, gatewayFor)).rejects.toThrow(/cannot stand for the cross-family check/);
    expect(made).toEqual([]);
  });

  it('needs the page images the verifier reads', async () => {
    const { gatewayFor } = gateways(best, [], []);
    await expect(runSeededSet(set(), file({ 2: 'AQI=' }), best, gatewayFor)).rejects.toThrow('The Job file has no image of PDF page 3.');
  });

  it('lists every Claim with the text a seeded error replaces, and names the handout’s writer', () => {
    const table = claimTable(job());
    expect(table).toContain('| t1.s1.b2 | Topic 1, “Porphyrias” | 3 | Lead inhibits [[⟨ALA dehydratase⟩]]. |');
    expect(table).toContain('| t1.x | Topic 1, lookalike | outside knowledge | not porphyria cutanea tarda, which blisters sun-exposed skin. |');
    expect(writtenBy(job())).toBe('anthropic:claude-opus-5-5');
  });
});

describe('lecture set', () => {
  const lectureSet: LectureSet = {
    kind: 'lecture', name: 'CVS EP.1', url: 'https://www.youtube.com/watch?v=QYNaUkXtS-E', durationSec: 1200, toleranceSec: 45, source: 'Pinned fixes.',
    known: [
      { id: 'k1', times: ['00:08:38'], kind: 'misspoken', what: 'A2 is the aortic component.' },
      { id: 'k2', times: ['00:15:30'], kind: 'unclear', what: 'Fixed splitting in ASD.' },
    ],
  };
  const analysis = {
    title: 'CVS EP.1', overview: 'Heart sounds.', topics: [], youtube: { intro: '', chapters: [], hashtags: [] }, summary: [], quiz: [],
    issues: [
      { time: '08:37', type: 'misspoken', severity: 'medium', quote: 'A2 มาจาก atrium', problem: 'A2 is aortic.', correction: 'A2 = aortic valve closure.' },
      { time: '16:41', type: 'unclear', severity: 'low', quote: 'murmur', problem: 'Timing unclear.', correction: 'Say after S1.' },
    ],
  };
  const replies = () => ({
    'lecture.transcribe': [
      { segments: [{ start: 515, end: 522, text: 'A2 มาจาก atrium ครับ' }] },
      { segments: [{ start: 100, end: 104, text: 'ต่อไปเรื่อง murmur' }] },
    ],
    'lecture.analyze': [analysis],
  });
  const oembed = async () => new Response(JSON.stringify({ title: 'CVS EP.1 Heart sounds', author_name: 'Academic MDCU82' }));
  const balanced = PRESETS.find((p) => p.id === 'balanced')!;

  it('runs the Lecture Pipeline on the link and scores its Flags against the known corrections', async () => {
    const gateway = recordedGateway(replies(), balanced.roles);
    const saves: LectureJob[] = [];
    const result = await runLectureSet(lectureSet, gateway, { save: async (j) => void saves.push(j), fetch: oembed });

    expect(result.job.title).toBe('CVS EP.1 Heart sounds');
    expect(result.score.rows.map((r) => r.found?.suggestion ?? 'missed')).toEqual(['A2 = aortic valve closure.', 'missed']);
    expect(result.score.extra.map((f) => f.locator?.kind === 'time' && f.locator.start)).toEqual([1000]);
    expect(result.models).toBe('transcribe google:gemini-4-hydrogen, analyze anthropic:claude-sonnet-5-5');
    expect(saves.length).toBeGreaterThanOrEqual(3);
  });

  it('resumes a saved run without transcribing the windows it already has', async () => {
    const first = recordedGateway(replies(), balanced.roles);
    const saves: LectureJob[] = [];
    await runLectureSet(lectureSet, first, { save: async (j) => void saves.push(j), fetch: oembed });
    const afterOneWindow = saves.find((j) => j.windowsDone === 1)!;

    const again = recordedGateway({ 'lecture.transcribe': [replies()['lecture.transcribe'][1]!], 'lecture.analyze': [analysis] }, balanced.roles);
    const result = await runLectureSet(lectureSet, again, { saved: afterOneWindow, save: async () => {}, fetch: oembed });
    expect(again.calls.map((c) => c.task)).toEqual(['lecture.transcribe', 'lecture.analyze']);
    expect(result.score.rows[0]!.found).toBeDefined();
  });

  it('a Claude key alone stops before any model is called, and names the key that transcribes', async () => {
    const asked: string[] = [];
    const plan = planFor(balanced, { anthropic: { apiKey: 'k' } });
    const gateway = createGateway({ connections: { anthropic: { apiKey: 'k' } }, roles: plan.roles, fallbacks: plan.fallbacks, fetch: async (url) => (asked.push(String(url)), new Response('{}')) });
    await expect(runLectureSet(lectureSet, gateway, { save: async () => {}, fetch: oembed })).rejects.toThrow(/transcribe a Lecture link.*Gemini key/);
    expect(asked).toEqual([]);
  });
});

describe('the Preset a run uses', () => {
  const balanced = PRESETS.find((p) => p.id === 'balanced')!;
  const local = PRESETS.find((p) => p.id === 'local')!;
  const key = { apiKey: 'k' };
  const providers = (roles: Partial<Roles>) => [...new Set(Object.values(roles).map((c) => c.provider))];

  it('every key the Preset needs is there: the Preset asked for, as it is', () => {
    expect(planFor(balanced, { anthropic: key, google: key })).toBe(balanced);
  });

  it('a Gemini key alone: Automatic fills every Role with Gemini, and says which key the Preset lacked and which models run', () => {
    const plan = planFor(balanced, { google: key });
    expect(plan.id).toBe('automatic');
    expect(plan.name).toBe('Automatic');
    expect(Object.keys(plan.roles).sort()).toEqual(Object.keys(balanced.roles).sort());
    expect(providers(plan.roles)).toEqual(['google']);
    expect(plan.instead).toMatch(/Balanced Preset needs a key for Anthropic/);
    expect(plan.instead).toContain(`${describeChoice(plan.roles.transcriber!)} transcribes, ${describeChoice(plan.roles.writer!)} writes, ${describeChoice(plan.roles.verifier!)} checks.`);
  });

  it('a Claude key alone: Automatic fills what Claude can do, and no Role transcribes', () => {
    const plan = planFor(balanced, { anthropic: key });
    expect(plan.id).toBe('automatic');
    expect(providers(plan.roles)).toEqual(['anthropic']);
    expect(plan.roles.writer).toBeDefined();
    expect(plan.roles.transcriber).toBeUndefined();
    expect(plan.instead).toMatch(/Balanced Preset needs a key for Google Gemini/);
    expect(plan.instead).not.toContain('transcribes');
  });

  it('no key at all: the Preset asked for stands, so the run names the key to add', () => {
    expect(planFor(balanced, {})).toBe(balanced);
  });

  it('PRESET=automatic: the Roles come from one provider’s key, with nothing to explain', () => {
    const plan = planFor(undefined, { anthropic: key, google: key });
    expect(plan.id).toBe('automatic');
    expect(plan.roles.writer?.provider).toBe('anthropic');
    expect(plan.roles.verifier?.provider).toBe('anthropic');
    expect(plan.instead).toBeUndefined();
  });

  it('Fully local is never swapped for a paid model', () => {
    expect(planFor(local, { google: key })).toBe(local);
  });

  const seededError = (plan: ReturnType<typeof planFor>) => {
    const made: Array<Partial<Roles>> = [];
    const message = runSeededSet(set(), file(), plan, (roles) => (made.push(roles), recordedGateway({}))).then(() => '', (error: Error) => error.message);
    return { message, made };
  };
  const SAYS_ADD_KEYS = 'Automatic runs on one provider, so a second key does not give it another family. Add the keys one of these Presets needs to .env, then set PRESET to it: best (Anthropic and Google Gemini), balanced (Anthropic and Google Gemini)';

  it.each([
    ['Gemini', { google: key }],
    ['Claude', { anthropic: key }],
  ])('a %s key alone cannot run the seeded set: its verifier would be the writer’s own family, and the error says which keys to add and to set PRESET', async (_family, keys) => {
    const { message, made } = seededError(planFor(balanced, keys));
    expect(await message).toContain(`so it cannot stand for the cross-family check. ${SAYS_ADD_KEYS}`);
    expect(made).toEqual([]);
  });

  it('two families’ keys that fit no Preset run Automatic on one provider, and the error lists the Presets and their keys', async () => {
    const plan = planFor(balanced, { anthropic: key, openai: key });
    expect(plan.id).toBe('automatic');
    expect(providers(plan.roles)).toEqual(['anthropic']);
    const { message, made } = seededError(plan);
    const said = await message;
    expect(said).toContain(SAYS_ADD_KEYS);
    expect(said).toContain('openai (OpenAI and Google Gemini), local (a model server on your computer)');
    expect(made).toEqual([]);
  });

  it('PRESET=automatic with no key: the seeded set says no key fills the writer', async () => {
    await expect(runSeededSet(set(), file(), planFor(undefined, {}), () => recordedGateway({}))).rejects.toThrow('No key in .env fills the writer.');
  });
});
