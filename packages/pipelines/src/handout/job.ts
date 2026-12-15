import type { Answer, Gateway } from '@knowsis/ai';
import { ModelChoice, describeChoice, familyOf } from '@knowsis/ai/catalog';
import { JobEvent, SpecialtyProfile } from '@knowsis/core';
import { type AnkiDeck, type QuestionBank, ankiDeck, questionBank, renderHandout } from '@knowsis/engines';
import { CheckedVerdict, type ClaimGroup, doseFlag, noOtherFamily, verdictFlag, verifyClaims } from '@knowsis/factcheck';
import { type Measure, toHandoutDoc, topicAtPage } from './build.ts';
import { handoutClaims, issueFlag } from './claims.ts';
import { type DramaRow, hookCandidates, pickHooks } from './hooks.ts';
import { JOINS_FACTS } from '../one-fact.ts';
import { readNumbering } from './numbering.ts';
import { TopicPage, checkTopicPage, shortenTopicPage, writeSummaries, writeTopicPage } from './pages.ts';
import { PaperFile, PaperReport, buildPool, capPerTopic, readPaper, topicOutline } from './papers.ts';
import { planTopics } from './plan.ts';
import { HandoutJob, Issue, type RunStage, type Stage, nextStage } from './schema.ts';
import { LectureSource } from './source.ts';
import { type Halt, halting } from '../halt.ts';
import { timeStage } from '../spent.ts';
import { isMock, placeStations, splitStations, spotLabel, stationId } from './spots.ts';

// The Job's schema and what it waits for are in schema.ts, which a list of Jobs imports without this Stage code.
export * from './schema.ts';

export interface HandoutDeps extends Halt {
  gateway: Gateway;
  pdf: () => Promise<Uint8Array>;
  /** A lecture page as JPEG: 'view' (1024 px) for reading numbers and planning, 'full' (1600 px) for writing. */
  image: (page: number, size?: 'view' | 'full') => Promise<Uint8Array>;
  save: (job: HandoutJob) => Promise<void>;
  dramas?: DramaRow[];
  /** Lays the rendered handout out in a real browser and reports overflow and render errors. */
  measure?: (html: string) => Promise<Measure>;
  /** A page of an uploaded past-paper file as JPEG, for keys and scanned papers. */
  paperImage?: (file: string, page: number) => Promise<Uint8Array>;
  imageUrl?: PictureUrl;
  /** Progress inside a long Stage, for the screen; a note with no fraction, such as a move to another model, keeps the bar. */
  progress?: (text: string, fraction?: number) => void;
  now?: () => Date;
}

/** The address of a picture the handout shows: a lecture page by its number, or a spot station by its id. */
export type PictureUrl = (name: number | string) => string | undefined;

/** The handout's Claims, from the Job's current page data. */
export const jobClaims = (job: HandoutJob) =>
  job.plan
    ? handoutClaims({ sourceId: job.source.id, plan: job.plan, pages: job.pages, summaries: job.summaries, pool: job.pool, hooks: job.hooks, profile: job.profile })
    : [];

export function newHandoutJob(
  id: string,
  source: LectureSource,
  options: { subject?: string; profile?: SpecialtyProfile; now?: Date; papers?: PaperFile[]; batch?: string; papersAt?: string } = {},
): HandoutJob {
  const title = source.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || 'Lecture';
  const createdAt = (options.now ?? new Date()).toISOString();
  return HandoutJob.parse({ id, kind: 'handout', title, createdAt, subject: options.subject, batch: options.batch, papersAt: options.papersAt, profile: options.profile, source, papers: options.papers ?? [], done: [] });
}

const named = (choice: ModelChoice) => `${choice.provider}:${choice.model}`;

/**
 * Turns gateway Answers into log lines, so the Job shows every model that answered, every fallback and what each cost.
 * Each model a request left for another of the Role's Connection is a fallback line with what its asks cost, `from` the
 * Role's own model; so is the call line of a model that answered in its place. A writer's Answers name the `unit` they
 * became, such as "t2", so the fact-check knows who wrote it.
 */
