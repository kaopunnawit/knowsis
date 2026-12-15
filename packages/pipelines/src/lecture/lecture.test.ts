import { type Gateway, GatewayError, type GenerateRequest, recordedGateway } from '@knowsis/ai';
import { LectureFormat } from '@knowsis/core';
import { describe, expect, it } from 'vitest';
import type { TopicPage } from '../handout/pages.ts';
import { jobNumbers } from '../spent.ts';
import { LectureAnalysis, toLectureFormat } from './analyze.ts';
import { MAX_HINTS, handoutTerms } from './hints.ts';
import { LectureJob, fileLectureJob, lectureDescription, newLectureJob, pinnedCorrections, reviewLectureFlag, runLecture, toVtt } from './job.ts';
import { NOT_PUBLIC, checkLectureLink, youtubeId } from './link.ts';
import { type Segment, transcribeWindow, windows } from './transcribe.ts';
import { expectRule } from '../one-fact.fixture.ts';

const URL_ = 'https://www.youtube.com/watch?v=QYNaUkXtS-E';
const analysis: LectureAnalysis = {
  title: 'CVS EP.1 สรีรวิทยา',
  overview: 'ติว excitability ของ cardiac muscle',
  topics: [
    { start: '00:00:00', end: '00:10:00', title: 'Intro', summary: 'แนะนำ', subtopics: [] },
    { start: '00:10:00', end: '00:20:00', title: 'Electrolytes', summary: 'K และ Ca', subtopics: [{ time: '00:15:05', title: 'Calcium' }] },
    { start: '00:20:00', end: '00:24:00', title: 'ECG', summary: 'QT', subtopics: [] },
  ],
  youtube: { intro: 'ติว CVS: excitability <ของ> cardiac muscle', chapters: [{ time: '00:00:00', title: 'Intro' }, { time: '00:10:01', title: 'Electrolytes' }, { time: '00:20:00', title: 'ECG' }], hashtags: ['CVS', 'MDCU82'] },
  issues: [
    { time: '00:15:05', type: 'factual_error', severity: 'medium', quote: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia', problem: 'Ca ไม่ได้ทำแบบ K', correction: 'Ca²⁺ ทำให้ threshold potential สูงขึ้น excitability จึงลดลง' },
    { time: '01:30:00', type: 'unclear', severity: 'low', quote: 'นอกช่วง', problem: 'เวลาไม่มีใน transcript', correction: 'ข้าม' },
  ],
  summary: [{ text: 'Ca²⁺ raises the threshold potential', time: '00:15:05' }],
  quiz: [
    { question: 'Which change raises the threshold potential?', options: ['Hyperkalemia', 'Hypercalcemia', 'Hypokalemia', 'Hyponatremia'], answer: 'B', explanation: 'Calcium raises the threshold.', start: '00:15:05', end: '00:16:00' },
    { question: 'Nowhere?', options: ['A', 'B'], answer: 'A', explanation: 'No.', start: '02:00:00', end: '02:01:00' },
  ],
  glossary: [
    { term: 'Hypercalcemia', definition: 'Ca²⁺ ในเลือดสูง ทำให้ excitability ลดลง', time: '00:15:05' },
    { term: 'electrolyte', definition: 'ไอออนในเลือดที่ผู้สอนจะไล่ทีละตัว', time: '00:10:00' },
    { term: 'tetany', definition: 'ผู้สอนไม่เคยพูดคำนี้', time: '00:15:05' },
    { term: 'hyperkalemia', definition: 'เวลานี้เกินความยาวของ lecture', time: '01:30:00' },
    { term: 'HYPERCALCEMIA', definition: 'ซ้ำกับคำแรก', time: '00:15:10' },
  ],
};
const transcriptFor = (req: GenerateRequest<unknown>) => {
  const video = req.content.find((p) => p.type === 'video') as { start: number };
  return video.start === 0
    ? { segments: [{ start: 0, end: 5, text: 'สวัสดีครับ' }, { start: 600, end: 610, text: 'electrolyte แต่ละตัว' }, { start: 600, end: 610, text: 'electrolyte แต่ละตัว' }, { start: 605, end: 612, text: 'K⁺ ก่อน' }] }
    : { segments: [{ start: 5, end: 12, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 300, end: 305, text: 'QT ยาวขึ้น' }] };
};

describe('YouTube links', () => {
  it.each([
    ['https://youtu.be/QYNaUkXtS-E', 'QYNaUkXtS-E'],
    ['https://www.youtube.com/watch?v=QYNaUkXtS-E&t=39m31s', 'QYNaUkXtS-E'],
    ['https://m.youtube.com/live/QYNaUkXtS-E', 'QYNaUkXtS-E'],
    ['https://drive.google.com/file/d/abc/view', undefined],
  ])('reads %s', (link, id) => expect(youtubeId(link)).toBe(id));

  it('tells a private video and a missing one apart before any model runs', async () => {
    const status = (code: number) => (async () => new Response('{}', { status: code })) as unknown as typeof fetch;
    expect(await checkLectureLink(URL_, status(401))).toMatchObject({ ok: false, message: expect.stringContaining('private') });
    expect(await checkLectureLink(URL_, status(404))).toMatchObject({ ok: false, message: expect.stringContaining('no public video') });
    expect(await checkLectureLink('https://drive.google.com/file/d/abc/view')).toMatchObject({ ok: false, message: expect.stringContaining('Companion') });
    const ok = (async () => new Response(JSON.stringify({ title: 'CVS EP.1', author_name: 'Academic MDCU82' }))) as unknown as typeof fetch;
    expect(await checkLectureLink(URL_, ok)).toEqual({ ok: true, videoId: 'QYNaUkXtS-E', url: URL_, title: 'CVS EP.1', channel: 'Academic MDCU82' });
  });

  it.each([
    ['a private video', URL_, 401],
    ['a missing video', URL_, 404],
    ['a link outside YouTube', 'https://drive.google.com/file/d/abc/view', 200],
  ])('never tells a person to upload a file, which Knowsis Web cannot take: %s', async (_, link, code) => {
    const result = await checkLectureLink(link, (async () => new Response('{}', { status: code })) as unknown as typeof fetch);
    expect(result.ok ? '' : result.message).toMatch(/^(?!.*upload).*Companion/i);
  });

  it('says the same of a video Gemini could not open', () => expect(NOT_PUBLIC).toMatch(/^(?!.*upload).*Companion/i));
});

describe('transcription', () => {
  it('splits a long recording into fifteen-minute windows', () => {
    expect(windows(5892).map((w) => [w.start, w.end])).toEqual([[0, 900], [900, 1800], [1800, 2700], [2700, 3600], [3600, 4500], [4500, 5400], [5400, 5892]]);
  });

  it('moves window times onto the whole video and drops repeated lines', async () => {
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor });
    const { segments } = await transcribeWindow(gateway, { url: URL_, window: { start: 900, end: 1500 } });
    expect(segments.map((s) => s.start)).toEqual([905, 1200]);
    const first = await transcribeWindow(gateway, { url: URL_, window: { start: 0, end: 900 } });
    expect(first.segments.map((s) => s.text)).toEqual(['สวัสดีครับ', 'electrolyte แต่ละตัว', 'K⁺ ก่อน']);
    expect(gateway.calls[0]!.content[0]).toEqual({ type: 'video', url: URL_, start: 900, end: 1500, audioOnly: true });
    expect(gateway.calls[0]!.role).toBe('transcriber');
  });

  it('keeps a window on its own timeline when one line runs past its end', async () => {
    const window = { start: 900, end: 1800 };
    const relative = [{ start: 10, end: 15, text: 'K⁺ ก่อน' }, { start: 300, end: 305, text: 'QT ยาวขึ้น' }, { start: 930, end: 935, text: 'ขอบคุณครับ' }];
    const one = recordedGateway({ 'lecture.transcribe': [{ segments: relative }] });
    expect((await transcribeWindow(one, { url: URL_, window })).segments.map((s) => s.start)).toEqual([910, 1200, 1800]);
    const absolute = [{ start: 910, end: 915, text: 'K⁺ ก่อน' }, { start: 1200, end: 1205, text: 'QT ยาวขึ้น' }];
    const two = recordedGateway({ 'lecture.transcribe': [{ segments: absolute }] });
    expect((await transcribeWindow(two, { url: URL_, window })).segments.map((s) => s.start)).toEqual([910, 1200]);
    // Whole-video times where half the lines fall in the window's first seconds.
    const early = [{ start: 902, end: 904, text: 'K⁺ ก่อน' }, { start: 1500, end: 1505, text: 'QT ยาวขึ้น' }];
    const three = recordedGateway({ 'lecture.transcribe': [{ segments: early }] });
    expect((await transcribeWindow(three, { url: URL_, window })).segments.map((s) => s.start)).toEqual([902, 1500]);
  });
});

