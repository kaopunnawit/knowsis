import { CASE_STAGES, CaseJob, DECK_STAGES, DeckJob, HandoutJob, LectureJob, SPOT_STAGES, STAGES, SpotJob, stationId, unresolved } from '@knowsis/pipelines/jobs';
import { type Zippable, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { z } from 'zod';

/**
 * A Job of any kind a person can save in this browser. Its id is the one a screen makes, the kind's letter and base-36
 * time (h-mxaj015c), so two kinds never share an id and no id holds the ':' that file keys join on: one Job's ZIP
 * cannot name another Job's files. A deck's card ids are the ones its Stage makes (H-C1): the deck pages write them as HTML.
 */
export const AnyJob = z
  .discriminatedUnion('kind', [HandoutJob, DeckJob, LectureJob, CaseJob, SpotJob])
  .refine((job) => new RegExp(`^${job.kind[0]}-[a-z0-9]+$`).test(job.id), { path: ['id'] })
  .refine((job) => job.kind !== 'deck' || job.cards.every((cards) => (cards ?? []).every((card) => /^[A-Z]-C\d+$/.test(card.id))), { path: ['cards'] });
export type AnyJob = z.infer<typeof AnyJob>;

/**
 * The first field a Stage has not written though it, or a Stage after it, is marked done: of the fields a screen or a
 * later Stage reads without asking. A run marks Stages in order and writes each one's output first, so a Job the Studio
 * made has every one; a job.json edited by hand, or written by another tool, may not. A handout's Flags count as its
 * pages Stage: the Review screen opens any handout that has one and draws it from the plan. Only an import asks
 * (#362): a Job this browser already stores is left as it is.
 */
function unwritten(job: AnyJob): string | undefined {
  const [stages, writes]: [readonly string[], Array<[stage: string, field: string, written: boolean]>] =
    job.kind === 'handout'
      ? [STAGES, [['inventory', 'numbering', Boolean(job.numbering)], ['plan', 'plan', Boolean(job.plan)]]]
      : job.kind === 'case'
        ? [CASE_STAGES, [['plan', 'plan', Boolean(job.plan)], ['flow', 'flow', Boolean(job.flow)]]]
        : job.kind === 'deck'
          ? [DECK_STAGES, [['plan', 'plan', Boolean(job.plan)]]]
          : job.kind === 'spot'
            ? [SPOT_STAGES, [['write', 'written', job.written.length === job.stations.length && job.written.every(Boolean)]]]
            : [[], []];
  const begun = job.kind === 'handout' && job.flags.length ? ['pages'] : [];
  const reached = Math.max(-1, ...[...job.done, ...begun].map((stage) => stages.indexOf(stage)));
  return writes.find(([stage, , written]) => stages.indexOf(stage) <= reached && !written)?.[1];
}

// A Job ZIP holds job.json ({ format, version, job }) and one entry per stored file the Job refers to.
const FORMAT = 'synapse-job';
const VERSION = 1;
const Envelope = z.object({ format: z.literal(FORMAT), version: z.number().int().positive(), job: z.unknown() });

/** fflate always allocates plain ArrayBuffers, which is what a Blob accepts. */
type Bytes = Uint8Array<ArrayBuffer>;

/** What a browser can hold in memory while it zips or unzips: a lecture PDF and every page image of a few lectures. */
export const MAX_BYTES = 1024 * 2 ** 20;
const MAX_JSON = 64 * 2 ** 20;
export const TOO_BIG = 'This ZIP is too large for Knowsis to open in a browser (the limit is 1 GB). Nothing was imported.';
const NOT_KNOWSIS = 'This file is not a ZIP that Knowsis exported. Choose a file made by Export ZIP. Nothing was imported.';

/**
 * The keys of every stored file a Job refers to, as the screens write them when a Job starts: the lecture PDF and the
 * 1600 px and 1024 px image of each page, then each past-paper page and spot station, which a block's first Job holds for
 * the whole block. A lecture Job refers to none, and a
 * spot-test Job keeps no PDF: it reads a handout only as page images, then its stations' pictures.
 */
export function fileKeys(job: AnyJob): string[] {
  if (job.kind === 'lecture') return [];
  const sources =
    job.kind === 'handout' ? [{ at: job.id, source: job.source }] : job.sources.map((source) => ({ at: `${job.id}:${source.id}`, source }));
  const papers = job.kind === 'case' || job.kind === 'spot' ? [] : job.papers;
  // The first Job of a block holds the papers of every Job of it.
  const heldBy = job.kind === 'handout' ? (job.papersAt ?? job.id) : job.id;
  return [
    ...sources.flatMap(({ at, source }) => [...(job.kind === 'spot' ? [] : [`pdf:${at}`]), ...source.pages.flatMap((p) => [`full:${at}:${p.page}`, `view:${at}:${p.page}`])]),
    ...papers.flatMap((file) => [
      ...file.pages.map((p) => `paper:${heldBy}:${file.id}:${p.page}`),
      ...(file.stations ?? []).map((s) => `spot:${heldBy}:${file.id}:${s.page}`),
    ]),
    ...(job.kind === 'spot' ? job.stations.map((s) => `photo:${job.id}:${s.page}`) : []),
  ];
}

/** Every picture a handout can show, and the stored file that holds it: its lecture pages, then its spot stations. */
export const pictures = (job: HandoutJob): Array<[name: number | string, key: string]> => [
  ...job.source.pages.map(({ page }): [number, string] => [page, `full:${job.id}:${page}`]),
  ...job.papers.flatMap((file) => (file.stations ?? []).map(({ page }): [string, string] => [stationId(file.id, page), `spot:${job.papersAt ?? job.id}:${file.id}:${page}`])),
];

/** The type a stored file gets back on import. A past-paper photo keeps its bytes but is labelled JPEG, which nothing reads. */
export const fileType = (key: string) => (key.startsWith('pdf:') ? 'application/pdf' : 'image/jpeg');

const entryName = (key: string) => `files/${key.replaceAll(':', '/')}`;

export const slug = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9ก-๙]+/g, '-').replace(/^-|-$/g, '');

