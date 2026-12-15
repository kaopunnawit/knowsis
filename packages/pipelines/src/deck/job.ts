import type { Gateway } from '@knowsis/ai';
import { type DeckDoc, type DeckFigure, type DeckItem, deckPdfFile } from '@knowsis/engines';
import { logAnswers } from '../handout/job.ts';
import { bareAnswer } from '../handout/pages.ts';
import { PaperFile, PaperReport, PoolItem, buildPool, readPaper } from '../handout/papers.ts';
import { LectureSource } from '../handout/source.ts';
import { type Halt, halting } from '../halt.ts';
import { timeStage } from '../spent.ts';
import { type ConceptCard, writeCards } from './cards.ts';
import { deckUnit, factcheckDeck } from './factcheck.ts';
import { toDeckDocFlow } from './flow.ts';
import { planSections } from './plan.ts';
import { type LayerQuestion, planVideos, writeLayers } from './layers.ts';
import { allCards, sectionQuestions } from './order.ts';
import { DeckAnswer, answerQuestions } from './questions.ts';
import { DECK_STAGES, DeckJob, type DeckStage } from './schema.ts';

// The Job's schema is in schema.ts, which a list of Jobs imports without this Stage code.
export * from './schema.ts';

export interface DeckDeps extends Halt {
  gateway: Gateway;
  pdf: (sourceId: string) => Promise<Uint8Array>;
  /** A page as JPEG: 'view' (1024 px) for planning, 'full' (1600 px) for writing cards. */
  image: (sourceId: string, page: number, size?: 'view' | 'full') => Promise<Uint8Array>;
  save: (job: DeckJob) => Promise<void>;
  /** A page of an uploaded past paper or key as JPEG, for keys and scans. */
  paperImage?: (fileId: string, page: number) => Promise<Uint8Array>;
  progress?: (text: string, fraction?: number) => void;
  now?: () => Date;
}

export function newDeckJob(id: string, sources: LectureSource[], input: { course: string; brand: string; papers?: PaperFile[]; now?: Date }): DeckJob {
  return DeckJob.parse({ id, kind: 'deck', createdAt: (input.now ?? new Date()).toISOString(), course: input.course, brand: input.brand, sources, papers: input.papers ?? [], done: [] });
}

const cardText = (card: ConceptCard) => `${card.title}: ${card.lines.join(' ')}`.replace(/\{\{|\}\}/g, '').slice(0, 400);

type Runner = (job: DeckJob, deps: DeckDeps) => Promise<DeckJob>;
const clock = (deps: DeckDeps) => deps.now?.() ?? new Date();
const issuesFor = (job: DeckJob, stage: DeckStage, section: string | undefined, messages: string[]) => [
  ...job.issues.filter((i) => !(i.stage === stage && i.section === section)),
  ...messages.map((message) => ({ stage, ...(section ? { section } : {}), message })),
];