describe('Lecture Job', () => {
  const job = () => newLectureJob({ id: 'l1', url: URL_, videoId: 'QYNaUkXtS-E', title: 'CVS EP.1', durationSec: 1500 });

  it('saves after every window, resumes, and writes a valid Lecture Format file', async () => {
    const saved: LectureJob[] = [];
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    const halfway = { ...job(), windowsDone: 1, segments: transcriptFor({ content: [{ type: 'video', url: URL_, start: 0 }] } as never).segments.slice(0, 2) };
    const done = await runLecture(halfway, { gateway, save: async (j) => void saved.push(j) });
    expect(gateway.calls.filter((c) => c.task === 'lecture.transcribe')).toHaveLength(1);
    expect(saved.map((j) => j.windowsDone)).toEqual([2, 2, 2]);
    const lecture = LectureFormat.parse(done.lecture);
    expect(lecture.quiz).toHaveLength(1);
    expect(lecture.quiz[0]!.anchor.start).toBe(905);
    expect(lecture.flags).toHaveLength(1);
    expect(lecture.flags[0]).toMatchObject({ origin: 'lecture-check', kind: 'factual_error', locator: { kind: 'time', start: 905 } });
    expect(lecture.chapters.map((c) => c.start)).toEqual([0, 600, 1200]);
  });

  it('names in its Lecture Format file each model that transcribed, when another model of the Connection took over a window', async () => {
    const recorded = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    const own = { provider: 'google', model: 'gemini-4-carbon' } as const;
    const spare = { provider: 'google', model: 'gemini-4-neon' } as const;
    let windows = 0;
    const gateway: Gateway = {
      generate: async (request) => {
        const answer = await recorded.generate(request);
        if (request.task !== 'lecture.transcribe') return answer;
        // The second window's own model answers in the wrong shape, so the next model answers it, and the format names both.
        return windows++ === 0 ? { ...answer, model: own } : { ...answer, model: spare, moved: { own, role: 'transcriber', left: [] } };
      },
    };
    const done = await runLecture(job(), { gateway, save: async () => {} });

    expect(done.lecture!.provenance.models.transcriber).toBe('google:gemini-4-carbon, google:gemini-4-neon');
  });

  it('keeps the time of each Stage, also across a transcript that stopped after its first window, and a Job saved before that still opens', async () => {
    let t = Date.parse('2026-12-08T09:00:00Z');
    const stepped = (gateway: ReturnType<typeof recordedGateway>): Gateway => ({
      ...gateway,
      generate: async <T,>(request: GenerateRequest<T>) => {
        t += 1000;
        return gateway.generate(request);
      },
    });
    const saved: LectureJob[] = [];
    let dropped = false;
    const flaky = recordedGateway({
      'lecture.transcribe': (req) => {
        if ((req.content.find((p) => p.type === 'video') as { start: number }).start === 900 && !dropped) {
          dropped = true;
          throw new Error('connection dropped');
        }
        return transcriptFor(req);
      },
    });
    await expect(runLecture(job(), { gateway: stepped(flaky), save: async (j) => void saved.push(j), now: () => new Date(t) })).rejects.toThrow('connection dropped');
    expect(saved.at(-1)!.spent).toEqual({ transcribe: 1000 });

    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    const done = await runLecture(LectureJob.parse(JSON.parse(JSON.stringify(saved.at(-1)))), { gateway: stepped(gateway), save: async () => {}, now: () => new Date(t) });
    expect(done.spent).toEqual({ transcribe: 2000, analyze: 1000 });

    // A Lecture has no Verdicts; its Flags are those of its Lecture Format file.
    expect(jobNumbers({ ...done, flags: done.lecture!.flags })).toMatchObject({ ms: 3000, checked: undefined, flags: 1 });

    const { spent: _, ...before } = done;
    expect(LectureJob.parse(before).spent).toEqual({});
  });

  it('explains that only public videos work when Gemini cannot open the first window', async () => {
    const gateway = {
      calls: [],
      async generate() {
        throw new GatewayError('unknown', 'Google Gemini returned an error (400).', 'google');
      },
    };
    await expect(runLecture(job(), { gateway, save: async () => {} })).rejects.toThrow(/reads only public YouTube videos/);
  });

  it('counts in the Job what the transcriber billed when the first window got no usable answer, and still explains that only public videos work', async () => {
    const own = { provider: 'google', model: 'gemini-4-carbon' } as const;
    const tokens = { input: 90_000, output: 4_000 };
    const gateway = {
      async generate(): Promise<never> {
        throw Object.assign(new GatewayError('bad-output', 'Gemini 4 Carbon returned an answer in the wrong shape twice.', 'google'), { asked: { own, role: 'transcriber' as const, left: [{ from: own, note: 'Gemini 4 Carbon returned an answer in the wrong shape twice.', usage: tokens }] } });
      },
    };
    const saved: LectureJob[] = [];
    await expect(runLecture(job(), { gateway, save: async (j) => void saved.push(j) })).rejects.toThrow(/reads only public YouTube videos/);

    expect(saved.at(-1)!.log).toEqual([expect.objectContaining({ stage: 'transcribe', kind: 'fallback', model: 'google:gemini-4-carbon', tokens })]);
    expect(jobNumbers({ ...saved.at(-1)!, flags: [] }).cost.usd).toBeGreaterThan(0);
  });

  it('pins an approved correction into the description and leaves dismissed ones out', async () => {
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    let done = await runLecture(job(), { gateway, save: async () => {} });
    expect(pinnedCorrections(done)).toBe('');
    done = reviewLectureFlag(done, { flagId: 'issue-1', decision: 'approve', reviewer: 'Tutor', at: '2026-12-05T10:00:00.000Z' });
    const text = lectureDescription(done);
    expect(text).toContain('📌 แก้ไขจากผู้สอน (Corrections)\n15:05 Ca²⁺ ทำให้ threshold potential สูงขึ้น');
    expect(text.indexOf('Corrections')).toBeLessThan(text.indexOf('⏱️ Chapters'));
    expect(text).not.toMatch(/[<>]/);
    expect(lectureDescription(reviewLectureFlag(done, { flagId: 'issue-1', decision: 'reject', reviewer: 'Tutor', at: '2026-12-05T10:01:00.000Z' }))).not.toContain('Corrections');
  });

  it('analyses a file transcribed on this computer without calling the transcriber', async () => {
    const segments = transcriptFor({ content: [{ type: 'video', url: URL_, start: 900 }] } as never).segments.map((s) => ({ ...s, start: s.start + 900, end: s.end + 900 }));
    const gateway = recordedGateway({ 'lecture.analyze': [analysis] });
    const job = fileLectureJob({ id: 'f1', name: 'CVS EP.1.mp4', durationSec: 1500, segments, backend: 'faster-whisper-cpu' });
    const done = await runLecture(job, { gateway, save: async () => {} });
    expect(gateway.calls.map((c) => c.task)).toEqual(['lecture.analyze']);
    const lecture = LectureFormat.parse(done.lecture);
    expect(lecture.source.url).toBeUndefined();
    expect(lecture.provenance.models.transcriber).toBe('companion:faster-whisper-cpu');
  });

  it('tells the Lecture review writer the one-fact rule', async () => {
    const gateway = recordedGateway({ 'lecture.analyze': [analysis] });
    await runLecture(fileLectureJob({ id: 'f2', name: 'CVS EP.1.mp4', durationSec: 1500, segments: [{ start: 0, end: 5, text: 'สวัสดีครับ' }], backend: 'faster-whisper-cpu' }), { gateway, save: async () => {} });
    expectRule(gateway.calls, 'lecture.analyze');
  });

  it('keeps a fetched lecture’s title as it is, and drops the extension from a picked file’s name', () => {
    const segments = [{ start: 0, end: 4, text: 'สวัสดี' }];
    const job = (named: { name: string; title?: string }) => fileLectureJob({ id: 'f', ...named, durationSec: 4, segments, backend: 'fake' });
    const titles = ['CVS EP.10', 'CVS EP.11', 'Renal 2025.v2', 'Talk by Dr.Ann', 'Lecture 1.2 cardiac cycle'];
    expect(titles.map((title) => job({ name: title, title }).title)).toEqual(titles);
    expect([job({ name: 'lecture.mp4' }), job({ name: 'CVS EP.1.mp4' }), job({ name: 'week3.M4A' })].map((j) => [j.title, j.url])).toEqual([
      ['lecture', 'lecture.mp4'],
      ['CVS EP.1', 'CVS EP.1.mp4'],
      ['week3', 'week3.M4A'],
    ]);
  });

  it('writes captions as WebVTT', () => {
    expect(toVtt([{ start: 905, end: 912, text: 'hypercalcemia' }])).toBe('WEBVTT\n\n00:15:05.000 --> 00:15:12.000\nhypercalcemia\n');
  });
});

