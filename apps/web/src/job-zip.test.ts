import type { Flag, Review } from '@knowsis/core';
import { HandoutJob, fileLectureJob, newCaseJob, newDeckJob, newHandoutJob, newSpotJob } from '@knowsis/pipelines';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { type AnyJob, fileKeys, packJob, pictures, unpackJob, zipName } from './job-zip.ts';

const at = '2026-12-05T10:00:00.000Z';
const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ page: i + 1, text: `slide ${i + 1}`, landscape: true }));
const flags: Flag[] = [
  { id: 'flag-1', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Slide 2 says otherwise.', claimId: 't1.s1.b1' },
  { id: 'flag-2', origin: 'rule', severity: 'low', kind: 'layout', message: 'Too long for A4.' },
];
const reviews: Review[] = [{ flagId: 'flag-1', decision: 'edit', editedText: 'Fixed.', reviewer: 'Tutor Ploy', at }];
const papers = [
  { id: 'p1', name: 'AC72.pdf', path: 'MDCU72', year: 'AC72', kind: 'paper' as const, pages: [{ page: 1, text: 'one' }, { page: 2, text: 'two' }] },
  { id: 'p2', name: 'key.png', path: '', year: null, kind: 'key' as const, pages: [{ page: 1, text: '' }] },
  { id: 'p3', name: 'recall.docx', path: '', year: null, kind: 'paper' as const, pages: [] },
];

const handout = (): HandoutJob => ({
  ...newHandoutJob('h-1', { id: 'h-1', name: 'heme.pdf', pageCount: 3, pages: pages(3) }, { papers, now: new Date(at) }),
  done: ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck'],
  numbering: { source: 'slides', labels: { 1: '1', 2: '2', 3: '3' }, unreadable: [], doubts: [] },
  plan: { lecture: { title: 'Heme metabolism', course: 'Hematology · Year 2', lecturer: null, date: null }, topics: [{ title: 'Heme', from: 1, to: 3 }], skipped: [] },
  flags,
  reviews,
});
const deck = (): AnyJob => ({
  ...newDeckJob('d-1', [{ id: 'f1', name: 'a.pdf', pageCount: 2, pages: pages(2) }, { id: 'f2', name: 'b.pdf', pageCount: 1, pages: pages(1) }], { course: 'CVS I', brand: 'Peer support', papers: [papers[0]!], now: new Date(at) }),
  done: ['plan', 'cards'],
  plan: { sections: [{ id: 'H', short: 'Heart', title: 'The heart as a pump', kind: 'Lecture', blurb: 'How the heart fills and empties.', source: 'f1', from: 1, to: 2 }] },
});
const lecture = (): AnyJob => ({
  ...fileLectureJob({ id: 'l-1', name: 'CVS EP.1.mp4', durationSec: 1500, segments: [{ start: 0, end: 5, text: 'hello' }], backend: 'faster-whisper', now: new Date(at) }),
  reviews,
});
const caseJob = (): AnyJob => ({
  ...newCaseJob('c-1', [{ id: 'f1', name: 'phys.pdf', pageCount: 2, pages: pages(2) }], { course: 'CVS I · Case 4', text: 'A 65-year-old man has a cold leg.', now: new Date(at) }),
  done: ['web', 'plan', 'flow', 'slides', 'factcheck'],
  plan: {
    title: 'Acute limb ischemia',
    lede: 'A cold leg in a man with an irregular pulse.',
    cover: { t: 10, say: 'QR up while people arrive.' },
    sections: ['The case'],
    flow: [],
    slides: [{ id: 's1', kind: 'concept', sec: 0, t: 30, tag: 'The case', idea: 'Why the leg is cold.', pages: [] }],
  },
  flow: { flow: { nodes: {}, rows: [], edges: [], order: [] }, cites: [] },
  flags,
  reviews,
});

const spotJob = (): AnyJob => ({
  ...newSpotJob('s-1', {
    title: 'Mock spot 82',
    course: 'NS I',
    chapters: ['Ear'],
    stations: [{ page: 2, items: [{ number: '1', stem: 'Identify A', options: ['X', 'Y'], answer: 'A' }] }, { page: 5, items: [{ number: '2', stem: 'Identify B', options: ['X', 'Y'], answer: 'B' }] }],
    unread: [3],
    sources: [{ id: 'f1', name: 'ear.pdf', pageCount: 2, pages: pages(2) }],
    now: new Date(at),
  }),
  reviews,
});

/** Distinct bytes per key, so a swapped or truncated file is noticed. */
const stored = (job: AnyJob) => new Map(fileKeys(job).map((key, i) => [key, strToU8(`${key} #${i}`)]));

/** Sets the size a ZIP's central directory declares for one entry, as a hostile ZIP would: `at` 24 is the size it inflates to, 20 the bytes it holds. */
function declareSize(zip: Uint8Array, name: string, size: number, at = 24): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  for (let i = 0; i < out.length - 46; i++) {
    if (view.getUint32(i, true) !== 0x02014b50 || strFromU8(out.subarray(i + 46, i + 46 + view.getUint16(i + 28, true))) !== name) continue;
    view.setUint32(i + at, size, true);
    return out;
  }
  throw new Error(`no entry ${name}`);
}

