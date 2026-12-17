import { type Answer, type Gateway, GatewayError, type Part } from '@knowsis/ai/contract';
import { type Claim, type Flag, Locator, type Review, Verdict, VerdictKind } from '@knowsis/core';
import { z } from 'zod';

/** A lecture page the verifier may look at: its text layer and, when available, its image. */
export interface EvidencePage {
  page: number;
  text: string;
  image?: Uint8Array;
  /** Names the evidence when a group holds several files, the case or web pages; without it the header is "PDF page N". */
  label?: string;
}

/** Claims that share their evidence, checked in one request. Text evidence (a drama-list row) has no pages. */
export interface ClaimGroup {
  claims: Claim[];
  pages: EvidencePage[];
  text?: string;
}

export const CheckedVerdict = Verdict.extend({ quote: z.string().nullable(), fix: z.string().nullable() });
export type CheckedVerdict = z.infer<typeof CheckedVerdict>;

/** The rationale of the stand-in Verdict a Claim gets when the verifier skips it, though asked twice. */
const NO_VERDICT = 'The verifier returned no verdict for this claim.';
/** The rationale of the stand-in a Claim gets when no model of another family than its writer's would check it (ADR 0004). */
const NO_OTHER_FAMILY = 'No model from another family could check this; a person must.';
/** A stand-in is no model's judgement of its Claim: it makes a high Flag and counts as not checked. */
export const isStandIn = (verdict: CheckedVerdict) => verdict.rationale === NO_VERDICT || verdict.rationale === NO_OTHER_FAMILY;
/**
 * No model of another family than its writers' could check this Claim, so a retry asks for it again (ADR 0004). A
 * retry never asks again for a Claim the verifier left out twice.
 */
export const noOtherFamily = (verdict: CheckedVerdict) => verdict.rationale === NO_OTHER_FAMILY;

// Field names avoid "reasoning": Claude declines to put its reasoning in structured output.
const Verdicts = z.object({
  verdicts: z.array(
    z.object({ claim: z.string().min(1), verdict: VerdictKind, rationale: z.string().min(1), quote: z.string().nullable(), fix: z.string().nullable() }),
  ),
});

const EVIDENCE_RULES = `You check claims from a medical study handout against the evidence each claim cites. You see only the claims and that evidence.
For each claim, judged only against its own cited evidence:
- supported: the evidence states it.
- contradicted: the evidence states something different.
- unsupported: the evidence does not state it, even if it may be true.
- uncertain: the evidence is unreadable or ambiguous.
Give a rationale of one or two sentences. When the evidence holds the words that settle it, quote them briefly (else null).
For a contradicted or unsupported claim, give a corrected wording that the evidence supports (else null).`;

const OUTSIDE_RULES = `You check short outside-knowledge lines from a medical study handout: mnemonics (m.), look-alike notes (x.), board notes ([USMLE]) and answers explained from textbook knowledge.
For each line decide whether it states settled textbook fact that any standard source states the same way:
- supported: settled and correct; a mnemonic is supported when its expansion is correct.
- contradicted: wrong.
- uncertain: contested, too specific to check, a single-study claim, or it gives a drug dose.
Give a rationale of one or two sentences, quote null, and for a contradicted line a corrected wording (else null).`;

