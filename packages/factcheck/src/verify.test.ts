import { type Answer, GatewayError, type GenerateRequest, type Problem, recordedGateway } from '@knowsis/ai';
import type { Claim, Review } from '@knowsis/core';
import { describe, expect, it } from 'vitest';
import { type CheckedVerdict, doseFlag, factcheckReport, isStandIn, verdictFlag, verifyClaims } from './verify.ts';

const cite = (page: number) => ({ locator: { kind: 'page' as const, sourceId: 'src', page } });
const claims: Claim[] = [
  { id: 't1.s1.b1', text: 'Deficiency of ⟨porphobilinogen deaminase⟩, so ALA and porphobilinogen accumulate.', citations: [cite(31)], outsideKnowledge: false },
  { id: 't1.s1.b2', text: 'Lead inhibits ⟨ALA synthase⟩.', citations: [cite(34)], outsideKnowledge: false },
];
const outside: Claim[] = [{ id: 't1.x', text: 'not porphyria cutanea tarda, which blisters sun-exposed skin.', citations: [], outsideKnowledge: true }];
const pages = [{ page: 31, text: 'AIP: PBG deaminase deficiency', image: new Uint8Array([1]) }, { page: 34, text: 'Lead inhibits ALA dehydratase and ferrochelatase' }];