const refusal = (zip: Uint8Array) => {
  try {
    unpackJob(zip);
  } catch (e) {
    return (e as Error).message;
  }
  return undefined;
};

describe('a Job ZIP round trip', () => {
  it.each([
    ['handout', handout(), 1 + 3 * 2 + 3],
    ['deck', deck(), 2 + 3 * 2 + 2],
    ['lecture', lecture(), 0],
    ['case', caseJob(), 1 + 2 * 2],
    ['spot', spotJob(), 2 * 2 + 2],
  ] as const)('keeps a %s Job, its Stage, flags, reviews and file bytes', (_kind, job, fileCount) => {
    const files = stored(job);
    expect(files.size).toBe(fileCount);
    const zip = packJob(job, files);
    // Only the Job and its own files are in the ZIP; the lecture PDF and page images are stored, not recompressed.
    expect(Object.keys(unzipSync(zip)).sort()).toEqual(['job.json', ...[...files.keys()].map((k) => `files/${k.replaceAll(':', '/')}`)].sort());
    const back = unpackJob(zip);
    expect(back.job).toEqual(job);
    expect(back.files).toEqual(files);
  });

  it('opens a handout ZIP made before batch ids, and keeps the batch id of one made after', () => {
    expect(unpackJob(packJob(handout(), stored(handout()))).job).not.toHaveProperty('batch');
    const queued = { ...handout(), batch: 'b-mxaj015c' };
    expect(unpackJob(packJob(queued, stored(queued))).job).toEqual(queued);
  });

  it('names each file by the key a screen stores it under', () => {
    expect(fileKeys(handout())).toEqual([
      'pdf:h-1', 'full:h-1:1', 'view:h-1:1', 'full:h-1:2', 'view:h-1:2', 'full:h-1:3', 'view:h-1:3',
      'paper:h-1:p1:1', 'paper:h-1:p1:2', 'paper:h-1:p2:1',
    ]);
    const spotKey = { ...papers[0]!, id: 'p9', pages: [], stations: [{ page: 4, items: [{ number: '1', stem: 'Identify A', options: ['X', 'Y'], answer: 'A' }] }] };
    expect(fileKeys({ ...handout(), papers: [spotKey] }).slice(-1)).toEqual(['spot:h-1:p9:4']);
    expect(fileKeys(deck()).slice(0, 4)).toEqual(['pdf:d-1:f1', 'full:d-1:f1:1', 'view:d-1:f1:1', 'full:d-1:f1:2']);
    expect(fileKeys(deck()).at(-1)).toBe('paper:d-1:p1:2');
    expect(fileKeys(caseJob())).toEqual(['pdf:c-1:f1', 'full:c-1:f1:1', 'view:c-1:f1:1', 'full:c-1:f1:2', 'view:c-1:f1:2']);
    // No handout PDF: a spot test reads its handouts as page images, then keeps each station's picture.
    expect(fileKeys(spotJob())).toEqual(['full:s-1:f1:1', 'view:s-1:f1:1', 'full:s-1:f1:2', 'view:s-1:f1:2', 'photo:s-1:2', 'photo:s-1:5']);
  });

  it('exports a Job whose file is gone from this browser as a sentence, not a broken ZIP', () => {
    const files = stored(handout());
    files.delete('view:h-1:2');
    expect(() => packJob(handout(), files)).toThrow('Part of this Job\'s files (view:h-1:2) is missing from this browser, so it cannot be exported.');
  });
});