// The one answer-fix form a handout's and a deck's Review applies, so a fix never moves a key by a guess. Tutor notes are a deck's alone.
const ANSWER_FORM = 'When a claim gives its answer as "Answer: <capital letter>. <reason>", write the corrected wording in that form too: the letter, a full stop, a space, then the reason.';
const SPOKEN = 'A SAY line is what the tutor says aloud, and a recall note says what is doubtful about a recalled exam item. Judge only the facts they state: a line that states no fact, such as a greeting, a question put to the students or a doubt about the recalled wording, is supported.';
// A case presentation's lines are quiz answers, flowchart arrows and findings, checked against labelled evidence.
const CASE = 'The evidence is labelled: a course file page, the case text or a web page. A claim may be a quiz question with its answer ("Question: ... Answer: ..."), one flowchart arrow ("A → B": A leads to B) or a finding ("“phrase” is one of the case\'s symptoms or signs"). Judge each only against the evidence it cites.';
// A tutor's recorded session is checked against the tutor's own handout, so only its evidence rules are used.
const RECORDING = `Here each claim is a statement a tutor said aloud in a recorded session, and the evidence is pages of the tutor's own handout. A tutor may say more than the handout does, so judge only whether the cited pages agree. A line that states no fact, such as a greeting, a question put to the students or a study tip, is supported. For a contradicted claim, write the corrected wording as a plain statement of what the pages say.`;
// A spot test's answer page is checked against the station's picture and the handout pages it shows; beyond them its lines may state textbook fact.
const SPOT = `The evidence is labelled: the station's picture, then any handout pages its answer page shows. A claim explains the answer to one of the station's questions, or states one link of a connection map ("A → B": A branches into or drains to B; "A ↔ B": connected both ways; "A ┄ B": runs beside, not connected) or one row of a summary table. Judge what the picture shows against the picture. A statement the evidence does not cover is supported when it is settled textbook fact that any standard source states the same way, and uncertain when it is contested or too specific to check. The key's answer that an explanation names is fixed: judge whether the explanation is true and agrees with it, and write any fix so it still explains that answer. When the evidence suggests the key itself is wrong, say so in the rationale and give fix null.`;
const RULES = {
  handout: { evidence: `${EVIDENCE_RULES}\n${ANSWER_FORM}`, outside: `${OUTSIDE_RULES}\n${ANSWER_FORM}` },
  lecture: { evidence: `${EVIDENCE_RULES}\n${RECORDING}`, outside: OUTSIDE_RULES },
  deck: {
    evidence: `${EVIDENCE_RULES}\n${SPOKEN}\n${ANSWER_FORM}`,
    outside: `${OUTSIDE_RULES}
Tutor notes from a peer-tutoring deck follow the same rules: an analogy is supported when it states nothing false, and a note hedged with อาจเป็นเพราะ is supported when it is a commonly taught explanation. A tutor diagram is supported when each arrow and label states settled fact.
${SPOKEN}
${ANSWER_FORM}`,
  },
  case: { evidence: `${EVIDENCE_RULES}\n${SPOKEN}\n${CASE}`, outside: OUTSIDE_RULES },
  spot: { evidence: `${EVIDENCE_RULES}\n${SPOT}`, outside: OUTSIDE_RULES },
};

/** The claims, each with the PDF pages it cites; labelled evidence names itself, so a group of labelled pages has no page hint. */
function claimList(claims: Claim[], hint: boolean): string {
  return claims
    .map((c) => {
      const pages = hint ? c.citations.flatMap((cite) => (cite.locator.kind === 'page' ? [cite.locator.page] : [])) : [];
      return `- claim ${c.id}${pages.length ? ` (cites PDF page ${pages.join(', ')})` : ''}: ${c.text}`;
    })
    .join('\n');
}