const RUNNERS: Record<DeckStage, Runner> = {
  async plan(job, deps) {
    const { plan, problems, answers } = await planSections(deps.gateway, { sources: job.sources, pdf: deps.pdf, image: (s, p) => deps.image(s, p, 'view') });
    const next = { ...job, plan, cards: plan.sections.map(() => null), log: [...job.log, ...logAnswers('plan', answers, clock(deps), deckUnit('plan')).map((e) => ({ ...e, stage: 'plan' }))] };
    return { ...next, issues: issuesFor(next, 'plan', undefined, problems) };
  },
  async cards(job, deps) {
    if (!job.plan) throw new Error('Concept cards need the section plan.');
    let current = job;
    for (const [i, section] of job.plan.sections.entries()) {
      if (current.cards[i]) continue;
      deps.progress?.(`Writing the cards of section ${section.id}, ${i + 1} of ${job.plan.sections.length}`, i / job.plan.sections.length);
      const source = job.sources.find((s) => s.id === section.source)!;
      const { cards, flows, problems, answers } = await writeCards(deps.gateway, { section, source, image: (p) => deps.image(source.id, p, 'full'), deck: current });
      const all = [...current.cards];
      all[i] = cards;
      const nextFlows = flows.length ? [...(current.flows ?? []), ...flows] : current.flows;
      current = {
        ...current,
        cards: all,
        ...(nextFlows ? { flows: nextFlows } : {}),
        issues: issuesFor(current, 'cards', section.id, problems),
        log: [...current.log, ...logAnswers('pages', answers, clock(deps), deckUnit('cards', section.id)).map((e) => ({ ...e, stage: 'cards' }))],
      };
      await deps.save(current);
    }
    return current;
  },
  async papers(job, deps) {
    const cards = allCards(job);
    const outline = cards.map(({ card }, i) => `${i + 1}. ${card.id} ${cardText(card)}`).join('\n');
    const report: PaperReport = { read: [], skipped: [], dropped: [], merged: 0 };
    const read: Array<{ file: PaperFile; items: Awaited<ReturnType<typeof readPaper>>['kept'] }> = [];
    let log = job.log;
    for (const file of job.papers) {
      if (!file.pages.length) {
        report.skipped.push({ file: file.name, reason: 'Not a PDF or a photo.' });
        continue;
      }
      if (!file.year) {
        report.skipped.push({ file: file.name, reason: 'No class year in its name or folder (the AC drive uses MDCU72 or AC72).' });
        continue;
      }
      if (!file.pages.some((p) => p.text.trim()) && !deps.paperImage) {
        report.skipped.push({ file: file.name, reason: 'No text layer and no page images to read.' });
        continue;
      }
      deps.progress?.(`Reading ${file.name}`, read.length / job.papers.length);
      const { kept, dropped, answers } = await readPaper(deps.gateway, {
        file,
        outline,
        topicCount: cards.length,
        task: 'deck.papers',
        image: (page) => (deps.paperImage ? deps.paperImage(file.id, page) : Promise.resolve(new Uint8Array())),
      });
      read.push({ file, items: kept });
      report.read.push({ file: file.name, year: file.year, kind: file.kind, kept: kept.length });
      report.dropped.push(...dropped.map((d) => ({ file: file.name, number: d.number, reason: d.reason })));
      log = [...log, ...logAnswers('papers', answers, clock(deps), deckUnit('papers')).map((e) => ({ ...e, stage: 'papers' }))];
    }
    // A section's cards share its slides, so a paper and its key may place one item on neighbouring cards.
    const { pool, merged } = buildPool(read, (a, b) => cards[a - 1]?.section === cards[b - 1]?.section);
    return { ...job, pool, paperReport: { ...report, merged }, answers: (job.plan?.sections ?? []).map(() => null), log };
  },
  async answers(job, deps) {
    if (!job.plan) throw new Error('Answers need the section plan.');
    const cards = allCards(job);
    let current = job;
    for (const [i, section] of job.plan.sections.entries()) {
      if (current.answers[i]) continue;
      const items = job.pool.filter((item) => cards[item.topic - 1]?.section === i);
      let answers: DeckAnswer[] = [];
      let problems: string[] = [];
      if (items.length) {
        deps.progress?.(`Answering the past papers of section ${section.id}`, i / job.plan.sections.length);
        const source = job.sources.find((s) => s.id === section.source)!;
        const result = await answerQuestions(deps.gateway, { section, source, items, cardOf: (item) => cards[item.topic - 1]?.card, image: (p) => deps.image(source.id, p, 'full') });
        ({ answers, problems } = result);
        current = { ...current, log: [...current.log, ...logAnswers('pages', result.replies, clock(deps), deckUnit('answers', section.id)).map((e) => ({ ...e, stage: 'answers' }))] };
      }
      const all = [...current.answers];
      all[i] = answers;
      current = { ...current, answers: all, issues: issuesFor(current, 'answers', section.id, problems) };
      await deps.save(current);
    }
    return current;
  },
  async layers(job, deps) {
    if (!job.plan) throw new Error('Layers need the section plan.');
    let current: DeckJob = job.layers.length === job.plan.sections.length ? job : { ...job, layers: job.plan.sections.map(() => null) };
    for (const [i, section] of job.plan.sections.entries()) {
      if (current.layers[i]) continue;
      deps.progress?.(`Writing the Thai and tutor layers of section ${section.id}`, i / job.plan.sections.length);
      const source = job.sources.find((s) => s.id === section.source)!;
      const questions: LayerQuestion[] = sectionQuestions(current, i).map((q) => {
        const uncertain = !q.answer || q.answer.basis === 'uncertain';
        const options = q.item.options ? ` Options: ${q.item.options.map((o, k) => `${'ABCDEFGH'[k]}. ${o}`).join('; ')}.` : '';
        const answer = uncertain ? '' : ` Answer: ${q.answer!.answer}. ${q.answer!.explanation}${q.answer!.recallNote ? ` Recall note: ${q.answer!.recallNote}` : ''}`;
        return { id: q.id, core: q.answer?.core ?? false, uncertain, text: `${q.item.stem}${options}${answer}` };
      });
      const { layers, problems, replies } = await writeLayers(deps.gateway, { section, source, cards: current.cards[i] ?? [], questions, image: (p) => deps.image(source.id, p, 'full') });
      const all = [...current.layers];
      all[i] = layers;
      current = {
        ...current,
        layers: all,
        issues: issuesFor(current, 'layers', section.id, problems),
        log: [...current.log, ...logAnswers('pages', replies, clock(deps), deckUnit('layers', section.id)).map((e) => ({ ...e, stage: 'layers' }))],
      };
      await deps.save(current);
    }
    const summary = job.plan.sections.map((section, i) => ({
      id: section.id,
      short: section.short,
      cards: current.cards[i]?.length ?? 0,
      core: sectionQuestions(current, i).filter((q) => q.answer?.core).length,
    }));
    const { plan, problems, replies } = await planVideos(deps.gateway, summary);
    return {
      ...current,
      videoPlan: plan,
      issues: issuesFor(current, 'layers', undefined, problems),
      log: [...current.log, ...logAnswers('pages', replies, clock(deps), deckUnit('videos')).map((e) => ({ ...e, stage: 'layers' }))],
    };
  },
  factcheck: factcheckDeck,
};