const topicPage = (bullets: Array<{ text: string; contrast?: string }>): TopicPage => ({
  sections: [{ heading: 'Part', bullets: bullets.map((b) => ({ text: b.text, contrast: b.contrast ?? null, pages: [2] })) }],
  mnemonic: null,
  lookalike: null,
  usmle: null,
  diagram: null,
  checks: [],
  acKey: [],
});

describe('handout key terms as spelling hints', () => {
  it('takes the tape-target marks in page order, once each, without the enzyme and process markup', () => {
    const terms = handoutTerms({
      pages: [
        topicPage([{ text: 'Lead inhibits [[⟨ALA dehydratase⟩]]; [[ALAS2]] is erythroid.', contrast: 'whereas [[{heme synthesis}]] goes on.' }, { text: 'Up ↑ [[↑]] by [[5]]' }]),
        null,
        topicPage([{ text: '[[alas2]] again, and [[Port-wine]] urine.' }]),
      ],
      summaries: [{ title: 'Summary', sections: topicPage([{ text: '[[ALA dehydratase]] and [[vitamin B6]].' }]).sections, quiz: [] }],
    });
    expect(terms).toEqual(['ALA dehydratase', 'ALAS2', 'heme synthesis', 'Port-wine', 'vitamin B6']);
  });

  it('keeps the earliest terms when a handout has more than the cap', () => {
    const terms = handoutTerms({ pages: [topicPage(Array.from({ length: MAX_HINTS + 50 }, (_, i) => ({ text: `[[term${i}]]` })))], summaries: [] });
    expect(terms).toHaveLength(MAX_HINTS);
    expect([terms[0], terms.at(-1)]).toEqual(['term0', `term${MAX_HINTS - 1}`]);
  });

  it('skips a mark that still holds math or a bracket once the markup is gone', () => {
    const terms = handoutTerms({ pages: [topicPage([{ text: '[[\\(\\ce{HCO3^-}\\)]], [[IL-1[β]]] and [[PFK-1]]' }])], summaries: [] });
    expect(terms).toEqual(['PFK-1']);
  });
});