/** The ZIP's file name: the Job's course and topic, as the handout and deck name their own files. */
export function zipName(job: AnyJob): string {
  const [course, topic] =
    job.kind === 'handout'
      ? [job.plan?.lecture?.course, job.plan?.lecture?.title ?? job.title]
      : job.kind === 'deck'
        ? [job.course, 'deck']
        : job.kind === 'case'
          ? [job.course, job.plan?.title ?? 'case']
          : job.kind === 'spot'
            ? [job.course, job.title]
            : [undefined, job.title];
  return `${slug([course, topic].filter(Boolean).join(' ')) || job.kind}.knowsis.zip`;
}

/** The Job and its files as one ZIP. `files` holds the bytes of each key of `fileKeys(job)`; a missing one stops the export. */
export function packJob(job: AnyJob, files: ReadonlyMap<string, Uint8Array>): Bytes {
  const entries: Zippable = { 'job.json': [strToU8(JSON.stringify({ format: FORMAT, version: VERSION, job })), { level: 0 }] };
  for (const key of fileKeys(job)) {
    const bytes = files.get(key);
    if (!bytes) throw new Error(`Part of this Job's files (${key}) is missing from this browser, so it cannot be exported.`);
    entries[entryName(key)] = [bytes, { level: 0 }];
  }
  return zipSync(entries) as Bytes;
}

/**
 * Copies only the entries `wanted` names, and refuses before copying any when one is compressed (Export ZIP stores
 * every entry as is, so nothing is ever inflated) or their sizes pass `limit`. Stored entries that together hold more
 * bytes than the ZIP itself share their bytes, which only a hand-made ZIP does.
 */
function extract(zip: Uint8Array, wanted: (name: string) => boolean, limit: number): Record<string, Uint8Array> {
  let total = 0;
  let refused: string | undefined;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      filter: (entry) => {
        if (refused || !wanted(entry.name)) return false;
        total += entry.size;
        if (entry.compression !== 0 || entry.size !== entry.originalSize || total > zip.length) refused = NOT_KNOWSIS;
        else if (total > limit) refused = TOO_BIG;
        return !refused;
      },
    });
  } catch {
    throw new Error(NOT_KNOWSIS);
  }
  if (refused) throw new Error(refused);
  return entries;
}

/** Far past any text a Job holds (a page's text, a flag, a title); a longer one only freezes the screens that show it. */
const MAX_TEXT = 64 * 1024;
const shortText = (_key: string, value: unknown) => {
  if (typeof value === 'string' && value.length > MAX_TEXT) throw new Error('text too long');
  return value;
};

function parseEnvelope(json: Uint8Array | undefined) {
  try {
    return json ? Envelope.parse(JSON.parse(strFromU8(json), shortText)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads a Job ZIP into a Job and its files, or throws a sentence for the person. The Job is parsed with its own
 * schema and every entry it needs must be there before the caller stores anything. Entry names are only looked up,
 * never used as paths, and entries the Job does not name are never read.
 */
export function unpackJob(zip: Uint8Array): { job: AnyJob; files: Map<string, Bytes> } {
  const envelope = parseEnvelope(extract(zip, (name) => name === 'job.json', MAX_JSON)['job.json']);
  if (!envelope) throw new Error(NOT_KNOWSIS);
  if (envelope.version > VERSION) throw new Error('This ZIP was made by a newer version of Knowsis. Update Knowsis, then import it again. Nothing was imported.');
  const parsed = AnyJob.safeParse(envelope.job);
  // A reference that does not resolve is refused too (#369): a screen or the print would read it without asking.
  const lacks = parsed.success ? (unwritten(parsed.data) ?? unresolved(parsed.data)) : undefined;
  if (!parsed.success || lacks) {
    const where = lacks ?? (parsed.error?.issues[0]?.path.join('.') || 'the Job');
    throw new Error(`This ZIP's job.json is damaged or is not a handout, deck, lecture, case or spot test (see ${where}). Nothing was imported.`);
  }
  // A ZIP holds its own papers, so it cannot name another Job's files.
  const job = parsed.data.kind === 'handout' && parsed.data.papersAt ? { ...parsed.data, papersAt: undefined } : parsed.data;
  const keys = fileKeys(job);
  const names = new Set(keys.map(entryName));
  const found = extract(zip, (name) => names.has(name), MAX_BYTES);
  const missing = keys.filter((key) => !Object.hasOwn(found, entryName(key)));
  if (missing.length) {
    throw new Error(`This ZIP is missing ${missing.length} of the ${keys.length} files its Job needs, such as ${entryName(missing[0]!)}. Nothing was imported.`);
  }
  return { job, files: new Map(keys.map((key) => [key, found[entryName(key)] as Bytes])) };
}