// A verifier may repeat an id as "claim t1.s1.b1" (the word "claim" counts only before a space, colon, quote or backtick, so ids like "claim-1" stay whole), in quotes or backticks, or with the claim text after ": ". No id holds ": ".
const idOf = (said: string) => said.trim().replace(/^claim(?=[\s:`'"])[\s:]*/i, '').replace(/:\s.*$/s, '').replace(/^[`'"]+|[`'":]+$/g, '');
const RANK = { supported: 0, uncertain: 1, unsupported: 2, contradicted: 3 } as const;

async function check(
  gateway: Gateway,
  kind: 'evidence' | 'outside',
  system: string,
  claims: Claim[],
  evidence: Part[],
  hint: boolean,
  avoid: readonly string[] | undefined,
): Promise<{ verdicts: CheckedVerdict[]; answers: Answer<unknown>[] }> {
  const answer = await gateway.generate({
    role: 'verifier',
    task: `factcheck.${kind}`,
    schema: Verdicts,
    system,
    content: [...evidence, { type: 'text', text: `Claims:\n${claimList(claims, hint)}\n\nReturn one verdict for every claim, by its id.` }],
    ...(avoid ? { avoid } : {}),
  });
  const model = `${answer.model.provider}:${answer.model.model}`;
  const verdicts = claims.map((claim): CheckedVerdict => {
    // Every Verdict that names the claim counts, and the most severe stands, so a caught contradiction is never hidden.
    const v = answer.data.verdicts
      .filter((x) => x.claim.trim() === claim.id || idOf(x.claim) === claim.id)
      .reduce<(typeof answer.data.verdicts)[number] | undefined>((worst, x) => (!worst || RANK[x.verdict] > RANK[worst.verdict] ? x : worst), undefined);
    return v
      ? { claimId: claim.id, verdict: v.verdict, model, rationale: v.rationale, quote: v.quote, fix: v.fix }
      : { claimId: claim.id, verdict: 'uncertain', model, rationale: NO_VERDICT, quote: null, fix: null };
  });
  return { verdicts, answers: [answer] };
}

// More claims than this in one request and verifiers start to skip some.
const PER_REQUEST = 40;
const batches = (claims: Claim[]) => Array.from({ length: Math.ceil(claims.length / PER_REQUEST) }, (_, i) => claims.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST));

/** Claims split by the model families their verifier must not come from, in order; one part when no Claim names any. */
function byWriter(claims: Claim[], avoid: (claim: Claim) => readonly string[] | undefined = () => undefined) {
  const parts = new Map<string, { claims: Claim[]; avoid: readonly string[] | undefined }>();
  for (const claim of claims) {
    const families = avoid(claim);
    const key = families?.join() ?? '';
    if (!parts.has(key)) parts.set(key, { claims: [], avoid: families?.length ? families : undefined });
    parts.get(key)!.claims.push(claim);
  }
  return [...parts.values()];
}

/**
 * The blind check (ADR 0004): every Claim goes to the verifier Role with only its cited evidence, never the writer's
 * instructions, notes or other output. Outside-knowledge lines are checked as settled textbook fact, without evidence.
 * `rules` picks the rule set: a deck's Claims get its rules for tutor notes and answer fixes, a tutor's recorded session, a case presentation and a spot test's answer pages each get their own. `onProgress` gets each request's own
 * Verdicts and answers as it finishes, so a caller can keep them when a later request fails.
 * A Claim the verifier leaves out is asked for once more, with the request's other such Claims; one it leaves out again
 * keeps a stand-in uncertain Verdict that makes a high Flag. `onProgress` gets the first ask's answer and Verdicts before
 * that second ask is sent, and the second's after it, so after a failure or a pause a retry asks again only for the
 * Claims it left out.
 * `avoid` names the families that wrote a Claim, when a fallback wrote any of it: no model of those families checks it,
 * and when none of another family will, the Claim gets a stand-in uncertain Verdict that makes a high Flag, and no answer.
 */
export async function verifyClaims(
  gateway: Gateway,
  input: { groups: ClaimGroup[]; outside: Claim[]; rules?: keyof typeof RULES; avoid?: (claim: Claim) => readonly string[] | undefined },
  onProgress?: (done: number, total: number, finished: { verdicts: CheckedVerdict[]; answers: Answer<unknown>[] }) => void | Promise<void>,
): Promise<{ verdicts: CheckedVerdict[]; answers: Answer<unknown>[] }> {
  const split = (claims: Claim[], group?: ClaimGroup) => byWriter(claims, input.avoid).flatMap((part) => batches(part.claims).map((claims) => ({ claims, group, avoid: part.avoid })));
  const requests = [...input.groups.flatMap((group) => split(group.claims, group)), ...split(input.outside)];
  const verdicts: CheckedVerdict[] = [];
  const answers: Answer<unknown>[] = [];
  for (const [i, { claims, group, avoid }] of requests.entries()) {
    const evidence: Part[] = (group?.pages ?? []).flatMap((p): Part[] => [
      { type: 'text', text: `Evidence: ${p.label ?? `PDF page ${p.page}`}. Text layer: ${p.text || '(none)'}` },
      // A page with no text is only its picture, such as a spot-test station's.
      ...(p.image ? [{ type: 'image' as const, data: p.image, mediaType: 'image/jpeg' as const, ...(p.text.trim() ? {} : { needed: true as const }) }] : []),
    ]);
    if (group?.text) evidence.push({ type: 'text', text: `Evidence:\n${group.text}` });
    const kind = group ? 'evidence' : 'outside';
    const ask = (claims: Claim[]) =>
      check(gateway, kind, RULES[input.rules ?? 'handout'][kind], claims, evidence, !group?.pages.some((p) => p.label), avoid).catch((error: unknown) => {
        if (!avoid || !(error instanceof GatewayError && (error.problem === 'refused' || error.problem === 'same-family'))) throw error;
        // No model judged these Claims, so none is named.
        return { verdicts: claims.map((claim): CheckedVerdict => ({ claimId: claim.id, verdict: 'uncertain', model: 'none', rationale: NO_OTHER_FAMILY, quote: null, fix: null })), answers: [] };
      });
    const first = await ask(claims);
    const leftOut = claims.filter((c) => first.verdicts.some((v) => v.claimId === c.id && v.rationale === NO_VERDICT));
    const again = (v: CheckedVerdict) => leftOut.some((c) => c.id === v.claimId);
    // The first answer is handed over before the second ask, so a pause or a failure during that ask keeps it.
    if (leftOut.length) await onProgress?.(i, requests.length, { verdicts: first.verdicts.filter((v) => !again(v)), answers: first.answers });
    const second = leftOut.length ? await ask(leftOut) : undefined;
    const result = {
      verdicts: first.verdicts.map((v) => second?.verdicts.find((w) => w.claimId === v.claimId) ?? v),
      answers: [...first.answers, ...(second?.answers ?? [])],
    };
    verdicts.push(...result.verdicts);
    answers.push(...result.answers);
    await onProgress?.(i + 1, requests.length, second ? { verdicts: result.verdicts.filter(again), answers: second.answers } : result);
  }
  return { verdicts, answers };
}

const SEVERITY: Record<Exclude<z.infer<typeof VerdictKind>, 'supported'>, Flag['severity']> = {
  contradicted: 'high',
  unsupported: 'medium',
  uncertain: 'medium',
};

/**
 * Contradicted makes a high Flag, and so does a stand-in, since no model judged its Claim; unsupported or uncertain a
 * medium one; a supported Claim makes none.
 */
export function verdictFlag(verdict: CheckedVerdict, claim: Claim, label: string): Flag | undefined {
  if (verdict.verdict === 'supported') return undefined;
  // A page the writer made up, such as 0, would leave a Flag, and so its whole Job, that no longer reads back.
  const cite = claim.citations.map((c) => c.locator).find((l) => Locator.safeParse(l).success);
  return {
    id: `flag-${claim.id}`,
    origin: 'verifier',
    severity: isStandIn(verdict) ? 'high' : SEVERITY[verdict.verdict],
    kind: verdict.verdict,
    message: `${label}: ${verdict.rationale}`,
    claimId: claim.id,
    ...(cite ? { locator: cite } : {}),
    ...(verdict.fix ? { suggestion: verdict.fix } : {}),
  };
}

/**
 * The Job with every stand-in's Flag high, as `verdictFlag` makes it, whatever severity was saved: code before #245
 * saved a medium one for a Claim the verifier left out. Each kind of Job runs this as it is parsed.
 */
export function standInFlagsHigh<J extends { verdicts: CheckedVerdict[]; flags: Flag[] }>(job: J): J {
  const standIns = new Set(job.verdicts.filter(isStandIn).map((v) => v.claimId));
  return { ...job, flags: job.flags.map((f) => (f.origin === 'verifier' && standIns.has(f.claimId ?? '') ? { ...f, severity: 'high' as const } : f)) };
}

// A dose is a number with a dosing unit; outside-knowledge lines may carry none.
export const DOSE = /\b\d+(\.\d+)?\s?(mg|mcg|µg|ug|ng|g|mL|mEq|mmol|IU|units?)(\/(kg|day|d|h|dose|m2))?\b/i;

export function doseFlag(claim: Claim, label: string): Flag | undefined {
  if (!claim.outsideKnowledge || !DOSE.test(claim.text)) return undefined;
  return {
    id: `flag-dose-${claim.id}`,
    origin: 'rule',
    severity: 'high',
    kind: 'uncertain',
    message: `${label}: gives a drug dose. Outside knowledge never includes doses.`,
    claimId: claim.id,
  };
}

export interface FactcheckReport {
  /** Claims a model judged; the Verdict counts and `model` are of these alone. */
  checked: number;
  supported: number;
  contradicted: number;
  unsupported: number;
  uncertain: number;
  /** Claims no model judged, each with a stand-in: the verifier left it out twice, or none of another family could check it. */
  unchecked: number;
  flags: number;
  open: number;
  openHigh: number;
  model: string;
}

/** Counts for the fact-check report: Claims checked, Verdicts by kind, Claims no model judged and Flags still without a Review. */
export function factcheckReport(all: CheckedVerdict[], flags: Flag[], reviews: Review[]): FactcheckReport {
  const reviewed = new Set(reviews.map((r) => r.flagId));
  const verdicts = all.filter((v) => !isStandIn(v));
  const count = (kind: z.infer<typeof VerdictKind>) => verdicts.filter((v) => v.verdict === kind).length;
  const open = flags.filter((f) => !reviewed.has(f.id));
  return {
    checked: verdicts.length,
    supported: count('supported'),
    contradicted: count('contradicted'),
    unsupported: count('unsupported'),
    uncertain: count('uncertain'),
    unchecked: all.length - verdicts.length,
    flags: flags.length,
    open: open.length,
    openHigh: open.filter((f) => f.severity === 'high').length,
    model: [...new Set(verdicts.map((v) => v.model))].join(', '),
  };
}
