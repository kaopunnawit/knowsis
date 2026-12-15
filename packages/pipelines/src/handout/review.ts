import { checkPublishGate, type Flag, type Review } from '@knowsis/core';
import { factcheckReport } from '@knowsis/factcheck';
import { type HandoutJob, jobClaims } from './job.ts';
import { bareAnswer, type CheckItem, type TopicPage, type WrittenSection } from './pages.ts';

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A letter, digit or combining mark in any script: what a word is made of. */
const LETTER = /[\p{L}\p{N}\p{M}]/u;

/**
 * Keeps the old text's marked spans (tape targets, blanks, bold, subscripts) on the same occurrence of their word in
 * the new text: the second "NTS" stays the second. A word is the whole run of letters the marked text sits in, however
 * many marks it holds ("P<sub>a</sub>CO<sub>2</sub>"), and counts only where it stands whole; a mark glued to Thai
 * letters on both sides counts the marked text by itself. A mark whose occurrence is gone, or whose own place was not a
 * whole word, is dropped.
 */
export function keepMarks(oldText: string, newText: string, open: string, close: string): string {
  if (newText.includes(open)) return newText;
  const plain = (text: string) => text.replaceAll(open, '').replaceAll(close, '');
  const flat = plain(oldText);
  const marked = oldText.matchAll(new RegExp(`${literal(open)}(.+?)${literal(close)}`, 'gu'));
  const spans = [...marked].flatMap(({ 1: inner = '', index }) => {
    // An empty, nested or unclosed mark swallows the next one's opener: it has no word of its own, so it is dropped.
    if (inner.includes(open)) return [];
    const start = plain(oldText.slice(0, index)).length;
    let from = start;
    let to = start + inner.length;
    while (LETTER.test(flat.charAt(from - 1))) from--;
    while (LETTER.test(flat.charAt(to))) to++;
    const thai = /\p{Script=Thai}$/u.test(flat.slice(from, start)) && /^\p{Script=Thai}/u.test(flat.slice(start + inner.length, to));
    const word = thai ? inner : flat.slice(from, to);
    const places = (text: string) =>
      [...text.matchAll(new RegExp(literal(word), 'gu'))].map((m) => m.index).filter((k) => thai || (!LETTER.test(text.charAt(k - 1)) && !LETTER.test(text.charAt(k + word.length))));
    const at = places(newText)[places(flat).indexOf(thai ? start : from)];
    return at === undefined ? [] : [{ start: at + (thai ? 0 : start - from), inner }];
  });
  return spans.sort((a, b) => b.start - a.start).reduce((text, { start, inner }) => `${text.slice(0, start)}${open}${inner}${close}${text.slice(start + inner.length)}`, newText);
}

export const keepTargets = (oldText: string, newText: string) => keepMarks(oldText, newText, '[[', ']]');

const replaceBullet = (sections: WrittenSection[], s: number, b: number, text: string): WrittenSection[] =>
  sections.map((section, i) =>
    i !== s ? section : { ...section, bullets: section.bullets.map((bullet, j) => (j !== b ? bullet : { ...bullet, text: keepTargets(bullet.text, text), contrast: null })) },
  );