describe('blind verifier', () => {
  it('sends the verifier only the claims and the evidence they cite', async () => {
    const gateway = recordedGateway({
      'factcheck.evidence': [{ verdicts: [
        { claim: 't1.s1.b1', verdict: 'supported', rationale: 'Page 31 says so.', quote: 'PBG deaminase deficiency', fix: null },
        { claim: 't1.s1.b2', verdict: 'contradicted', rationale: 'Page 34 names ALA dehydratase.', quote: null, fix: null },
      ] }],
      'factcheck.outside': [{ verdicts: [{ claim: 't1.x', verdict: 'supported', rationale: 'Settled.', quote: null, fix: null }] }],
    });
    await verifyClaims(gateway, { groups: [{ claims, pages }], outside });
    expect(gateway.calls.map((c) => c.role)).toEqual(['verifier', 'verifier']);
    const sent = JSON.stringify(gateway.calls.map((c) => ({ system: c.system, content: c.content.filter((p) => p.type === 'text') })));
    for (const writerOnly of ['writing one page', 'tape target', 'Your last page', 'acKey', 'Lecture outline', 'draft']) expect(sent).not.toContain(writerOnly);
    const evidence = gateway.calls[0]!;
    expect(evidence.content.filter((p) => p.type === 'image')).toHaveLength(1);
    expect(JSON.stringify(evidence.content)).toContain('claim t1.s1.b2 (cites PDF page 34): Lead inhibits');
    const textbook = gateway.calls[1]!;
    expect(textbook.system).toContain('settled textbook fact');
    expect(textbook.content.filter((p) => p.type === 'image')).toHaveLength(0);
  });

  it('needs the picture of evidence that has no text, such as a spot-test station', async () => {
    const gateway = recordedGateway({ 'factcheck.evidence': () => ({ verdicts: [] }) });
    const image = new Uint8Array([1]);
    await verifyClaims(gateway, { groups: [{ claims, pages: [{ page: 1, text: '', image }, { page: 2, text: 'Neck vessels', image }] }], outside: [] });
    expect(gateway.calls[0]!.content.flatMap((p) => (p.type === 'image' ? [p.needed] : []))).toEqual([true, undefined]);
  });

  it('reads a Verdict whose id the verifier wrote as "claim t1.s1.b1" or in backticks', async () => {
    const gateway = recordedGateway({
      'factcheck.evidence': [{ verdicts: [
        { claim: 'claim t1.s1.b1', verdict: 'supported', rationale: 'Page 31 says so.', quote: null, fix: null },
        { claim: '`t1.s1.b2`:', verdict: 'contradicted', rationale: 'Page 34 names ALA dehydratase.', quote: null, fix: 'Lead inhibits ⟨ALA dehydratase⟩.' },
      ] }],
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims, pages }], outside: [] });
    expect(verdicts.map((v) => [v.claimId, v.verdict])).toEqual([['t1.s1.b1', 'supported'], ['t1.s1.b2', 'contradicted']]);
  });

  // Claude Sonnet writes the id with the claim text after it, and the second ask repeats the habit.
  it('reads a Verdict whose id the verifier wrote with the claim text after it', async () => {
    const gateway = recordedGateway({
      'factcheck.evidence': () => ({ verdicts: [
        { claim: `t1.s1.b1: ${claims[0]!.text}`, verdict: 'supported', rationale: 'Page 31 says so.', quote: null, fix: null },
        { claim: `claim t1.s1.b2: ${claims[1]!.text}`, verdict: 'contradicted', rationale: 'Page 34 names ALA dehydratase.', quote: null, fix: null },
      ] }),
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims, pages }], outside: [] });
    expect(verdicts.map((v) => [v.claimId, v.verdict])).toEqual([['t1.s1.b1', 'supported'], ['t1.s1.b2', 'contradicted']]);
  });

  it('reads a Verdict whose claim text after the id holds ": " itself', async () => {
    const quiz: Claim = { id: 'q2.o.0', text: 'Question: Cause? Answer: Embolism', citations: [cite(31)], outsideKnowledge: false };
    const gateway = recordedGateway({
      'factcheck.evidence': () => ({ verdicts: [{ claim: `q2.o.0: ${quiz.text}`, verdict: 'unsupported', rationale: 'Page 31 does not name a cause.', quote: null, fix: null }] }),
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: [quiz], pages }], outside: [] });
    expect(verdicts.map((v) => [v.claimId, v.verdict])).toEqual([['q2.o.0', 'unsupported']]);
  });

  it('never gives a claim the Verdict of another whose id starts with its id', async () => {
    const lines: Claim[] = [{ ...claims[0]!, id: 'A-C1.l1' }, { ...claims[1]!, id: 'A-C1.l10' }];
    const gateway = recordedGateway({
      'factcheck.evidence': () => ({ verdicts: [
        { claim: `A-C1.l10: ${claims[1]!.text}`, verdict: 'contradicted', rationale: 'Page 34 names ALA dehydratase.', quote: null, fix: null },
        { claim: `A-C1.l1: ${claims[0]!.text}`, verdict: 'supported', rationale: 'Page 31 says so.', quote: null, fix: null },
      ] }),
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: lines, pages }], outside: [] });
    expect(verdicts.map((v) => [v.claimId, v.verdict])).toEqual([['A-C1.l1', 'supported'], ['A-C1.l10', 'contradicted']]);
  });

  it('keeps the most severe Verdict when the verifier answers one claim twice', async () => {
    const gateway = recordedGateway({
      'factcheck.evidence': [{ verdicts: [
        { claim: 'claim t1.s1.b1', verdict: 'supported', rationale: 'Page 31 says so.', quote: null, fix: null },
        { claim: 't1.s1.b1', verdict: 'contradicted', rationale: 'Page 31 names another enzyme.', quote: null, fix: 'Deficiency of ⟨PBG deaminase⟩.' },
      ] }],
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: claims.slice(0, 1), pages }], outside: [] });
    expect(verdicts[0]).toMatchObject({ claimId: 't1.s1.b1', verdict: 'contradicted' });
  });

  it('reads a Verdict for a claim whose own id starts with "claim"', async () => {
    const own: Claim = { ...claims[0]!, id: 'claim.say' };
    const gateway = recordedGateway({
      'factcheck.evidence': [{ verdicts: [{ claim: 'claim.say', verdict: 'contradicted', rationale: 'The page says otherwise.', quote: null, fix: null }] }],
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: [own], pages }], outside: [] });
    expect(verdicts[0]).toMatchObject({ claimId: 'claim.say', verdict: 'contradicted' });
  });

  it('never gives "-1.say" the Verdict that the verifier wrote for "claim-1.say: text"', async () => {
    const pair: Claim[] = [{ ...claims[0]!, id: 'claim-1.say' }, { ...claims[1]!, id: '-1.say' }];
    const gateway = recordedGateway({
      'factcheck.evidence': () => ({ verdicts: [{ claim: `claim-1.say: ${claims[0]!.text}`, verdict: 'supported', rationale: 'Page 31 says so.', quote: null, fix: null }] }),
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: pair, pages }], outside: [] });
    expect(verdicts.map((v) => [v.claimId, v.verdict])).toEqual([['claim-1.say', 'supported'], ['-1.say', 'uncertain']]);
    expect(verdicts[1]!.rationale).toBe('The verifier returned no verdict for this claim.');
  });

  it('reads "claim.say: text" as the Verdict of the claim whose own id is "claim.say"', async () => {
    const own: Claim = { ...claims[0]!, id: 'claim.say' };
    const gateway = recordedGateway({
      'factcheck.evidence': () => ({ verdicts: [{ claim: `claim.say: ${own.text}`, verdict: 'contradicted', rationale: 'The page says otherwise.', quote: null, fix: null }] }),
    });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: [own], pages }], outside: [] });
    expect(verdicts[0]).toMatchObject({ claimId: 'claim.say', verdict: 'contradicted' });
  });

  it('marks a claim the verifier skipped as uncertain', async () => {
    const gateway = recordedGateway({ 'factcheck.evidence': () => ({ verdicts: [] }) });
    const { verdicts } = await verifyClaims(gateway, { groups: [{ claims: claims.slice(0, 1), pages }], outside: [] });
    expect(verdicts[0]).toMatchObject({ claimId: 't1.s1.b1', verdict: 'uncertain' });
  });

  it('uses the case rule set and evidence labels without redundant PDF page hints', async () => {
    const gateway = recordedGateway({
      'factcheck.evidence': [{ verdicts: [{ claim: 'q2.o.0', verdict: 'supported', rationale: 'Stated on page.', quote: null, fix: null }] }],
    });
    const caseClaim: Claim = { id: 'q2.o.0', text: 'Question: Cause? Answer: Embolism', citations: [cite(1)], outsideKnowledge: false };
    await verifyClaims(gateway, {
      groups: [{ claims: [caseClaim], pages: [{ page: 1, label: 'Web page https://example.org/ali', text: 'Arterial embolism.' }] }],
      outside: [],
      rules: 'case',
    });
    const call = gateway.calls[0]!;
    expect(call.system).toContain('The evidence is labelled:');
    const text = JSON.stringify(call.content);
    expect(text).toContain('Evidence: Web page https://example.org/ali.');
    expect(text).not.toContain('cites PDF page 1');
  });
});