describe('Lecture Job with a linked handout', () => {
  const handout = { id: 'h1', title: 'Heme metabolism', terms: ['ALA synthase', 'ALAS2', 'port-wine'] };
  const base = { id: 'l1', url: URL_, videoId: 'QYNaUkXtS-E', title: 'CVS EP.1', durationSec: 1500 };
  const asked = (gateway: { calls: GenerateRequest<unknown>[] }) =>
    gateway.calls.filter((c) => c.task === 'lecture.transcribe').map((c) => (c.content.find((p) => p.type === 'text') as { text: string }).text);

  it('sends the terms with every transcribe window, also when a dropped window is resumed from storage', async () => {
    const saved: LectureJob[] = [];
    let dropped = false;
    const flaky = recordedGateway({
      'lecture.transcribe': (req) => {
        if ((req.content.find((p) => p.type === 'video') as { start: number }).start === 900 && !dropped) {
          dropped = true;
          throw new Error('connection dropped');
        }
        return transcriptFor(req);
      },
    });
    await expect(runLecture(newLectureJob({ ...base, handout }), { gateway: flaky, save: async (j) => void saved.push(j) })).rejects.toThrow('connection dropped');

    // A reload brings the Job back from IndexedDB as plain JSON.
    const reloaded = LectureJob.parse(JSON.parse(JSON.stringify(saved.at(-1))));
    expect(reloaded.windowsDone).toBe(1);
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    await runLecture(reloaded, { gateway, save: async () => {} });

    const sent = [...asked(flaky), ...asked(gateway)];
    expect(sent).toHaveLength(3);
    for (const text of sent) expect(text).toContain('Terms that may come up, for spelling only (write one only where it is said): ALA synthase, ALAS2, port-wine.');
  });

  it('sends no hint text when no handout is linked', async () => {
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    await runLecture(newLectureJob(base), { gateway, save: async () => {} });
    expect(asked(gateway)).toHaveLength(2);
    for (const text of asked(gateway)) expect(text).not.toContain('Terms that may come up');
  });
});