/** A past-paper item as the deck shows it: a multiple-choice question with its key, or an open question; never a guess. */
function question(item: PoolItem, answer: DeckAnswer | undefined, id: string): DeckItem {
  const src = item.years.join(' · ');
  const q = item.gloss ? `${item.stem} (${item.gloss})` : item.stem;
  const core = answer?.core ?? false;
  const letter = answer?.answer.trim() ?? '';
  const at = item.options && /^[A-H]$/.test(letter) ? 'ABCDEFGH'.indexOf(letter) : -1;
  if (item.options && answer && answer.basis !== 'uncertain' && at >= 0 && at < item.options.length) {
    return { t: 'q', id, src, core, q, o: item.options, a: at, ex: answer.explanation, ...(answer.recallNote ? { flag: answer.recallNote } : {}) };
  }
  const options = item.options ? ` ${item.options.map((o, i) => `${'ABCDEFGH'[i]}. ${o}`).join(' · ')}` : '';
  if (!answer || answer.basis === 'uncertain') return { t: 'open', id, src, core, q: `${q}${options}`, ans: `Answer uncertain.${answer?.recallNote ? ` ${answer.recallNote}` : ''}` };
  // The recall note rides in the Engine's flag line, which Thai answer bullets do not replace.
  return { t: 'open', id, src, core, q: `${q}${options}`, ans: `${bareAnswer(answer.answer)}. ${answer.explanation}`, ...(answer.recallNote ? { flag: answer.recallNote } : {}) };
}

export const nextDeckStage = (job: DeckJob) => DECK_STAGES.find((s) => !job.done.includes(s));

/** Runs the remaining Stages in order and saves after each one; stops after `until` when given. */
export async function runDeck(job: DeckJob, given: DeckDeps, until?: DeckStage): Promise<DeckJob> {
  const deps = halting(given);
  let current = job;
  for (let stage = nextDeckStage(current); stage; stage = nextDeckStage(current)) {
    current = { ...(await timeStage(current, stage, deps, (d) => RUNNERS[stage](current, d))), done: [...current.done, stage] };
    await deps.save(current);
    if (stage === until) break;
  }
  return current;
}

/** Where a slide sits on the published site, and in the pages that link to it. */
export const deckImagePath = (sourceId: string, page: number) => `img/${sourceId}-${page}.jpg`;