describe('a Claim a fallback wrote (ADR 0004)', () => {
  const ids = (req: GenerateRequest<unknown>) => [...JSON.stringify(req.content).matchAll(/- claim ([\w.-]+)/g)].map((m) => m[1]!);
  const supported = (req: GenerateRequest<unknown>) => ({ verdicts: ids(req).map((claim) => ({ claim, verdict: 'supported', rationale: 'The page states it.', quote: null, fix: null })) });
  // The second bullet and the outside line came from a fallback writer of the verifier's family.
  const avoid = (claim: Claim) => (claim.id === 't1.s1.b1' ? undefined : ['gemini']);

  it('is sent in its own request that names the families its verifier must not come from', async () => {
    const gateway = recordedGateway({ 'factcheck.evidence': supported, 'factcheck.outside': supported });
    await verifyClaims(gateway, { groups: [{ claims, pages }], outside, avoid });
    expect(gateway.calls.map((c) => [c.task, c.avoid, ids(c)])).toEqual([
      ['factcheck.evidence', undefined, ['t1.s1.b1']],
      ['factcheck.evidence', ['gemini'], ['t1.s1.b2']],
      ['factcheck.outside', ['gemini'], ['t1.x']],
    ]);
    expect(gateway.calls.map((c) => 'avoid' in c)).toEqual([false, true, true]);
  });

  it.each<Problem>(['same-family', 'refused'])('gets a stand-in that makes a high Flag, and is asked again, when the gateway answers %s', async (problem) => {
    const gateway = recordedGateway({
      'factcheck.evidence': (req) => {
        if (req.avoid) throw new GatewayError(problem, 'No model of another family.', 'anthropic');
        return supported(req);
      },
    });
    const finished: Array<{ verdicts: CheckedVerdict[]; answers: Answer<unknown>[] }> = [];
    const { verdicts, answers } = await verifyClaims(gateway, { groups: [{ claims, pages }], outside: [], avoid }, (_, __, f) => void finished.push(f));
    expect(verdicts.map((v) => [v.claimId, v.verdict, isStandIn(v)])).toEqual([['t1.s1.b1', 'supported', false], ['t1.s1.b2', 'uncertain', true]]);
    expect(finished.map((f) => f.answers.length)).toEqual([1, 0]);
    expect(answers).toHaveLength(1);
    const flag = verdictFlag(verdicts[1]!, claims[1]!, 'Topic 1');
    expect(flag).toMatchObject({ severity: 'high', kind: 'uncertain', message: 'Topic 1: No model from another family could check this; a person must.' });
    // The stand-in is no check: the report counts it apart and names no model for it.
    expect(factcheckReport(verdicts, [flag!], [])).toMatchObject({ checked: 1, supported: 1, uncertain: 0, unchecked: 1, openHigh: 1, model: 'google:gemini-4-carbon' });
  });

  it('still stops on a refusal of a Claim no fallback wrote', async () => {
    const gateway = recordedGateway({
      'factcheck.evidence': () => {
        throw new GatewayError('refused', 'Declined.', 'google');
      },
    });
    await expect(verifyClaims(gateway, { groups: [{ claims, pages }], outside: [] })).rejects.toMatchObject({ problem: 'refused' });
  });

  it.each<Problem>(['rate-limit', 'missing-key'])('stops on %s for a Claim a fallback wrote, as for any other, with no stand-in', async (problem) => {
    const gateway = recordedGateway({
      'factcheck.evidence': (req) => {
        if (req.avoid) throw new GatewayError(problem, 'Try again later.', 'anthropic');
        return supported(req);
      },
    });
    const finished: CheckedVerdict[] = [];
    await expect(verifyClaims(gateway, { groups: [{ claims, pages }], outside: [], avoid }, (_, __, f) => void finished.push(...f.verdicts))).rejects.toMatchObject({ problem });
    expect(finished.map((v) => v.claimId)).toEqual(['t1.s1.b1']);
  });
});