export function logAnswers(stage: Stage, answers: Answer<unknown>[], now: Date, unit?: string): JobEvent[] {
  return answers.flatMap((answer) => {
    const at = now.toISOString();
    const model = named(answer.model);
    const event = (kind: JobEvent['kind'], message: string, more: Partial<JobEvent> = {}): JobEvent => ({ at, stage, kind, message, model, ...more, ...(unit ? { unit } : {}) });
    const own = answer.moved && { from: named(answer.moved.own), role: answer.moved.role };
    const moves = (answer.moved?.left ?? []).map((m) => event('fallback', m.note, { ...own, model: named(m.from), ...(m.usage ? { tokens: m.usage } : {}) }));
    const call = event('call', `${describeChoice(answer.model)} answered`, { tokens: answer.usage, ...(own && !answer.fellBack && own.from !== model ? own : {}) });
    if (!answer.fellBack) return [...moves, call];
    const why = answer.fellBack.by === 'provider' ? 'the provider retried it on' : 'Knowsis retried it on';
    return [...moves, event('fallback', `${describeChoice(answer.fellBack.from)} declined; ${why} ${describeChoice(answer.model)}.`), call];
  });
}

/**
 * The model families that wrote a Claim's units, read from the Job's log, when a fallback wrote any of them; undefined
 * when only the Roles' own models did. A model that answered in place of the Role's own (`from`) is such a fallback only
 * when its family is another. A Claim names its own unit and every unit its text was written from, so a summary
 * names the pages it condensed. The fact-check asks a verifier of none of these families (ADR 0004).
 * Every answer outside the fact-check names its unit, so one that names none was logged before units existed and may
 * have written any unit.
 */
export function fallbackWriters(log: JobEvent[]): (units: readonly string[]) => string[] | undefined {
  const writes = log.filter((e) => e.stage !== 'factcheck');
  const another = (e: JobEvent) => (e.kind === 'fallback' && !e.from) || (e.kind === 'call' && !!e.from && !!e.model && familyNamed(e.from) !== familyNamed(e.model));
  return (units) => {
    const wrote = writes.filter((e) => e.unit === undefined || units.includes(e.unit));
    if (!wrote.some(another)) return undefined;
    return [...new Set(wrote.flatMap((e) => (e.kind === 'call' && e.model ? [familyNamed(e.model) ?? 'unknown'] : [])))];
  };
}

/** The family of a model as a Job names it, such as "google:gemini-4-carbon"; undefined when it names no model. */
const familyNamed = (named: string) => {
  const at = named.indexOf(':');
  const choice = ModelChoice.safeParse({ provider: named.slice(0, at), model: named.slice(at + 1) });
  return choice.success ? familyOf(choice.data) : undefined;
};

/**
 * Whether a Verdict an earlier run made stands on a Claim no model of `families` may check. Older code let any family
 * check what a fallback wrote, so a Verdict by those families, or by a model the Job cannot name, does not; nor a
 * stand-in for a Claim no model of another family could check.
 */
export function stillStands(verdict: CheckedVerdict, families: readonly string[] | undefined): boolean {
  const family = familyNamed(verdict.model);
  return !noOtherFamily(verdict) && (!families?.length || (family !== undefined && !families.includes(family)));
}

const withIssues = (job: HandoutJob, stage: Stage, issues: Issue[]): HandoutJob => ({
  ...job,
  issues: [...job.issues.filter((i) => i.stage !== stage), ...issues],
});

const docInput = (job: HandoutJob) => ({
  pool: job.pool,
  spots: job.spots,
  spotReview: job.spotReview,
  title: job.title,
  subject: job.subject,
  source: job.source,
  numbering: job.numbering!,
  plan: job.plan!,
  pages: job.pages,
  summaries: job.summaries,
  hooks: job.hooks,
  published: job.published,
});

/** The rendered handout of a Job whose pages are written. */
export function handoutHtml(job: HandoutJob, image?: PictureUrl, study?: { css: string; js: string }): string {
  return renderHandout(toHandoutDoc(docInput(job)), { profile: job.profile, ...(image ? { image, station: image } : {}), ...(study ? { study } : {}) });
}

/** The handout as an Anki deck in the Anki prompt's card format; with images, each back ends with its slides. */
export const handoutAnki = (job: HandoutJob, options: { images?: boolean } = {}): AnkiDeck => ankiDeck(toHandoutDoc(docInput(job)), options);