describe('refusing a ZIP', () => {
  const good = () => packJob(handout(), stored(handout()));
  const withJson = (json: unknown) => zipSync({ 'job.json': strToU8(typeof json === 'string' ? json : JSON.stringify(json)) }, { level: 0 });
  const envelope = (job: unknown, extra: object = {}) => ({ format: 'synapse-job', version: 1, job, ...extra });

  it('says a file that is not a ZIP, a ZIP without job.json and a ZIP of something else are not Knowsis ZIPs', () => {
    for (const zip of [strToU8('just some text'), zipSync({ 'notes.txt': strToU8('hi') }), withJson('{not json'), withJson({ hello: 'world' }), withJson(envelope(null, { format: 'other' }))]) {
      expect(refusal(zip)).toBe('This file is not a ZIP that Knowsis exported. Choose a file made by Export ZIP. Nothing was imported.');
    }
  });

  it('refuses a job.json with a text no Job holds, which would freeze every screen that shows it', () => {
    expect(refusal(withJson(envelope({ ...handout(), title: 'A'.repeat(2 ** 20) })))).toMatch(/not a ZIP that Knowsis exported/);
  });

  it('refuses a ZIP from a newer Knowsis', () => {
    expect(refusal(withJson(envelope(handout(), { version: 2 })))).toMatch(/made by a newer version of Knowsis/);
  });

  it('refuses a Job that fails its own schema, naming where', () => {
    const { title: _title, ...noTitle } = handout();
    expect(refusal(withJson(envelope(noTitle)))).toBe("This ZIP's job.json is damaged or is not a handout, deck, lecture, case or spot test (see title). Nothing was imported.");
    expect(refusal(withJson(envelope({ ...handout(), kind: 'game' })))).toMatch(/damaged or is not a handout, deck, lecture, case or spot test \(see kind\)/);
    expect(refusal(withJson(envelope({ ...lecture(), reviews: [{ flagId: 'x', decision: 'maybe' }] })))).toMatch(/\(see reviews\.0/);
  });

  it('refuses a Job whose done names a Stage with no output, which a screen or the next Stage reads without asking', () => {
    const without = (job: AnyJob, field: string) => withJson(envelope(Object.fromEntries(Object.entries(job).filter(([key]) => key !== field))));
    // The handout Review screen draws the handout from the plan and the numbering (#362).
    expect(refusal(without(handout(), 'plan'))).toBe("This ZIP's job.json is damaged or is not a handout, deck, lecture, case or spot test (see plan). Nothing was imported.");
    expect(refusal(without(handout(), 'numbering'))).toMatch(/damaged or is not a handout, deck, lecture, case or spot test \(see numbering\)/);
    expect(refusal(without(caseJob(), 'plan'))).toMatch(/\(see plan\)/);
    expect(refusal(without(caseJob(), 'flow'))).toMatch(/\(see flow\)/);
    expect(refusal(without(deck(), 'plan'))).toMatch(/\(see plan\)/);
    // A spot test's fact-check reads what the write Stage wrote for every station.
    const station = { chapter: 'Ear', answers: [{ explanation: 'The malleus.', doubt: null }], board: null, lecture: [] };
    const wrote = (written: unknown[]) => ({ ...spotJob(), done: ['write'], written });
    expect(refusal(withJson(envelope(wrote([station, null]))))).toMatch(/\(see written\)/);
    expect(refusal(withJson(envelope(wrote([station]))))).toMatch(/\(see written\)/);
    expect(unpackJob(packJob(wrote([station, station]) as AnyJob, stored(spotJob()))).job).toEqual(wrote([station, station]));
  });

  it('refuses a Job that names a later Stage or holds a Flag, and lacks what an earlier Stage writes', () => {
    const lacking = (job: object, ...fields: string[]) => refusal(withJson(envelope(Object.fromEntries(Object.entries(job).filter(([key]) => !fields.includes(key))))));
    // done need not name the Stage itself: the Review button shows once the fact-check is done.
    expect(lacking({ ...handout(), done: ['factcheck'] }, 'plan', 'numbering')).toMatch(/\(see numbering\)/);
    expect(lacking({ ...handout(), done: ['papers', 'pages', 'build', 'factcheck'] }, 'plan')).toMatch(/\(see plan\)/);
    expect(lacking({ ...handout(), done: ['plan', 'papers', 'pages', 'build', 'factcheck'] }, 'numbering')).toMatch(/\(see numbering\)/);
    expect(lacking({ ...caseJob(), done: ['factcheck'] }, 'plan')).toMatch(/\(see plan\)/);
    expect(lacking({ ...caseJob(), done: ['slides'] }, 'flow')).toMatch(/\(see flow\)/);
    expect(lacking({ ...deck(), done: ['cards'] }, 'plan')).toMatch(/\(see plan\)/);
    expect(refusal(withJson(envelope({ ...spotJob(), done: ['factcheck'] })))).toMatch(/\(see written\)/);
    // The Review screen opens any handout that holds a Flag, whatever its done says.
    expect(lacking({ ...handout(), done: [] }, 'plan')).toMatch(/\(see plan\)/);
    expect(lacking({ ...handout(), done: [], flags: [], reviews: [] }, 'plan', 'numbering')).toMatch(/missing 10 of the 10 files/);
    // A handout the Review screen marked exported, with every earlier Stage's output, is as the Studio made it.
    const exported: HandoutJob = { ...handout(), done: [...handout().done, 'export'] };
    expect(unpackJob(packJob(exported, stored(exported))).job).toEqual(exported);
  });

  describe('a reference between fields (#369)', () => {
    const damaged = (where: string) => `This ZIP's job.json is damaged or is not a handout, deck, lecture, case or spot test (see ${where}). Nothing was imported.`;
    const station = (topic: number) => ({ file: 'p1', page: 1, name: 'Spot 1', topic, years: ['AC72'], items: [{ number: '1', stem: 'Identify A', options: ['First nerve', 'Second nerve'], answer: 'A' }] });
    const section = (source: string) => ({ id: 'H', short: 'Heart', title: 'The heart as a pump', kind: 'Lecture', blurb: 'How the heart fills and empties.', source, from: 1, to: 2 });
    const shows = (source: string) => ({ chapter: 'Ear', answers: [{ explanation: 'The malleus.', doubt: null }], board: null, lecture: [{ source, page: 2, shows: 'the malleus' }] });
    // Each ZIP holds every file its Job names, so before #369 each imported.
    const zipOf = (job: object) => packJob(job as AnyJob, stored(job as AnyJob));

    it('refuses a handout station on a topic the plan does not have, which the Review screen draws beside its topic', () => {
      expect(refusal(zipOf({ ...handout(), spots: [station(9)], spotReview: ['p1-1'] }))).toBe(damaged('spots.0.topic'));
      expect(refusal(zipOf({ ...handout(), spots: [station(1), station(2)] }))).toBe(damaged('spots.1.topic'));
    });

    it('refuses a handout station with a question the key gives no answer to, and a topic on pages the lecture does not have, which the handout draws', () => {
      const unanswered = { ...station(1), items: [{ ...station(1).items[0]!, answer: null }] };
      expect(refusal(zipOf({ ...handout(), spots: [station(1), unanswered] }))).toBe(damaged('spots.1.items.0.answer'));
      const plan = (topics: Array<{ title: string; from: number; to: number }>) => ({ ...handout().plan!, topics });
      expect(refusal(zipOf({ ...handout(), plan: plan([{ title: 'Heme', from: 1, to: 5_000_000_000 }]) }))).toBe(damaged('plan.topics.0.to'));
      expect(refusal(zipOf({ ...handout(), plan: plan([{ title: 'Heme', from: 1, to: 2 }, { title: 'Bilirubin', from: 3, to: 2 }]) }))).toBe(damaged('plan.topics.1.to'));
    });

    it('refuses a deck section that names a file the Job does not hold, which the deck pages and the fact-check open', () => {
      expect(refusal(zipOf({ ...deck(), plan: { sections: [section('f9')] } }))).toBe(damaged('plan.sections.0.source'));
    });

    it('refuses a spot station that cites a handout the Job does not hold, which the print names', () => {
      expect(refusal(zipOf({ ...spotJob(), done: ['write'], written: [shows('f1'), shows('f9')] }))).toBe(damaged('written.1.lecture.0.source'));
    });

    it('opens a Job whose every reference resolves', () => {
      const placed: AnyJob = { ...handout(), spots: [station(1)], spotReview: ['p1-1'] };
      const sections = { ...deck(), plan: { sections: [section('f1'), { ...section('f2'), id: 'L', to: 1 }] } } as AnyJob;
      const shown = { ...spotJob(), done: ['write'], written: [shows('f1'), shows('f1')] } as AnyJob;
      for (const job of [placed, sections, shown]) expect(unpackJob(zipOf(job)).job).toEqual(job);
    });
  });

  it('opens a Job exported before a Stage ran, which holds no output of it yet', () => {
    const fresh: HandoutJob = { ...handout(), done: [], numbering: undefined, plan: undefined, flags: [], reviews: [] };
    const numbered: HandoutJob = { ...fresh, done: ['inventory'], numbering: handout().numbering };
    const planned = { ...caseJob(), done: ['web', 'plan'], flow: undefined } as AnyJob;
    const started = { ...deck(), done: [], plan: undefined } as AnyJob;
    for (const job of [fresh, numbered, planned, started]) expect(unpackJob(packJob(job, stored(job))).job.done).toEqual(job.done);
  });

  it('refuses a link that is not a web page, which the Review screen would open', () => {
    const job = { ...handout(), published: { url: 'javascript:alert(1)', at } };
    expect(refusal(withJson(envelope(job)))).toMatch(/\(see published\.url\)/);
  });

  it('refuses a ZIP missing a file its Job needs, and names one', () => {
    const entries = unzipSync(good());
    delete entries['files/view/h-1/2'];
    delete entries['files/paper/h-1/p2/1'];
    expect(refusal(zipSync(entries, { level: 0 }))).toBe('This ZIP is missing 2 of the 10 files its Job needs, such as files/view/h-1/2. Nothing was imported.');
  });

  it('refuses a compressed entry, or one whose sizes lie, before reading any', () => {
    const notKnowsis = 'This file is not a ZIP that Knowsis exported. Choose a file made by Export ZIP. Nothing was imported.';
    expect(refusal(zipSync(unzipSync(good())))).toBe(notKnowsis);
    expect(refusal(declareSize(good(), 'files/pdf/h-1', 2 ** 31))).toBe(notKnowsis);
    expect(refusal(declareSize(good(), 'job.json', 1))).toBe(notKnowsis);
    // Entries that say they hold more bytes than the whole ZIP share them, as a ZIP bomb does.
    const both = (zip: Uint8Array, name: string, size: number) => declareSize(declareSize(zip, name, size), name, size, 20);
    expect(refusal(both(good(), 'files/full/h-1/1', 2 ** 20))).toBe(notKnowsis);
  });

  it('refuses an id a screen would not make, so one Job cannot name another Job’s files', () => {
    expect(refusal(withJson(envelope({ ...handout(), id: 'd-1:f1' })))).toMatch(/\(see id\)/);
    expect(refusal(withJson(envelope({ ...deck(), id: 'h-1' })))).toMatch(/\(see id\)/);
    expect(refusal(withJson(envelope({ ...caseJob(), id: 'd-1' })))).toMatch(/\(see id\)/);
    expect(refusal(withJson(envelope({ ...spotJob(), id: 'c-1' })))).toMatch(/\(see id\)/);
  });

  it('refuses a card id the cards Stage would not make, which the deck pages write as HTML', () => {
    const card = (id: string) => ({ ...deck(), cards: [[{ id, title: 'The first step', lines: ['- needs {{B6}}'], figures: [] }]] });
    expect(refusal(withJson(envelope(card('H-C1"><img src=x onerror=alert(1)>'))))).toMatch(/\(see cards\)/);
    expect(unpackJob(packJob(card('H-C12'), stored(deck()))).job).toEqual(card('H-C12'));
  });

  it('keeps a saved Job whose Drive link the Publish form took but is not a web link, without that link', () => {
    const published = { url: 'https://tutor-ploy.github.io/heme-handouts/heme-handout.html', drive: 'https:/drive.google.com/drive/folders/abc', at };
    expect(HandoutJob.parse({ ...handout(), published }).published).toEqual({ url: published.url, drive: undefined, at });
  });

  it('never reads an entry the Job does not name, whatever its name or size', () => {
    const entries = unzipSync(good());
    const hostile = Object.fromEntries(['../evil.txt', '/etc/passwd', 'files/../../x', 'files/full/h-1/9'].map((name) => [name, strToU8('x')]));
    const zip = declareSize(zipSync({ ...entries, ...hostile }, { level: 0 }), '../evil.txt', 2 ** 31);
    const { job, files } = unpackJob(zip);
    expect(job).toEqual(handout());
    expect([...files.keys()]).toEqual(fileKeys(handout()));
  });
});

describe('the ZIP file name', () => {
  it('is the Job’s course and topic', () => {
    expect(zipName(handout())).toBe('hematology-year-2-heme-metabolism.knowsis.zip');
    expect(zipName(deck())).toBe('cvs-i-deck.knowsis.zip');
    expect(zipName(lecture())).toBe('cvs-ep-1.knowsis.zip');
    expect(zipName(caseJob())).toBe('cvs-i-case-4-acute-limb-ischemia.knowsis.zip');
    expect(zipName(spotJob())).toBe('ns-i-mock-spot-82.knowsis.zip');
  });
});

describe("a block's past papers, stored once under the first Job that read them", () => {
  const spotKey = { id: 'p9', name: 'AC79 spot test key.pdf', path: '', year: 'AC79', kind: 'key' as const, pages: [{ page: 4, text: '' }], stations: [{ page: 4, items: [{ number: '1', stem: 'Identify A', options: ['X', 'Y'], answer: 'A' }] }] };
  const later = (): HandoutJob => ({
    ...newHandoutJob('h-2', { id: 'h-2', name: 'anemia.pdf', pageCount: 2, pages: pages(2) }, { papers: [...papers, spotKey], papersAt: 'h-1', now: new Date(at) }),
  });

  it('names the lecture pages by the Job and the paper pages by the Job that holds them', () => {
    expect(fileKeys(later())).toEqual([
      'pdf:h-2', 'full:h-2:1', 'view:h-2:1', 'full:h-2:2', 'view:h-2:2',
      'paper:h-1:p1:1', 'paper:h-1:p1:2', 'paper:h-1:p2:1', 'paper:h-1:p9:4', 'spot:h-1:p9:4',
    ]);
    expect(pictures(later()).map(([, key]) => key).slice(-1)).toEqual(['spot:h-1:p9:4']);
    // A Job that holds its own, as every Job did before, is named as it was.
    expect(fileKeys(handout()).slice(-1)).toEqual(['paper:h-1:p2:1']);
  });

  it('imports a ZIP that names another Job as the holder as a Job that holds its own papers', () => {
    const own = { ...later(), papersAt: undefined };
    const zip = zipSync({ 'job.json': strToU8(JSON.stringify({ format: 'synapse-job', version: 1, job: later() })), ...Object.fromEntries([...stored(own)].map(([key, bytes]) => [`files/${key.replaceAll(':', '/')}`, bytes])) }, { level: 0 });
    const back = unpackJob(zip);
    expect((back.job as HandoutJob).papersAt).toBeUndefined();
    expect([...back.files.keys()]).toEqual(fileKeys(own));
    expect([...back.files.keys()].some((key) => key.includes(':h-1:'))).toBe(false);
  });
});