describe('a Claim the verifier returns no Verdict for (#245)', () => {
  // Fifteen Claims that repeat the two above, so none states anything new; the verifier leaves out four of them.
  const fifteen: Claim[] = Array.from({ length: 15 }, (_, i) => ({ ...claims[i % 2]!, id: `t1.s${i + 1}` }));
  const LEFT_OUT = ['t1.s3', 't1.s7', 't1.s11', 't1.s15'];
  const ids = (req: GenerateRequest<unknown>) => [...JSON.stringify(req.content).matchAll(/- claim ([\w.-]+)/g)].map((m) => m[1]!);
  /** A verifier that answers `verdict` for every Claim it is sent, except those `skips` names on that ask (1 or 2). */
  const verifier = (skips: (id: string, ask: number) => boolean, verdict = 'supported', rationale = 'The page states it.') => {
    let ask = 0;
    return (req: GenerateRequest<unknown>) => {
      ask += 1;
      return { verdicts: ids(req).filter((id) => !skips(id, ask)).map((claim) => ({ claim, verdict, rationale: `${rationale} (ask ${ask})`, quote: null, fix: null })) };
    };
  };
  /** `avoid` names the families that wrote every Claim, as when a fallback wrote the page. */
  const run = async (reply: ReturnType<typeof verifier>, avoid?: readonly string[]) => {
    const gateway = recordedGateway({ 'factcheck.evidence': reply });
    const finished: Array<{ verdicts: CheckedVerdict[]; answers: Answer<unknown>[] }> = [];
    const result = await verifyClaims(gateway, { groups: [{ claims: fifteen, pages }], outside: [], ...(avoid ? { avoid: () => avoid } : {}) }, (_, __, f) => void finished.push(f));
    const flags = result.verdicts.flatMap((v) => verdictFlag(v, fifteen.find((c) => c.id === v.claimId)!, 'Topic 1') ?? []);
    return { gateway, finished, flags, ...result, report: factcheckReport(result.verdicts, flags, []) };
  };

  it('is asked for again once, with only the other Claims the verifier left out', async () => {
    const { gateway } = await run(verifier((id) => LEFT_OUT.includes(id)));
    expect(gateway.calls.map(ids)).toEqual([fifteen.map((c) => c.id), LEFT_OUT]);
  });

  it('is asked for again with the families the first ask avoided, when a fallback wrote it (ADR 0004)', async () => {
    const { gateway } = await run(verifier((id) => id === 't1.s7'), ['gemini']);
    expect(gateway.calls.map((c) => [c.avoid, ids(c)])).toEqual([
      [['gemini'], fifteen.map((c) => c.id)],
      [['gemini'], ['t1.s7']],
    ]);
  });

  it('counts as checked, with the Verdict the verifier gave, when the second ask answers it', async () => {
    const { verdicts, report } = await run(verifier((id, ask) => ask === 1 && LEFT_OUT.includes(id)));
    expect(verdicts.filter((v) => LEFT_OUT.includes(v.claimId)).map((v) => [v.claimId, v.verdict, v.rationale])).toEqual(
      LEFT_OUT.map((id) => [id, 'supported', 'The page states it. (ask 2)']),
    );
    expect(report).toMatchObject({ checked: 15, supported: 15, uncertain: 0, unchecked: 0, flags: 0 });
  });

  it('counts as checked by no model, with a high Flag, when the verifier leaves it out again', async () => {
    const { flags, report } = await run(verifier((id) => LEFT_OUT.includes(id)));
    expect(report).toMatchObject({ checked: 11, supported: 11, uncertain: 0, unchecked: 4, flags: 4, openHigh: 4, model: 'google:gemini-4-carbon' });
    expect(flags.map((f) => [f.claimId, f.severity, f.message])).toEqual(LEFT_OUT.map((id) => [id, 'high', 'Topic 1: The verifier returned no verdict for this claim.']));
  });

  it('leaves an uncertain Verdict the verifier gave as it was: asked once, checked, with a medium Flag', async () => {
    const { gateway, verdicts, flags, report } = await run((req) => ({
      verdicts: ids(req).map((claim) => ({ claim, verdict: LEFT_OUT.includes(claim) ? 'uncertain' : 'supported', rationale: 'The slide is blurred.', quote: null, fix: null })),
    }));
    expect(gateway.calls).toHaveLength(1);
    expect(verdicts.filter((v) => v.verdict === 'uncertain').map((v) => v.claimId)).toEqual(LEFT_OUT);
    expect(flags.map((f) => f.severity)).toEqual(['medium', 'medium', 'medium', 'medium']);
    expect(report).toMatchObject({ checked: 15, supported: 11, uncertain: 4, unchecked: 0, openHigh: 0 });
  });

  it('hands the caller the second ask’s answer too, so its cost is counted', async () => {
    const { finished, answers } = await run(verifier((id) => LEFT_OUT.includes(id)));
    expect(finished.map((f) => f.answers.length)).toEqual([1, 1]);
    expect(answers).toHaveLength(2);
  });

  it('hands the caller the first ask’s answer and Verdicts before it asks again, so a pause during the second ask keeps them (#416)', async () => {
    const reply = verifier((id) => LEFT_OUT.includes(id));
    const finished: Array<{ done: number; verdicts: string[]; answers: number }> = [];
    const handed: string[][] = [];
    const gateway = recordedGateway({ 'factcheck.evidence': (req) => (handed.push(finished.flatMap((f) => f.verdicts)), reply(req)) });
    await verifyClaims(gateway, { groups: [{ claims: fifteen, pages }], outside: [] }, (done, _, f) => void finished.push({ done, verdicts: f.verdicts.map((v) => v.claimId), answers: f.answers.length }));
    const answered = fifteen.map((c) => c.id).filter((id) => !LEFT_OUT.includes(id));
    // What the caller held as each ask was sent: nothing before the first, the first's Verdicts before the second.
    expect(handed).toEqual([[], answered]);
    expect(finished).toEqual([
      { done: 0, verdicts: answered, answers: 1 },
      { done: 1, verdicts: LEFT_OUT, answers: 1 },
    ]);
  });

  it('hands the caller the first ask’s answer and Verdicts when the second ask fails, and no Verdict for the Claims it left out', async () => {
    const reply = verifier((id) => LEFT_OUT.includes(id));
    let asks = 0;
    const gateway = recordedGateway({
      'factcheck.evidence': (req) => {
        asks += 1;
        if (asks === 2) throw new GatewayError('rate-limit', 'Try again later.', 'google');
        return reply(req);
      },
    });
    const finished: Array<{ verdicts: CheckedVerdict[]; answers: Answer<unknown>[] }> = [];
    await expect(verifyClaims(gateway, { groups: [{ claims: fifteen, pages }], outside: [] }, (_, __, f) => void finished.push(f))).rejects.toMatchObject({ problem: 'rate-limit' });
    expect(finished.map((f) => f.answers.length)).toEqual([1]);
    expect(finished.flatMap((f) => f.verdicts.map((v) => v.claimId))).toEqual(fifteen.map((c) => c.id).filter((id) => !LEFT_OUT.includes(id)));
  });
});