/** The handout's Items as the question-bank sheet the Anatomy Zombie Quiz loads. */
export const handoutQuestionBank = (job: HandoutJob): QuestionBank => questionBank(toHandoutDoc(docInput(job)));

/**
 * Moves each station that makes its topic's page lay out tighter than `bare` (the page with no station) to the Spot
 * review pages, the least asked first, until every page prints as it would without stations.
 */
async function settleStations(job: HandoutJob, bare: Measure, deps: HandoutDeps): Promise<HandoutJob> {
  let current: HandoutJob = { ...job, spotReview: [] };
  while (current.spots.length) {
    const measure = await deps.measure!(handoutHtml(current, deps.imageUrl));
    const { onTopic } = splitStations(current.spots, current.pool, current.spotReview);
    const squeezed = (measure.fit ?? []).flatMap((fit, index) => (fit === bare.fit?.[index] && !measure.overflow.includes(index) ? [] : [topicAtPage(current, index)]));
    const moved = squeezed.flatMap((topic) => onTopic.findLast((s) => s.topic === (topic ?? -1) + 1) ?? []);
    if (!moved.length) {
      // The pages after the handout's own are the Spot review pages.
      const long = measure.overflow.filter((index) => index >= (bare.fit?.length ?? Infinity));
      const issues = long.map((index): Issue => ({ stage: 'build', message: `Handout page ${index + 1} (Spot review) is too long for one A4 page.` }));
      return { ...current, issues: [...current.issues, ...issues] };
    }
    current = { ...current, spotReview: [...current.spotReview, ...moved.map((s) => stationId(s.file, s.page))] };
  }
  return current;
}

type Runner = (job: HandoutJob, deps: HandoutDeps) => Promise<HandoutJob>;
const clock = (deps: HandoutDeps) => deps.now?.() ?? new Date();