describe('Lecture glossary', () => {
  const base = { id: 'l1', url: URL_, videoId: 'QYNaUkXtS-E', title: 'CVS EP.1', durationSec: 1500 };

  it('keeps the entries the lecture backs and drops a time past the lecture, a term never said and a repeat', async () => {
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [analysis] });
    const done = await runLecture(newLectureJob(base), { gateway, save: async () => {} });
    expect(LectureFormat.parse(done.lecture).glossary).toEqual([
      { term: 'electrolyte', definition: 'ไอออนในเลือดที่ผู้สอนจะไล่ทีละตัว', start: 600 },
      { term: 'Hypercalcemia', definition: 'Ca²⁺ ในเลือดสูง ทำให้ excitability ลดลง', start: 905 },
    ]);
  });

  it('leaves glossary out of a lecture that has none, and still reads Jobs saved before it existed', async () => {
    const gateway = recordedGateway({ 'lecture.transcribe': transcriptFor, 'lecture.analyze': [{ ...analysis, glossary: [] }] });
    const done = await runLecture(newLectureJob(base), { gateway, save: async () => {} });
    expect(LectureFormat.parse(done.lecture)).not.toHaveProperty('glossary');

    const stored = JSON.parse(JSON.stringify(done));
    delete stored.analysis.glossary;
    expect(LectureJob.parse(stored).analysis?.glossary).toEqual([]);
  });

  const kept = (segments: Segment[], glossary: Array<{ term: string; time: string }>) =>
    toLectureFormat({ ...base, models: {}, createdAt: '2026-12-05T10:00:00.000Z' }, segments, {
      ...analysis,
      glossary: glossary.map((g) => ({ ...g, definition: 'ตามที่ผู้สอนอธิบาย' })),
    }).glossary?.map((g) => `${g.term} ${g.start}`) ?? [];

  it('keeps a term only where the lecturer says it as a word, not where its letters sit inside other words', () => {
    // The transcript the e2e test plays, and one line whose words hide ARB and ACE.
    const lines: Segment[] = [
      { start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' },
      { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' },
      { start: 905, end: 912, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' },
      { start: 1200, end: 1205, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' },
      { start: 1300, end: 1310, text: 'ทบทวน beta blockers กับcarbohydrateทุก place' },
    ];
    const glossary = [
      { term: 'MI', time: '00:15:05' },
      { term: 'K', time: '00:15:05' },
      { term: 'ARB', time: '00:21:40' },
      { term: 'ACE', time: '00:21:40' },
      { term: 'Hypercalcemia', time: '00:15:05' },
      { term: 'electrolyte', time: '00:10:00' },
      { term: 'QT', time: '00:20:00' },
      { term: 'beta blocker', time: '00:21:40' },
      { term: 'carbohydrate', time: '00:21:40' },
    ];
    expect(kept(lines, glossary)).toEqual(['electrolyte 600', 'Hypercalcemia 905', 'QT 1200', 'beta blocker 1300', 'carbohydrate 1300']);
  });

  it('keeps an acronym only where the lecturer says it in capitals, not where it is an English word', () => {
    const lines: Segment[] = [
      { start: 0, end: 10, text: 'no, ไม่ใช่ทั้ง all นะ as you know ให้ยา 2 hrs ก่อน' },
      { start: 20, end: 30, text: 'ระบบ RAS กับ cos ของมุม และ mis-diagnosis' },
      { start: 40, end: 50, text: 'NO ทำให้หลอดเลือดขยาย ดู ECGs และ K+ ด้วย' },
    ];
    const glossary = ['NO', 'ALL', 'AS', 'HR', 'RA', 'CO', 'MI', 'ECG', 'K'].map((term) => ({ term, time: '00:00:20' }));
    expect(kept(lines, glossary)).toEqual(['NO 20', 'ECG 20', 'K 20']);
  });

  it('drops a term pinned to a moment more than a minute from where the lecturer says it', () => {
    const lines: Segment[] = [
      { start: 120, end: 130, text: 'วันนี้พูดถึง hypertension' },
      { start: 160, end: 170, text: 'ต่อด้วยนิยาม' },
      { start: 2400, end: 2410, text: 'สรุปท้ายคาบ' },
    ];
    expect(kept(lines, [{ term: 'hypertension', time: '00:40:00' }])).toEqual([]);
    expect(kept(lines, [{ term: 'hypertension', time: '00:02:40' }])).toEqual(['hypertension 160']);
  });
});

describe('Lecture quiz', () => {
  it('leaves out a question whose answer letter names no option, so no student is marked wrong on every choice', () => {
    const at = { explanation: 'Calcium raises the threshold.', start: '00:15:05', end: '00:16:00' };
    const quiz = [
      { question: 'Four options, answer D', options: ['K', 'Ca', 'Na', 'Mg'], answer: 'D', ...at },
      { question: 'Four options, answer E', options: ['K', 'Ca', 'Na', 'Mg'], answer: 'E', ...at },
      { question: 'Two options, answer C', options: ['High', 'Low'], answer: 'C', ...at },
    ];
    const meta = { id: 'l1', url: URL_, title: 'CVS EP.1', durationSec: 1500, models: {}, createdAt: '2026-12-07T10:00:00.000Z' };
    const lecture = toLectureFormat(meta, [{ start: 905, end: 912, text: 'hypercalcemia' }], { ...analysis, quiz });
    expect(lecture.quiz.map((q) => q.item.stem)).toEqual(['Four options, answer D']);
  });
});