describe('Flags', () => {
  const verdict = (v: CheckedVerdict['verdict'], fix: string | null = null): CheckedVerdict => ({ claimId: 't1.s1.b2', verdict: v, model: 'google:gemini-4-carbon', rationale: 'Page 34 names ALA dehydratase.', quote: 'Lead inhibits ALA dehydratase', fix });

  it.each([
    ['contradicted', 'high'],
    ['unsupported', 'medium'],
    ['uncertain', 'medium'],
  ] as const)('a %s Verdict makes a %s Flag', (kind, severity) => {
    expect(verdictFlag(verdict(kind), claims[1]!, 'Topic 1')).toMatchObject({ severity, kind, origin: 'verifier', claimId: 't1.s1.b2', locator: cite(34).locator });
  });

  it('makes no Flag for a supported claim and carries the suggested fix', () => {
    expect(verdictFlag(verdict('supported'), claims[1]!, 'Topic 1')).toBeUndefined();
    expect(verdictFlag(verdict('contradicted', 'Lead inhibits ⟨ALA dehydratase⟩.'), claims[1]!, 'Topic 1')?.suggestion).toBe('Lead inhibits ⟨ALA dehydratase⟩.');
  });

  it('flags any drug dose in an outside-knowledge line, but not in the lecture’s own bullets', () => {
    const usmle: Claim = { id: 't2.u', text: 'Treat acute attacks with hemin 4 mg/kg daily.', citations: [], outsideKnowledge: true };
    expect(doseFlag(usmle, 'Topic 2, [USMLE] line')).toMatchObject({ severity: 'high', origin: 'rule' });
    expect(doseFlag({ ...usmle, outsideKnowledge: false, citations: [cite(9)] }, 'Topic 2')).toBeUndefined();
  });

  it.each(['Replace KCl 40 mEq IV slowly.', 'Give sodium bicarbonate 1 mmol/kg.', 'Fentanyl 1 ug/kg.', 'Epoprostenol 2 ng/kg/min.'])(
    'flags a dose in any dosing unit: %s',
    (text) => expect(doseFlag({ id: 't2.u', text, citations: [], outsideKnowledge: true }, 'Topic 2')).toBeDefined(),
  );

  it('counts claims checked, Verdicts and the Flags still open', () => {
    const verdicts = [verdict('supported'), verdict('contradicted'), verdict('uncertain')];
    const flags = verdicts.flatMap((v, i) => verdictFlag({ ...v, claimId: `c${i}` }, { ...claims[1]!, id: `c${i}` }, 'Topic 1') ?? []);
    const reviews: Review[] = [{ flagId: flags[1]!.id, decision: 'approve', reviewer: 'tutor', at: '2026-12-05T09:00:00.000Z' }];
    expect(factcheckReport(verdicts, flags, reviews)).toEqual({
      checked: 3, supported: 1, contradicted: 1, unsupported: 0, uncertain: 1, unchecked: 0, flags: 2, open: 1, openHigh: 1, model: 'google:gemini-4-carbon',
    });
  });
});