const RUNNERS: Partial<Record<RunStage, Runner>> = {
  async inventory(job, deps) {
    const { numbering, answers } = await readNumbering(deps.gateway, job.source, (p) => deps.image(p, 'view'));
    return { ...job, numbering, log: [...job.log, ...logAnswers('inventory', answers, clock(deps), 'numbers')] };
  },

  async plan(job, deps) {
    if (!job.numbering) throw new Error('The topic plan needs the numbering from Stage 0.');
    const { plan, problems, answers } = await planTopics(deps.gateway, {
      source: job.source,
      numbering: job.numbering,
      pdf: await deps.pdf(),
      image: (p) => deps.image(p, 'view'),
    });
    const next = { ...job, plan, pages: plan.topics.map(() => null), log: [...job.log, ...logAnswers('plan', answers, clock(deps), 'plan')] };
    return withIssues(next, 'plan', problems.map((message) => ({ stage: 'plan' as const, message })));
  },

  async papers(job, deps) {
    const { plan } = job;
    if (!plan) throw new Error('The past-paper pool needs the topic plan from Stage 1.');
    const report: PaperReport = { read: [], skipped: [], dropped: [], merged: 0 };
    const read: Array<{ file: PaperFile; items: Awaited<ReturnType<typeof readPaper>>['kept'] }> = [];
    let log = job.log;
    const spotKeys: PaperFile[] = [];
    for (const file of job.papers) {
      if (!file.pages.length) {
        report.skipped.push({ file: file.name, reason: 'Not a PDF or a photo.' });
        continue;
      }
      const spot = Boolean(file.stations?.length);
      if (!spot && isMock(file)) {
        report.skipped.push({ file: file.name, reason: 'A mock test, which is no past exam, with no typed station to read.' });
        continue;
      }
      if (!(spot ? spotLabel(file) : file.year)) {
        report.skipped.push({ file: file.name, reason: 'No class year in its name or folder (the AC drive uses MDCU72 or AC72).' });
        continue;
      }
      if (spot) {
        spotKeys.push(file);
        continue;
      }
      if (!file.pages.some((p) => p.text.trim()) && !deps.paperImage) {
        report.skipped.push({ file: file.name, reason: 'No text layer and no page images to read.' });
        continue;
      }
      const { kept, dropped, answers } = await readPaper(deps.gateway, {
        file,
        outline: topicOutline(plan.topics, job.source),
        topicCount: plan.topics.length,
        image: (page) => (deps.paperImage ? deps.paperImage(file.id, page) : Promise.resolve(new Uint8Array())),
      });
      read.push({ file, items: kept });
      report.read.push({ file: file.name, year: file.year, kind: file.kind, kept: kept.length });
      report.dropped.push(...dropped.map((d) => ({ file: file.name, number: d.number, reason: d.reason })));
      log = [...log, ...logAnswers('papers', answers, clock(deps), 'papers')];
    }
    const { pool, merged } = buildPool(read);
    const { kept, excluded } = capPerTopic(pool);
    const spots = await placeStations(deps.gateway, { files: spotKeys, outline: topicOutline(plan.topics, job.source), topicCount: plan.topics.length });
    report.read.push(...spotKeys.map((file) => ({ file: file.name, year: spotLabel(file), kind: file.kind, kept: spots.placed.filter((s) => s.file === file.id).length })));
    report.dropped.push(...spots.dropped);
    log = [...log, ...logAnswers('papers', spots.answers, clock(deps), 'spots')];
    report.merged = merged + spots.merged;
    report.dropped.push(
      ...excluded.map((item) => ({
        file: item.sources[0]!.file,
        number: item.sources[0]!.number,
        reason: `Topic ${item.topic} already has four items; kept those asked in more years and the newest.`,
      })),
    );
    return { ...job, pool: kept, spots: spots.placed, paperReport: report, log };
  },

  async pages(job, deps) {
    const { plan, numbering } = job;
    if (!plan || !numbering) throw new Error('Pages need the topic plan from Stage 1.');
    let current = job;
    for (let index = 0; index < plan.topics.length; index++) {
      if (current.pages[index]) continue;
      const { page, problems, answers } = await writeTopicPage(deps.gateway, {
        source: job.source,
        numbering,
        topics: plan.topics,
        index,
        image: (p) => deps.image(p, 'full'),
        items: job.pool.filter((item) => item.topic === index + 1),
      });
      const pages = [...current.pages];
      pages[index] = page;
      current = {
        ...current,
        pages,
        issues: [
          ...current.issues.filter((i) => !(i.stage === 'pages' && i.topic === index + 1)),
          ...problems.map((message) => ({ stage: 'pages' as const, topic: index + 1, message })),
        ],
        log: [...current.log, ...logAnswers('pages', answers, clock(deps), `t${index + 1}`)],
      };
      await deps.save(current);
    }
    // An answer the writer could not settle is a Flag for the person, never a silent guess.
    const uncertain = current.pages.flatMap((page, i) =>
      (page?.acKey ?? [])
        .filter((k) => k.basis === 'uncertain')
        .map((k) => ({
          id: `flag-answer-${k.id}`,
          origin: 'rule' as const,
          severity: 'medium' as const,
          kind: 'answer-uncertain' as const,
          message: `Topic ${i + 1}: the answer to AC item ${k.id} could not be settled from a key, the lecture or a textbook.`,
          claimId: `t${i + 1}.ac.${k.id}`,
        })),
    );
    current = { ...current, flags: [...current.flags.filter((f) => f.kind !== 'answer-uncertain'), ...uncertain] };
    const written = current.pages.flatMap((p) => (p ? [p] : []));
    if (current.summaries.length === 0) {
      const { summaries, problems, answers } = await writeSummaries(deps.gateway, { topics: plan.topics, pages: written });
      current = { ...current, summaries, issues: [...current.issues, ...problems.map((message) => ({ stage: 'pages' as const, message: `Summary pages: ${message}` }))], log: [...current.log, ...logAnswers('pages', answers, clock(deps), 'sum')] };
      await deps.save(current);
    }
    if (job.profile.hooks && deps.dramas?.length && current.hooks.length === 0) {
      const texts = plan.topics.map((t, i) => {
        const slides = job.source.pages.filter((p) => p.page >= t.from && p.page <= t.to).map((p) => p.text);
        const bullets = current.pages[i]?.sections.flatMap((s) => [s.heading, ...s.bullets.map((b) => b.text)]) ?? [];
        return [t.title, ...slides, ...bullets].join(' ').replace(/\[\[|\]\]|[⟨⟩{}]/g, '');
      });
      const candidates = hookCandidates(deps.dramas, texts);
      const { hooks, answers } = await pickHooks(deps.gateway, { titles: plan.topics.map((t) => t.title), candidates });
      current = { ...current, hooks, log: [...current.log, ...logAnswers('pages', answers, clock(deps), 'hook')] };
    }
    return current;
  },

  async build(job, deps) {
    if (!deps.measure) throw new Error('Build and check needs a browser to lay the pages out.');
    let current = job;
    const notes: string[] = [];
    for (let round = 0; ; round++) {
      // Stations never squeeze a page, so its own content is fitted first, without them.
      const measure = await deps.measure(handoutHtml({ ...current, spots: [] }, deps.imageUrl));
      const pages = [...current.pages];
      for (const index of measure.diagramErrors) {
        const topic = topicAtPage(current, index);
        if (topic !== undefined && pages[topic]?.diagram) {
          pages[topic] = { ...pages[topic]!, diagram: null };
          notes.push(`Topic ${topic + 1}: the diagram did not render, so it was left out.`);
        }
      }
      const long = measure.overflow.map((index) => ({ index, topic: topicAtPage(current, index) }));
      const fixable = long.filter((l): l is { index: number; topic: number } => l.topic !== undefined && Boolean(pages[l.topic]));
      if ((fixable.length === 0 && pages.every((p, i) => p === current.pages[i])) || round === 2) {
        const issues: Issue[] = long.map(({ index, topic }) => ({
          stage: 'build' as const,
          ...(topic !== undefined ? { topic: topic + 1 } : {}),
          message: topic !== undefined ? `Topic ${topic + 1} is still too long for one A4 page.` : `Handout page ${index + 1} is too long for one A4 page.`,
        }));
        if (measure.mathError) issues.push({ stage: 'build', message: `An equation did not render: ${measure.mathError}` });
        const at = clock(deps).toISOString();
        const log = [...current.log, ...notes.map((message): JobEvent => ({ at, stage: 'build', kind: 'note', message }))];
        return settleStations(withIssues({ ...current, pages, log }, 'build', issues), measure, deps);
      }
      const calls: JobEvent[] = [];
      for (const { topic } of fixable) {
        const answer = await shortenTopicPage(deps.gateway, pages[topic]!, current.plan!.topics[topic]!);
        calls.push(...logAnswers('build', [answer], clock(deps), `t${topic + 1}`));
        // A shortened page that newly breaks a citation rule or newly joins facts with " · " is worse than a long one:
        // keep the long one. A citation problem or dotted text the long page already has does not count against the
        // shorter page, as many times as the long page has it. Dotted text is told by the words its problem quotes (the
        // first 80 characters) and its fix hint, so rewording the bullet or stem it hangs on changes nothing.
        const items = current.pool.filter((item) => item.topic === topic + 1);
        const worse = (page: TopicPage) =>
          checkTopicPage(page, current.plan!.topics[topic]!, items)
            .filter((p) => p.includes('cites PDF page') || p.includes(JOINS_FACTS))
            .map((p) => (p.includes(JOINS_FACTS) ? p.slice(p.indexOf(JOINS_FACTS)) : p));
        const had = worse(pages[topic]!);
        const now = worse(answer.data);
        const count = (list: string[], p: string) => list.filter((q) => q === p).length;
        if (now.every((p) => count(now, p) <= count(had, p))) {
          pages[topic] = answer.data;
          notes.push(`Topic ${topic + 1} ran long; the writer shortened it.`);
        }
      }
      current = { ...current, pages, log: [...current.log, ...calls] };
      await deps.save(current);
    }
  },
};