const LETTERS = 'ABCDEFGH';
const TITLE = /(?:^|\s)(?:St|Dr|Mt|Mr|Mrs|Ms|Prof)$/;
/** Abbreviations no answer ends with, so their full stop is the answer's: "e.g. aspirin", "approx. 5 mg". */
const LEAD = /(?:^|\s)(?:e\.g|i\.e|approx|vs)$/;
/** Some shortened words an answer may end with or go on past, as in "Staph. Aureus infection", "Hep. B vaccine" or "MRSA (Staph. Aureus)". */
const SHORT = /(?:^|[\s(])(?:Staph|Strep|Hep|Vit)$/;
/** Some words that take a letter or numeral as a name ("Vitamin K", "CN X"), so the full stop after it ends the answer; one left out only costs a refusal. */
const LETTERED = /(?:^|\s)(?:Vitamin|Vit\.?|Factor|Hepatitis|Hep\.?|Type|CN|Category|Group|Class|Grade|Stage|Protein|Hemophilia|Haemophilia|Influenza) \p{Lu}$/u;

/**
 * What the full stop at `at` does in an open answer. It is part of the answer with no reason after it, after a title
 * ("St.") or a `LEAD`, which no answer ends with, and after a lone capital that opens the answer before a lower-case
 * word, the initial in "E. coli". It may end the answer or be part of it after a dotted abbreviation ("U.S. Food …",
 * "p.o. See …"), and before any other lower-case word, as after a lone capital later in the answer ("Vitamin K. because
 * …", "Infection with B. fragilis"), a number, or a lone capital that ends a sentence, a line or the text ("Hep. B. See
 * …", "Vagus nerve. X. See …"). Before any other word it is short in three places: after a lone capital that follows a
 * space or "(" and that no `LETTERED` word names ("Treat H. Pylori", not "Vitamin K. See …"), after a `SHORT` word, and
 * after a Thai word written with the letters ก to ฮ only, as an abbreviation is ("มก.", "ซม."). A short full stop may
 * end the answer or be part of it, and the word after it may open the reason, so a line of its own does not tell which.
 * Otherwise it ends the answer.
 */
function fullStop(said: string, at: number): 'part' | 'either' | 'short' | 'ends' {
  const before = said.slice(0, at);
  const after = said.slice(at + 1);
  if (!/^\s+\S/u.test(after) || TITLE.test(before) || LEAD.test(before) || (/^\p{Lu}$/u.test(before) && /^\s+\p{Ll}/u.test(after))) return 'part';
  if (/\.\p{L}$/u.test(before) || /^\s+(?:[\p{Ll}\p{N}]|\p{Lu}(?:\.(?!\s+\p{Ll})|\s*(?:\n|$)))/u.test(after)) return 'either';
  const initial = /[\s(]\p{Lu}$/u.test(before) && !LETTERED.test(before);
  return initial || /(?:^|\P{Script=Thai})[ก-ฮ]+$/u.test(before) || SHORT.test(before) ? 'short' : 'ends';
}

/** The recall note of an answer moved off the official key: what the key says, taken from the key and not the slides. */
export const offKeyNote = (official: string) => `The official key says ${bareAnswer(official)}.`;

/**
 * The key and the reason an answer fix gives. A multiple-choice fix keys only in the form "Answer: B. <why>", or with
 * an old answer (`old`, as it may be written, the official key among them) whole, such as a key of several marked
 * letters; an open one gives the words, or an old answer whole, up to the first full stop that is not part of the answer
 * (`fullStop`), if that one ends it and no line break comes first, or the answer on a line of its own under "Answer:",
 * or an item's own letter and a full stop before a number; never with a full stop of its own at the end ("C." is the
 * answer C).
 * Any other fix is refused, so one never moves the key by a guess, or leaves the old key beside a new reason; the error
 * says what to type for the shape it refused.
 */
export function readAnswer(who: string, text: string, options: string[] | null, old: string[]): { answer: string; explanation: string } {
  const read = (): { answer: string; explanation: string } | string | undefined => {
    if ((text.match(/answer\s*[:：]/gi) ?? []).length !== 1) return undefined;
    if (options) {
      const [, answer = '', explanation = ''] = /(?:^|\s)Answer: ([A-H]+)\. (\S[\s\S]*)$/.exec(text) ?? [];
      const known = old.includes(answer) || (answer.length === 1 && LETTERS.indexOf(answer) < options.length);
      return answer && known ? { answer, explanation: explanation.trim() } : undefined;
    }
    const [, opener = '', rest = ''] = /(?:^|\s)Answer:([^\S\n]*\n)?([\s\S]*)$/i.exec(text) ?? [];
    const said = rest.trim();
    const olds = old.map(bareAnswer);
    // On an item answered by a letter, a lone letter that opens the fix may be that letter or an initial: "C. because …",
    // "C. I.V. …" or "C. X. …" could go on as "E. coli", "J.K. Rowling" or "J. R. Smith", so it has no reading. No name
    // goes on from an initial with a number, so the item's own letter before one is that letter.
    if (olds.some((o) => /^\p{Lu}$/u.test(o)) && /^\p{Lu}\.\s/u.test(said) && fullStop(said, 1) !== 'ends') {
      if (olds.includes(said[0]!) && /^.\.\s+\p{N}/u.test(said)) return { answer: said[0]!, explanation: said.slice(2).trim() };
      return `"${said[0]}." may be the letter ${said[0]} or an initial, as in "E. coli". For the letter, put it on a line of its own under "Answer:", with no full stop after it, and the reason on the next line; write a name in full, or with no space after the initial ("E.coli").`;
    }
    // The answer on a line of its own under "Answer:", with no full stop after it, and the reason on the next line: every
    // full stop in that line is the answer's, unless one ends it or is short, as in "Vagus nerve. It carries …" or
    // "Treat H. Pylori", and the line is not an old answer whole ("Staph. Aureus"). A reason of several lines may
    // follow the answer on the line of "Answer:", so only a line break right after "Answer:" sets it apart.
    const [line = '', ...next] = said.split('\n');
    const reason = next.join('\n').trim();
    const ends = [...line.matchAll(/\./g)].some((m) => ['short', 'ends'].includes(fullStop(line, m.index)));
    if (opener && reason && !/\.\s*$/.test(line) && (!ends || olds.includes(line.trim()))) return { answer: line.trim(), explanation: reason };
    // The old answer stays whole when the fix repeats it, full stops and all, the longest first. The answer then ends at
    // the next full stop that is not part of it, and only if that one ends it: one that may also be part of it, or a line
    // break before it, leaves two readings, so the fix is refused. A short one stays in the answer only with no space
    // after it, as a line of its own does not keep it there.
    const whole = olds.filter((o) => said.startsWith(`${o}.`)).reduce((a, b) => (b.length > a.length ? b : a), '');
    const stop = [...said.matchAll(/[.\n]/g)]
      .map((m) => ({ at: m.index, does: m[0] === '\n' ? 'either' : fullStop(said, m.index) }))
      .find((s) => s.at >= whole.length && s.does !== 'part');
    if (stop?.does === 'either' || stop?.does === 'short') {
      const inside = stop.does === 'short' ? '; if that full stop is part of the answer, write no space after it, as in "E.coli"' : '';
      return `the ${said[stop.at] === '\n' ? 'line break' : 'full stop'} after "${said.slice(0, stop.at).trim()}" may end the answer or be part of it. Put the answer on a line of its own under "Answer:", with no full stop after it, and the reason on the next line${inside}.`;
    }
    if (stop?.does !== 'ends') return undefined;
    const answer = bareAnswer(said.slice(0, stop.at));
    const explanation = said.slice(stop.at).replace(/^[\s.]*/, '').trim();
    return answer && explanation ? { answer, explanation } : undefined;
  };
  const said = read();
  if (typeof said === 'object') return said;
  const several = [...new Set(old)].filter((o) => /^[A-H]{2,}$/.test(o)).map((o) => ` or ${o}`).join('');
  throw new Error(`${who}: ${said ?? `write the fix as "Answer: ${options ? `<letter A to ${LETTERS[options.length - 1]}${several}>` : '<short answer>'}. <${options ? 'why' : 'Why, starting with a capital letter'}>", with "Answer:" written once, to change its answer.`}`);
}

const withAnswer = (item: CheckItem, who: string, text: string): CheckItem => ({ ...item, ...readAnswer(who, text, item.options, [item.answer]) });
const answerText = (item: { answer: string; explanation: string } | undefined) => item && `Answer: ${item.answer}. ${item.explanation}`;

/** The text a Review puts in place of the Claim: the edit, the approved fix, or nothing for a rejection. */
export function reviewedText(flag: Flag, review: Review): string | undefined {
  if (review.decision === 'edit') return review.editedText.trim();
  if (review.decision === 'approve') return flag.suggestion?.trim() || undefined;
  return undefined;
}

/**
 * Records a Review and, when it approves a fix or edits the text, writes the new text into the page data at the
 * place the Claim id names, so the page re-renders with it. A rejection changes nothing on the page.
 */
export function applyReview(job: HandoutJob, review: Review): HandoutJob {
  const flag = job.flags.find((f) => f.id === review.flagId);
  if (!flag) throw new Error(`No Flag ${review.flagId} on this handout.`);
  const reviews = [...job.reviews.filter((r) => r.flagId !== review.flagId), review];
  const text = reviewedText(flag, review);
  let next: HandoutJob = { ...job, reviews };
  if (text && flag.claimId) next = writeClaim(next, flag.claimId, text);
  const gate = checkPublishGate(next.flags, next.reviews);
  const done = gate.ok ? [...new Set([...next.done, 'review' as const])] : next.done.filter((s) => s !== 'review' && s !== 'export');
  return { ...next, done };
}

/** Writes new text where a Claim id points, as an approved fix does; evals use it to plant seeded errors. */
export function writeClaim(job: HandoutJob, claimId: string, text: string): HandoutJob {
  const topic = /^t(\d+)\.(.+)$/.exec(claimId);
  if (topic) {
    const index = Number(topic[1]) - 1;
    const page = job.pages[index];
    if (!page) return job;
    const rest = topic[2]!;
    let updated: TopicPage = page;
    const bullet = /^s(\d+)\.b(\d+)$/.exec(rest);
    if (bullet) updated = { ...page, sections: replaceBullet(page.sections, Number(bullet[1]) - 1, Number(bullet[2]) - 1, text) };
    else if (rest === 'm') updated = { ...page, mnemonic: text };
    else if (rest === 'x') updated = { ...page, lookalike: text };
    else if (rest === 'u') updated = { ...page, usmle: text };
    else if (rest.startsWith('ac.')) {
      const id = rest.slice(3);
      const item = job.pool.find((p) => p.id === id);
      const official = item?.keyAnswer;
      updated = {
        ...page,
        acKey: page.acKey.map((k) => {
          if (k.id !== id) return k;
          // The official key can always come back, though the page now shows another answer.
          const said = readAnswer('This question', text, item?.options ?? null, [k.answer, ...(official ? [official] : [])]);
          const offKey = !!official && said.answer !== bareAnswer(official);
          // An answer a person gives is no longer uncertain, and one off the official key rests on the handout. A moved
          // answer loses the recall note, which argued about the old one; off the key, the page says what the key says.
          const basis = official ? (offKey ? 'handout' : 'key') : k.basis === 'uncertain' ? 'handout' : k.basis;
          const moved = said.answer !== bareAnswer(k.answer);
          return { ...k, ...said, basis, ...(moved ? { recallNote: offKey ? offKeyNote(official) : null } : {}) };
        }),
      };
    } else if (rest.startsWith('check.')) {
      const i = Number(rest.slice(6)) - 1;
      updated = { ...page, checks: page.checks.map((c, k) => (k === i ? withAnswer(c, 'This question', text) : c)) };
    } else if (rest === 'hook') {
      return { ...job, hooks: job.hooks.map((h) => (h.topic === index + 1 ? { ...h, summary: text } : h)) };
    }
    const pages = [...job.pages];
    pages[index] = updated;
    return { ...job, pages };
  }
  const summary = /^sum(\d+)\.s(\d+)\.b(\d+)$/.exec(claimId);
  if (summary) {
    const p = Number(summary[1]) - 1;
    return {
      ...job,
      summaries: job.summaries.map((s, i) => (i !== p ? s : { ...s, sections: replaceBullet(s.sections, Number(summary[2]) - 1, Number(summary[3]) - 1, text) })),
    };
  }
  const quiz = /^sum(\d+)\.quiz(\d+)$/.exec(claimId);
  if (quiz) {
    const [p, q] = [Number(quiz[1]) - 1, Number(quiz[2]) - 1];
    return { ...job, summaries: job.summaries.map((s, i) => (i !== p ? s : { ...s, quiz: s.quiz.map((item, k) => (k === q ? withAnswer(item, 'This question', text) : item)) })) };
  }
  return job;
}

/** The text a Claim id points at, with its tape-target markup, for the Edit box. */
export function rawTextAt(job: HandoutJob, claimId: string): string | undefined {
  const topic = /^t(\d+)\.(.+)$/.exec(claimId);
  if (topic) {
    const page = job.pages[Number(topic[1]) - 1];
    const rest = topic[2]!;
    const bullet = /^s(\d+)\.b(\d+)$/.exec(rest);
    if (bullet) {
      const b = page?.sections[Number(bullet[1]) - 1]?.bullets[Number(bullet[2]) - 1];
      return b ? (b.contrast ? `${b.text} ${b.contrast}` : b.text) : undefined;
    }
    if (rest === 'm') return page?.mnemonic ?? undefined;
    if (rest === 'x') return page?.lookalike ?? undefined;
    if (rest === 'u') return page?.usmle ?? undefined;
    if (rest.startsWith('ac.')) return answerText(page?.acKey.find((k) => k.id === rest.slice(3)));
    if (rest.startsWith('check.')) return answerText(page?.checks[Number(rest.slice(6)) - 1]);
    if (rest === 'hook') return job.hooks.find((h) => h.topic === Number(topic[1]))?.summary;
  }
  const summary = /^sum(\d+)\.s(\d+)\.b(\d+)$/.exec(claimId);
  if (summary) return job.summaries[Number(summary[1]) - 1]?.sections[Number(summary[2]) - 1]?.bullets[Number(summary[3]) - 1]?.text;
  const quiz = /^sum(\d+)\.quiz(\d+)$/.exec(claimId);
  if (quiz) return answerText(job.summaries[Number(quiz[1]) - 1]?.quiz[Number(quiz[2]) - 1]);
  return undefined;
}

/** Which printed handout page a Claim sits on: the cover is 0, then written topics, then summaries. */
export function pageOfClaim(job: HandoutJob, claimId: string | undefined): number | undefined {
  if (!claimId) return undefined;
  const written = job.pages.flatMap((p, i) => (p ? [i] : []));
  const topic = /^t(\d+)\./.exec(claimId);
  if (topic) {
    const at = written.indexOf(Number(topic[1]) - 1);
    return at < 0 ? undefined : at + 1;
  }
  const summary = /^sum(\d+)\./.exec(claimId);
  return summary ? written.length + Number(summary[1]) : undefined;
}

/** The Flags still waiting for a person, high severity first. */
export function openFlags(job: HandoutJob): Flag[] {
  const reviewed = new Set(job.reviews.map((r) => r.flagId));
  const order = { high: 0, medium: 1, low: 2 };
  return job.flags.filter((f) => !reviewed.has(f.id)).sort((a, b) => order[a.severity] - order[b.severity]);
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/**
 * The fact-check report that goes out with the handout: what was written and checked by which models, named by `label`,
 * every Flag, and every Review's decision. `writer` names the writer of a Job whose log names none.
 */
export function reviewReport(job: HandoutJob, models: { writer: string; label: (model: string) => string }): string {
  const report = factcheckReport(job.verdicts, job.flags, job.reviews);
  // The models that answered for the writer, pages and their shortening, as the log has them: a move or a fallback may have written a page.
  const wrote = [...new Set(job.log.flatMap((e) => (e.kind === 'call' && e.model && (e.stage === 'pages' || e.stage === 'build') ? [e.model] : [])))];
  const writer = wrote.length ? wrote.map(models.label).join(', ') : models.writer;
  const verifier = report.model ? report.model.split(', ').map(models.label).join(', ') : 'Code checks';
  const claims = new Map(jobClaims(job).map((c) => [c.claim.id, c]));
  const decision = (flag: Flag): [string, string, string] => {
    const review = job.reviews.find((r) => r.flagId === flag.id);
    if (!review) return ['Not reviewed', '', ''];
    const what = review.decision === 'approve' ? (flag.suggestion ? 'Approved the fix' : 'Approved as is') : review.decision === 'edit' ? 'Edited' : 'Rejected the flag';
    return [what, review.reviewer, review.at.slice(0, 16).replace('T', ' ')];
  };
  // The page prints a key line's recall note beside its answer, such as what the official key says.
  const recall = (claimId: string) => {
    const ac = /^t(\d+)\.ac\.(.+)$/.exec(claimId);
    const note = ac && job.pages[Number(ac[1]) - 1]?.acKey.find((k) => k.id === ac[2])?.recallNote;
    return note ? ` Recall note: ${note}` : '';
  };
  const rows = job.flags.map((flag, i) => {
    const [what, who, when] = decision(flag);
    const claim = flag.claimId ? claims.get(flag.claimId) : undefined;
    const final = claim ? `${claim.claim.text}${recall(claim.claim.id)}` : '';
    return `| ${i + 1} | ${flag.severity} | ${flag.kind} | ${cell(claim?.label ?? flag.origin)} | ${cell(flag.message)} | ${what} | ${cell(who)} | ${when} | ${cell(final)} |`;
  });
  const gate = checkPublishGate(job.flags, job.reviews);
  return [
    `# Fact-check report: ${job.plan?.lecture?.title ?? job.title}`,
    '',
    `Source: ${job.source.name} (${job.source.pageCount} pages). Writer: ${writer}. Verifier: ${verifier}.`,
    `Claims checked: ${report.checked}. Supported ${report.supported}, contradicted ${report.contradicted}, unsupported ${report.unsupported}, uncertain ${report.uncertain}.`,
    ...(report.unchecked ? [`Not checked by any model: ${report.unchecked}. A person must review ${report.unchecked === 1 ? 'its' : 'each one’s'} Flag.`] : []),
    `Flags: ${report.flags}, of which ${report.flags - report.open} reviewed. Publish gate: ${gate.ok ? 'open' : `closed (${gate.blocking.length} high-severity Flag${gate.blocking.length === 1 ? '' : 's'} without a Review)`}.`,
    '',
    'The verifier saw only each claim and the lecture pages it cites, never the writer’s instructions or notes. Outside-knowledge lines were checked as settled textbook fact.',
    '',
    '| # | Severity | Kind | Where | Flag | Decision | Reviewer | When | Text on the page now |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}