/** The links of a deck published at `site`: the start card's QR blocks for the deck and its AC-based learning PDF, and both PDFs from the tutor deck. */
function publishedLinks(site: string, course: string): Pick<DeckDoc, 'links' | 'pdfs'> {
  const base = site.endsWith('/') ? site : `${site}/`;
  const ac = deckPdfFile(course, 'ac');
  const at = (file: string) => new URL(file, base).href;
  return {
    links: [
      { href: base, caption: 'Scan to open the interactive deck', label: base.replace(/^https?:\/\//, '').replace(/\/$/, '') },
      { href: at(ac), caption: 'Scan to download AC-based learning (PDF)', label: ac, download: true },
    ],
    pdfs: { acBased: at(ac), tutor: at(deckPdfFile(course, 'tutor')) },
  };
}

/**
 * The deck Engine's document for a Job: each written section with its concept cards, every figure the whole page it
 * names, captioned with its file and page. `image` gives the address of a page image in the browser or the published site.
 */
export function deckDoc(job: DeckJob, image: (sourceId: string, page: number) => string): DeckDoc {
  const plan = job.plan;
  const sections = (plan?.sections ?? []).flatMap((section, i) => {
    const cards = job.cards[i];
    if (!cards) return [];
    const questions = sectionQuestions(job, i);
    const source = job.sources.find((s) => s.id === section.source)!;
    const figure = (f: { page: number; caption: string }): DeckFigure => {
      const landscape = source.pages[f.page - 1]?.landscape ?? true;
      return { src: image(source.id, f.page), width: 1600, height: landscape ? 900 : 2263, caption: f.caption, source: `${source.name}, p.${f.page}` };
    };
    return [{
      id: section.id,
      short: section.short,
      title: section.title,
      kind: section.kind,
      blurb: section.blurb,
      items: cards.flatMap((c, k): DeckItem[] => [
        { t: 'c', id: c.id, title: c.title, src: source.name, figures: c.figures.map(figure), lines: c.lines },
        ...questions.filter((q) => q.card === k).map((q) => question(q.item, q.answer, q.id)),
      ]),
    }];
  });
  const written = (plan?.sections ?? []).flatMap((section, i) => {
    const layers = job.layers[i];
    return layers ? [{ section, layers }] : [];
  });
  const videoOf = (id: string) => job.videoPlan?.videos.find((v) => v.sections.includes(id));
  const thai = {
    sec: Object.fromEntries(written.map(({ section, layers }) => [section.id, { big: layers.big, traps: layers.traps }])),
    concept: Object.fromEntries(written.flatMap(({ layers }) => layers.cards.map((c) => [c.id, c.keyPoints]))),
    explain: Object.fromEntries(written.flatMap(({ layers }) => layers.cards.map((c) => [c.id, c.explain]))),
    question: Object.fromEntries(written.flatMap(({ layers }) => layers.questions.flatMap((q) => (q.bullets.length ? [[q.id, q.bullets]] : [])))),
  };
  const tutor = {
    notes: Object.fromEntries(written.flatMap(({ layers }) => layers.cards.map((c) => [c.id, { b: c.notes.map((n) => n.text), ...(c.diagram ? { d: c.diagram } : {}) }]))),
    plan: (job.videoPlan?.videos ?? []).map((v): [string, string[], string, string] => [v.label, v.sections, v.covers, v.minutes]),
    sec: Object.fromEntries(
      written.map(({ section, layers }) => {
        const video = videoOf(section.id);
        const say = Object.fromEntries([...layers.cards.map((c) => [c.id, c.say]), ...layers.questions.flatMap((q) => (q.say ? [[q.id, q.say]] : []))]);
        return [section.id, { ...(video ? { part: video.label, time: video.minutes } : {}), open: layers.open, u: layers.summary, say }];
      }),
    ),
  };
  return {
    key: `deck-${job.id}`.replace(/[^a-z0-9-]/gi, '-'),
    ...(written.length ? { thai, tutor } : {}),
    brand: job.brand,
    course: job.course,
    title: job.course,
    subtitle: `${job.course} · ${sections.length} topic${sections.length === 1 ? '' : 's'}`,
    sections,
    ...(job.flows?.length ? { flows: job.flows.map((f) => toDeckDocFlow(f, job.sources)) } : {}),
    ...(job.published ? publishedLinks(job.published.url, job.course) : {}),
  };
}