// Each finished request is saved at once, so a retry after a failure sends only the Claims that have no Verdict yet; a
// Verdict that no longer stands counts as none.
RUNNERS.factcheck = async (job, deps) => {
  const { plan } = job;
  if (!plan) throw new Error('The fact-check needs written pages.');
  const claims = jobClaims(job);
  // Each Claim's own unit and those its writer read: every writer reads the plan, a topic's page its past-paper items,
  // and the summary every page.
  const topic = (n: number) => [`t${n}`, ...(job.pool.some((i) => i.topic === n) ? ['papers'] : [])];
  const unitsOf = ({ kind, topic: n }: (typeof claims)[number]) =>
    ['plan', ...(kind === 'hook' ? ['hook'] : kind === 'summary' ? ['sum', ...plan.topics.flatMap((_, t) => topic(t + 1))] : topic(n!))];
  const units = new Map(claims.map((c) => [c.claim.id, unitsOf(c)]));
  const writers = fallbackWriters(job.log);
  const kept = job.verdicts.filter((v) => units.has(v.claimId) && stillStands(v, writers(units.get(v.claimId)!)));
  const todo = claims.filter((c) => !kept.some((v) => v.claimId === c.claim.id));
  const evidence = async (pages: number[]) =>
    Promise.all(pages.map(async (page) => ({ page, text: job.source.pages[page - 1]?.text ?? '', image: await deps.image(page, 'view') })));
  const cited = (c: (typeof claims)[number]) => c.claim.citations.flatMap((x) => (x.locator.kind === 'page' ? [x.locator.page] : []));
  const groups: ClaimGroup[] = [];
  for (const [t, topic] of plan.topics.entries()) {
    const mine = todo.filter((c) => c.topic === t + 1 && (c.kind === 'bullet' || c.kind === 'answer') && !c.claim.outsideKnowledge);
    if (mine.length) groups.push({ claims: mine.map((c) => c.claim), pages: await evidence(Array.from({ length: topic.to - topic.from + 1 }, (_, i) => topic.from + i)) });
  }
  for (const n of [...new Set(todo.filter((c) => c.kind === 'summary').map((c) => c.summary!))]) {
    const mine = todo.filter((c) => c.kind === 'summary' && c.summary === n);
    const pages = [...new Set(mine.flatMap(cited))].filter((p) => p >= 1 && p <= job.source.pageCount).sort((a, b) => a - b);
    groups.push({ claims: mine.map((c) => c.claim), pages: await evidence(pages) });
  }
  for (const hook of todo.filter((c) => c.kind === 'hook')) groups.push({ claims: [hook.claim], pages: [], text: hook.evidence! });
  const outside = todo.filter((c) => c.claim.outsideKnowledge).map((c) => c.claim);
  const fresh: CheckedVerdict[] = [];
  const paid: Answer<unknown>[] = [];
  const checked = (): HandoutJob => ({ ...job, verdicts: [...kept, ...fresh], log: [...job.log, ...logAnswers('factcheck', paid, clock(deps))] });
  await verifyClaims(deps.gateway, { groups, outside, avoid: (claim) => writers(units.get(claim.id)!) }, async (done, total, finished) => {
    fresh.push(...finished.verdicts);
    paid.push(...finished.answers);
    await deps.save(checked());
    deps.progress?.(`Checking claims: part ${done} of ${total}`, done / total);
  });
  const byId = new Map(claims.map((c) => [c.claim.id, c]));
  const flags = [
    ...job.flags.filter((f) => f.kind === 'answer-uncertain'),
    ...job.issues.map(issueFlag),
    ...claims.flatMap((c) => doseFlag(c.claim, c.label) ?? []),
    ...[...kept, ...fresh].flatMap((v) => {
      const c = byId.get(v.claimId)!;
      return verdictFlag(v, c.claim, c.label) ?? [];
    }),
  ];
  return { ...checked(), flags };
};

/**
 * Runs the Job's remaining Stages in order and saves after each one, so a closed tab resumes at the next Stage.
 * Stops after `until` when given.
 */
export async function runHandout(job: HandoutJob, given: HandoutDeps, until?: Stage): Promise<HandoutJob> {
  const deps = halting(given);
  let current = job;
  for (let stage = nextStage(current); stage; stage = nextStage(current)) {
    current = { ...(await timeStage(current, stage, deps, (d) => RUNNERS[stage]!(current, d))), done: [...current.done, stage] };
    await deps.save(current);
    if (stage === until) break;
  }
  return current;
}
