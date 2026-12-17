import { type GenerateRequest, type ModelChoice, recordedGateway } from '@knowsis/ai';
import { CaseDoc, type CaseSlide, checkPublishGate, type Review } from '@knowsis/core';
import { renderCase } from '@knowsis/engines';
import { factcheckReport } from '@knowsis/factcheck';
import { describe, expect, it } from 'vitest';
import { FIXTURE } from '../../../engines/src/case/case.fixture.ts';
import { GOOGLE, bestCloud, checking, claimsIn, supportedIn } from '../cloud.fixture.ts';
import { logAnswers } from '../handout/job.ts';
import type { LectureSource } from '../handout/source.ts';
import { caseDoc as build } from './doc.ts';
import { applyCaseReview, caseClaims, caseRawText } from './factcheck.ts';
import { expectRule } from '../one-fact.fixture.ts';
import { type CaseDeps, CaseJob, newCaseJob, runCase } from './job.ts';
import { type Ref, plain, type WrittenSlide } from './write.ts';

const ADDRESS = 'https://ploy.github.io/ali-case/';
const WEB = 'https://example.org/ali-review';
const slideOf = (id: string) => FIXTURE.slides.find((s) => s.id === id)! as CaseSlide & { why?: string[]; lecture?: { text: string[] } };
const CASE_TEXT = plain((slideOf('tap') as Extract<CaseSlide, { kind: 'tap' }>).text);
const file = (id: string, name: string, pages: string[]): LectureSource => ({ id, name, pageCount: pages.length, pages: pages.map((text, i) => ({ page: i + 1, text, landscape: true })) });
const why = (id: string) => plain(slideOf(id).why!.join(' '));
const phys = file('phys', 'Lab microcirculation.pdf', [why('f2'), why('l1')]);
const bio = file('bio', 'Cardiac Biochemistry.pdf', [`${why('f3')} ${plain(slideOf('f3').lecture!.text.join(' '))}`, why('f6')]);
const page = (source: string, n = 1): Ref => ({ source, page: n });
const web = { url: WEB, title: 'Acute limb ischemia: an update', text: 'Absent pulse follows arterial occlusion; the limb turns pale and cold.' };

// The planner's plan: the fixture's slides (without the Sources and References slides, which code builds), each with the pages it may cite.
const PAGES: Record<string, Ref[]> = {
  tap: [page('case')], q2: [page('case')], f2: [page('phys')], f3: [page('bio')], f5: [page('bio')], f6: [page('bio', 2)],
  f7: [page('phys'), page('bio')], l1: [page('phys', 2)], end: [page('phys'), page('bio')], qekg: [page('bio', 2)], recall: [page('phys')],
};
const BONUS = ['qekg', 'recall'];
const plan = {
  title: FIXTURE.title,
  lede: FIXTURE.lede,
  cover: FIXTURE.cover,
  sections: FIXTURE.sections.slice(1, 6).map((s) => s.name),
  flow: [page('phys')],
  slides: Object.keys(PAGES).map((id) => {
    const s = slideOf(id);
    return { id, kind: s.kind, sec: Math.max(0, s.sec - 1), t: s.t ?? 0, tag: s.tag, idea: `The ${s.kind} slide ${id}.`, pages: PAGES[id]!, ...(BONUS.includes(id) ? { bonus: true } : {}) };
  }),
};
/** The fixture's slide with its images taken out, written as the writer would return it. */
const written = (id: string): WrittenSlide => {
  const { figure, after, lecture, layout, ...rest } = slideOf(id) as Record<string, unknown>;
  return { slide: rest as CaseSlide, cites: PAGES[id]! };
};
const textOf = (request: GenerateRequest<unknown>) => request.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');

type Edit = (w: WrittenSlide) => WrittenSlide;
const claimIds = (request: GenerateRequest<unknown>) => [...textOf(request).matchAll(/^- claim ([^\s:]+)/gm)].map((m) => m[1]!);
/** `leftOut` names the Claims the verifier leaves out of every answer. */
const gatewayWith = (edits: Record<string, Edit> = {}, opened: unknown[] = [], planReplies: unknown[] = [plan], leftOut: string[] = [], flow: unknown = FIXTURE.flow) =>
  recordedGateway({
    'case.web': [opened],
    'case.plan': planReplies,
    'case.flow': () => ({ flow, cites: [page('phys')] }),
    'case.slide': (request) => {
      const id = /Write slide ([\w-]+),/.exec(textOf(request))![1]!;
      return (edits[id] ?? ((w) => w))(written(id));
    },
    'factcheck.evidence': (request) => {
      const ids = claimIds(request).filter((id) => !leftOut.includes(id));
      return { verdicts: ids.map((claim) => ({ claim, verdict: 'supported', rationale: 'The page says so.', quote: null, fix: null })) };
    },
  });
const deps = (gateway: CaseDeps['gateway']): CaseDeps => ({ gateway, pdf: async () => new Uint8Array([1]), image: async () => new Uint8Array([2]), save: async () => {} });
const start = (extra: { minutes?: number } = {}) => newCaseJob('c-1', [phys, bio], { course: FIXTURE.course, text: CASE_TEXT, ...extra });
const run = (gateway: CaseDeps['gateway'], job: CaseJob = start()) => runCase(job, deps(gateway));
const caseDoc = (job: CaseJob) => build(job, ADDRESS);
const flagged = (job: CaseJob) => job.flags.map((f) => `${f.severity} ${f.origin} ${f.id}`);

describe('case Pipeline', () => {
  it('writes case data that parses and renders through the case Engine, turns every studied line into a cited Claim and opens the publish gate', async () => {
    const job = await run(gatewayWith({}, [web]));
    expect(job.done).toEqual(['web', 'plan', 'flow', 'slides', 'factcheck']);
    const claims = caseClaims(job);
    expect(claims.every((c) => c.claim.citations.length > 0)).toBe(true);
    for (const prefix of ['flow.e0', 'tap.finding.0', 'q2.o.', 'f2.chips.', 'f3.why.0', 'f7.traces.0.line', 'end.body.0.items.0']) {
      expect(claims.some((c) => c.claim.id.startsWith(prefix))).toBe(true);
    }
    const doc = CaseDoc.parse(caseDoc(job));
    expect(doc.slides.map((s) => s.id)).toEqual(['sources', 'tap', 'q2', 'f2', 'f3', 'f5', 'f6', 'f7', 'l1', 'end', 'refs', 'qekg', 'recall']);
    expect(doc.sections.map((s) => s.k)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', '+']);
    expect(doc.slides.at(-1)).toMatchObject({ bonus: true, sec: 7 });
    const sources = JSON.stringify(doc.slides[0]);
    expect(sources).toContain('Lab microcirculation.pdf');
    expect(sources).not.toContain(WEB);
    for (const view of ['student', 'tutor'] as const) expect(renderCase(doc, view)).toContain('Cardiac Biochemistry.pdf');
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(true);
    expect(factcheckReport(job.verdicts, job.flags, job.reviews)).toMatchObject({ checked: claims.length, supported: claims.length, flags: 0, openHigh: 0 });
  });

  it('names in the Sources slide the model that wrote the slides, not a model Knowsis left for it', async () => {
    const job = await run(gatewayWith({}, [web]));
    const opus = { provider: 'anthropic', model: 'claude-opus-5-5' } as const;
    const note = 'Claude Opus 5.5 did not give a usable answer, so Knowsis asked Claude Sonnet 5.5.';
    const answer = { data: null, model: { provider: 'anthropic', model: 'claude-sonnet-5-5' } as const, moved: { own: opus, role: 'writer' as const, left: [{ from: opus, note }] }, usage: { input: 1, output: 1 } };
    const log = [...logAnswers('pages', [answer], new Date(), 'tap').map((e) => ({ ...e, stage: 'slides' })), ...job.log.filter((e) => e.stage !== 'slides')];
    expect(JSON.stringify(caseDoc({ ...job, log }).slides[0])).toContain('ใช้ AI (claude-sonnet-5-5)');
  });

  it('names in the Sources slide every model that wrote a slide, each once, when a later slide was written by another', async () => {
    const job = await run(gatewayWith({}, [web]));
    const opus = { provider: 'anthropic', model: 'claude-opus-5-5' } as const;
    const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5' } as const;
    const wrote = (model: ModelChoice, unit: string, moved?: object) => logAnswers('pages', [{ data: null, model, usage: { input: 1, output: 1 }, ...moved }], new Date(), unit).map((e) => ({ ...e, stage: 'slides' }));
    const stoodIn = { moved: { own: opus, role: 'writer' as const, left: [] } };
    const log = [...job.log.filter((e) => e.stage !== 'slides'), ...wrote(opus, 's1'), ...wrote(sonnet, 's2', stoodIn), ...wrote(sonnet, 's3', stoodIn)];
    expect(JSON.stringify(caseDoc({ ...job, log }).slides[0])).toContain('ใช้ AI (claude-opus-5-5, claude-sonnet-5-5)');
  });

  it('tells the planner, the flow and the slide writers the one-fact rule', async () => {
    const gateway = gatewayWith({}, [web]);
    await run(gateway);
    expectRule(gateway.calls, 'case.plan', 'case.flow', 'case.slide');
  });

  it('sends a lede that joins facts with " · " back to the planner, and reads no name: a " · " in the title or a section name passes', async () => {
    const gateway = gatewayWith({}, [web], [{ ...plan, lede: 'ATP ↓ · Ca²⁺ ↑' }, plan]);
    const job = await runCase(start(), deps(gateway), 'plan');
    const asked = gateway.calls.filter((c) => c.task === 'case.plan');
    expect(asked).toHaveLength(2);
    expect(textOf(asked[1]!)).toContain('The lede joins facts with " · ": "ATP ↓ · Ca²⁺ ↑"');
    expect(job.plan!.lede).toBe(plan.lede);
    // A lede that keeps its " · " through both repairs is kept with an issue, as a deck plan's blurb is: it is a matter of style, and stopping would pay for the plan again.
    const dotted = { ...plan, lede: 'ATP ↓ · Ca²⁺ ↑' };
    const stuck = gatewayWith({}, [web], [dotted, dotted, dotted]);
    const kept = await runCase(start(), deps(stuck), 'plan');
    expect(stuck.calls.filter((c) => c.task === 'case.plan')).toHaveLength(3);
    expect(kept.plan!.lede).toBe(dotted.lede);
    expect(kept.issues).toEqual([{ slide: 'cover', severity: 'medium', message: expect.stringContaining('The lede joins facts with " · "') }]);
    const named = gatewayWith({}, [web], [{ ...plan, title: `${plan.title} · case`, sections: plan.sections.map((s, i) => (i ? s : `${s} · ${plan.sections[1]}`)) }]);
    await runCase(start(), deps(named), 'plan');
    expect(named.calls.filter((c) => c.task === 'case.plan')).toHaveLength(1);
  });

  it('keeps the time of each Stage, and a Job saved before that still opens', async () => {
    let t = Date.parse('2026-12-08T09:00:00Z');
    const inner = gatewayWith({}, [web]);
    const gateway = { ...inner, browse: async (r: never) => ((t += 2000), inner.browse!(r)), generate: async (r: never) => ((t += 3000), inner.generate(r)) } as CaseDeps['gateway'];
    const job = await runCase(start(), { ...deps(gateway), now: () => new Date(t) }, 'plan');
    expect(job.spent).toEqual({ web: 2000, plan: 3000 });
    const { spent: _, ...before } = job;
    expect(CaseJob.parse(before).spent).toEqual({});
  });

  it('holds a cited web page to the record of pages a tool opened, and lists only those on the Sources and References slides', async () => {
    const gateway = gatewayWith({ q2: (w) => ({ ...w, cites: [page(WEB)] }) }, [web], [{ ...plan, slides: plan.slides.map((s) => (s.id === 'q2' ? { ...s, pages: [page(WEB)] } : s)) }]);
    const job = await run(gateway);
    expect(gateway.browsed).toHaveLength(1);
    expect(job.flags).toEqual([]);
    expect(caseClaims(job).find((c) => c.group === 'q2')!.claim.citations).toEqual([{ locator: { kind: 'slide', sourceId: WEB, slide: '1' } }]);
    const doc = CaseDoc.parse(caseDoc(job));
    expect(JSON.stringify(doc.slides[0])).toContain(`<a>${WEB}</a>`);
    expect(JSON.stringify(doc.slides.find((s) => s.id === 'refs'))).toContain(`<a>${WEB}</a>`);
    const asked = gateway.calls.filter((c) => c.task === 'factcheck.evidence').map(textOf).find((t) => t.includes('claim q2.'));
    expect(asked).toContain(`Evidence: Web page ${WEB}`);
  });

  it('flags a citation to an address no tool opened, or an address typed into a slide, and checks nothing against it', async () => {
    const typed = 'https://typed-by-the-model.example/page';
    const gateway = gatewayWith({ q2: (w) => ({ ...w, cites: [page(typed)] }), f6: (w) => ({ ...w, slide: { ...w.slide, say: `See ${typed}.` } as CaseSlide }) }, [web]);
    const job = await run(gateway);
    expect(job.opened.map((o) => o.url)).toEqual([WEB]);
    const text = gateway.calls.filter((c) => c.task === 'factcheck.evidence').map(textOf).join('\n');
    expect(text).not.toContain(`Web page ${typed}`);
    expect(text).not.toContain('claim q2.');
    expect(flagged(job)).toEqual(['high rule flag-rule-q2-1', 'high rule flag-rule-f6-2']);
    expect(job.flags[0]!.message).toContain(`cites ${typed} page 1, which is no page of a course file, of the case or of a web page a tool opened`);
    expect(job.flags[1]!.message).toContain(`writes the address ${typed}, which no tool opened`);
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(false);
    expect(JSON.stringify([caseDoc(job).slides[0], caseDoc(job).slides.find((s) => s.id === 'refs')])).not.toContain(typed);
  });

  it('flags " · " between facts in a slide or a flowchart box, and passes the split text and a verbatim tap', async () => {
    const withWhy = (why: string[]): Edit => (w) => ({ ...w, slide: { ...w.slide, why } as CaseSlide });
    const gateway = gatewayWith({ f3: withWhy(['<b>ATP</b> ↓ · <b>Ca²⁺</b> ↑']), f5: withWhy(['<b>ATP</b> ↓', '<b>Ca²⁺</b> ↑']) });
    const job = await run(gateway);
    expect(flagged(job)).toEqual(['high rule flag-rule-f3-1']);
    expect(job.flags[0]!.message).toContain('The slide joins facts with " · "');
    expect(job.flags[0]!.message).toContain('split a why item into separate why items');
    const boxed = structuredClone(FIXTURE.flow);
    const [name] = Object.keys(boxed.nodes);
    boxed.nodes[name!]!.t = 'ATP ↓ · Ca²⁺ ↑';
    const flowJob = await run(gatewayWith({}, [], [plan], [], boxed));
    expect(flowJob.flags.some((f) => f.message.includes('The box') && f.message.includes('use ", " between names of the same kind and "; " between attributes'))).toBe(true);
  });

  it('cites course files only when the gateway offers no web tools', async () => {
    const { generate } = gatewayWith();
    const job = await run({ generate });
    expect(job.opened).toEqual([]);
    expect(job.flags).toEqual([]);
    expect(JSON.stringify(caseDoc(job).slides[0])).not.toContain('http');
  });

  it('flags a slide that cites nothing, a page past a file’s end or a page it was not given, and checks only claims citing a real page', async () => {
    const gateway = gatewayWith({ f2: (w) => ({ ...w, cites: [] }), f3: (w) => ({ ...w, cites: [page('bio', 9)] }), f5: (w) => ({ ...w, cites: [page('phys')] }) });
    const job = await run(gateway);
    expect(flagged(job)).toEqual(['high rule flag-rule-f2-1', 'high rule flag-rule-f3-2', 'high rule flag-rule-f5-3']);
    expect(job.flags[0]!.message).toContain('It cites no page');
    expect(job.flags[1]!.message).toContain('which is no page of a course file');
    expect(job.flags[2]!.message).toContain('which was not among the pages given for it');
    const sent = gateway.calls.filter((c) => c.task === 'factcheck.evidence').map(textOf).join('\n');
    for (const id of ['f2', 'f3']) expect(sent).not.toContain(`claim ${id}.`);
    expect(sent).toContain('claim f5.why.0');
    expect(sent).toContain('claim f6.why.0');
    // A slide is written three times at most: the first answer and two repairs.
    expect(gateway.calls.filter((c) => /Write slide f2,/.test(textOf(c)))).toHaveLength(3);
  });

  it('sends the verifier only a slide’s claims and the pages that slide cites, labelled by file', async () => {
    const gateway = gatewayWith();
    await run(gateway);
    const [request] = gateway.calls.filter((c) => c.task === 'factcheck.evidence' && textOf(c).includes('claim f7.'));
    const sent = JSON.stringify(request!.content);
    expect(request!.role).toBe('verifier');
    expect(request!.system).not.toMatch(/You write one slide|You plan/);
    expect(sent).toContain('Evidence: Lab microcirculation.pdf, PDF page 1');
    expect(sent).toContain('Evidence: Cardiac Biochemistry.pdf, PDF page 1');
    expect(sent).not.toContain('Evidence: Cardiac Biochemistry.pdf, PDF page 2');
    expect(sent).not.toContain('The case:');
    expect(sent).not.toContain('claim f6.');
    expect(sent).not.toMatch(/The trace slide f7|COURSE AND ACTIVITY/);
    expect(request!.content.filter((p) => p.type === 'image')).toHaveLength(2);
  });

  it('turns a contradicted line into a Flag whose approved fix writes back, keeps an answer fix in the message, and opens the publish gate once reviewed', async () => {
    const base = await run(gatewayWith());
    const bad = (claim: string, fix: string) => ({ claim, verdict: 'contradicted', rationale: 'The page says the opposite.', quote: null, fix });
    const checking = recordedGateway({
      'factcheck.evidence': (request) => ({
        verdicts: [...textOf(request).matchAll(/^- claim ([^\s:]+)/gm)].map((m) =>
          m[1] === 'f6.why.1' ? bad('f6.why.1', 'Paralysis comes from nerve damage and muscle damage (question "x")')
          : m[1] === 'f6.o.3' ? bad('f6.o.3', 'Another option')
          : { claim: m[1]!, verdict: 'supported', rationale: 'ok', quote: null, fix: null },
        ),
      }),
    });
    const job = await runCase({ ...base, done: ['web', 'plan', 'flow', 'slides'], verdicts: [] }, deps(checking));
    expect(flagged(job)).toEqual(['high verifier flag-f6.why.1', 'high verifier flag-f6.o.3']);
    expect(job.flags[1]!.suggestion).toBeUndefined();
    expect(job.flags[1]!.message).toContain('Suggested wording: Another option');
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(false);
    const review: Review = { flagId: 'flag-f6.why.1', decision: 'approve', reviewer: 'Presenter', at: '2026-12-06T10:00:00.000Z' };
    const one = applyCaseReview(job, review);
    const slide = one.slides.find((s) => s?.slide.id === 'f6')!.slide as Extract<CaseSlide, { kind: 'flowpoll' }>;
    expect(slide.why[1]).toBe('Paralysis comes from nerve damage and muscle damage');
    expect(slide.why[0]).toBe(slideOf('f6').why![0]);
    expect(checkPublishGate(one.flags, one.reviews).ok).toBe(false);
    const two = applyCaseReview(one, { ...review, flagId: 'flag-f6.o.3' });
    expect(two.slides).toEqual(one.slides);
    expect(checkPublishGate(two.flags, two.reviews).ok).toBe(true);
    expect(caseRawText(one, 'f6.why.1')).toBe('Paralysis comes from nerve damage and muscle damage');
    expect(caseRawText(one, 'cover.say')).toBe(FIXTURE.cover.say);
    expect(caseRawText(one, 'f6.o.3')).toBeUndefined();
    const proxied = new Proxy(job, {}) as CaseJob;
    expect(applyCaseReview(proxied, review).slides).toEqual(one.slides);
  });

  it('keeps a presenter’s name and student ID out of the case data, and flags any ID the model writes', async () => {
    const given = newCaseJob('c-2', [phys, bio], { course: 'CVS I', text: CASE_TEXT, presenter: { name: 'Somchai Jaidee', id: '6430012021', group: '7' } } as never);
    expect(JSON.stringify(given)).not.toMatch(/Somchai|6430012021/);
    const job = await run(gatewayWith(), given);
    const html = renderCase(CaseDoc.parse(caseDoc(job)), 'student');
    expect(html).toContain("window.ALI_PRESENTER = { name: '', id: '', group: '' };");
    expect(html).not.toMatch(/Somchai|6430012021/);
    const leaky = await run(gatewayWith({ f2: (w) => ({ ...w, slide: { ...w.slide, say: 'Presented by 6430012021.' } as CaseSlide }) }));
    expect(flagged(leaky)).toEqual(['high rule flag-rule-f2-1']);
    expect(leaky.flags[0]!.message).toContain('looks like a personal detail');
    expect(checkPublishGate(leaky.flags, leaky.reviews).ok).toBe(false);
  });

  it('sends a plan or a slide back with the rules it broke, and takes the tap slide only if it is the case verbatim', async () => {
    const badPlan = { ...plan, slides: plan.slides.map((s) => (s.id === 'tap' ? { ...s, pages: [page('phys', 9)] } : s)) };
    const gateway = gatewayWith({ tap: (w) => ({ ...w, slide: { ...(w.slide as Extract<CaseSlide, { kind: 'tap' }>), text: 'A man has a [[+cold leg]].' } }) }, [], [badPlan, plan]);
    const job = await run(gateway);
    const [first, second] = gateway.calls.filter((c) => c.task === 'case.plan');
    expect(textOf(first!)).not.toContain('does not exist');
    expect(textOf(second!)).toContain('The page phys 9 does not exist');
    expect(flagged(job)).toEqual(['high rule flag-rule-tap-1']);
    expect(job.flags[0]!.message).toContain('not the case verbatim');
  });

  it('rejects personal details and unrecorded addresses in plan title, lede, cover, sections and tags, while allowing opened URLs and case text', async () => {
    const unrecorded = 'https://unopened-in-plan.example/ref';
    const leakyPlan = {
      ...plan,
      title: `${plan.title} 6430012021`,
      lede: `${plan.lede} HN 123456`,
      cover: { ...plan.cover, say: `See ${unrecorded}.` },
      sections: plan.sections.map((s, i) => (i === 0 ? `${s} 1100700123456` : s)),
      slides: plan.slides.map((s, i) => (i === 0 ? { ...s, tag: `${s.tag} https://tag-leak.example/x` } : s)),
    };
    const repairGw = gatewayWith({}, [web], [leakyPlan, plan]);
    const repaired = await run(repairGw);
    const planCalls = repairGw.calls.filter((c) => c.task === 'case.plan');
    expect(planCalls).toHaveLength(2);
    expect(textOf(planCalls[1]!)).toContain('6430012021');
    expect(textOf(planCalls[1]!)).toContain('HN 123456');
    expect(textOf(planCalls[1]!)).toContain(unrecorded);
    expect(textOf(planCalls[1]!)).toContain('1100700123456');
    expect(textOf(planCalls[1]!)).toContain('https://tag-leak.example/x');
    expect(repaired.issues).toEqual([]);
    await expect(run(gatewayWith({}, [web], [leakyPlan, leakyPlan, leakyPlan]))).rejects.toThrow(/personal detail[\s\S]*address|address[\s\S]*personal detail/i);

    const allowedPlan = { ...plan, title: `${plan.title} HN 999888`, cover: { ...plan.cover, say: `Opened at ${WEB}.` } };
    const clean = await run(
      gatewayWith({ tap: (w) => ({ ...w, slide: { ...(w.slide as Extract<CaseSlide, { kind: 'tap' }>), text: `${(w.slide as Extract<CaseSlide, { kind: 'tap' }>).text} HN 999888` } }) }, [web], [allowedPlan]),
      newCaseJob('c-allow', [phys, bio], { course: FIXTURE.course, text: `${CASE_TEXT} HN 999888` }),
    );
    expect(clean.issues).toEqual([]);
  });

  it('falls back to the URL when an opened web page has an empty title, and wraps only https URLs in link tags', async () => {
    const httpUrl = 'http://legacy.example/ali-notes';
    const untitled = { url: WEB, title: '', text: web.text };
    const legacy = { url: httpUrl, title: 'Legacy guideline', text: 'Anticoagulation starts early.' };
    const planWithWeb = {
      ...plan,
      slides: plan.slides.map((s) => (s.id === 'q2' ? { ...s, pages: [page(WEB), page(httpUrl)] } : s)),
    };
    const gateway = gatewayWith({ q2: (w) => ({ ...w, cites: [page(WEB), page(httpUrl)] }) }, [untitled, legacy], [planWithWeb]);
    const job = await run(gateway);
    const doc = CaseDoc.parse(caseDoc(job));
    const sources = JSON.stringify(doc.slides[0]);
    const refs = JSON.stringify(doc.slides.find((s) => s.id === 'refs'));
    expect(sources).toContain(`["${WEB}","<a>${WEB}</a>"]`);
    expect(sources).toContain(`["Legacy guideline","${httpUrl}"]`);
    expect(refs).toContain(`${WEB}. <a>${WEB}</a>`);
    expect(refs).toContain(`Legacy guideline. ${httpUrl}`);
    const html = renderCase(doc, 'student');
    expect(html).not.toContain(`&lt;a&gt;${httpUrl}`);
    expect(html).toContain(httpUrl);
    expect(html).toContain(`href=\\"${WEB}\\"`);
  });

  it('marks truncated tap text, invented image files and schema doc issues as high severity', async () => {
    const firstSentence = `${CASE_TEXT.split('.')[0]!}.`;
    const gateway = recordedGateway({
      'case.web': [[]],
      'case.plan': [plan],
      'case.flow': () => ({ flow: { ...FIXTURE.flow, edges: [...FIXTURE.flow.edges, ['af', 'ghost_node'] as [string, string]] }, cites: [page('phys')] }),
      'case.slide': (request) => {
        const id = /Write slide ([\w-]+),/.exec(textOf(request))![1]!;
        const w = written(id);
        if (id === 'tap') return { ...w, slide: { ...(w.slide as Extract<CaseSlide, { kind: 'tap' }>), text: `[[+${firstSentence}]]` } };
        if (id === 'q2') return { ...w, slide: { ...w.slide, after: { file: 'invented.png', caption: 'x', source: 'x' } } as CaseSlide };
        if (id === 'f2') return { ...w, slide: { ...(w.slide as Extract<CaseSlide, { kind: 'flowtap' }>), reveals: ['missing_box'] } };
        return w;
      },
      'factcheck.evidence': (request) => ({
        verdicts: [...textOf(request).matchAll(/^- claim ([^\s:]+)/gm)].map((m) => ({ claim: m[1]!, verdict: 'supported', rationale: 'ok', quote: null, fix: null })),
      }),
    });
    const job = await run(gateway);
    expect(job.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slide: 'flow', severity: 'high' }),
        expect.objectContaining({ slide: 'tap', severity: 'high', message: expect.stringContaining('not the case verbatim') }),
        expect.objectContaining({ slide: 'q2', severity: 'high', message: expect.stringContaining('image file') }),
        expect.objectContaining({ slide: 'f2', severity: 'high' }),
      ]),
    );
    expect(job.issues.every((i) => i.severity === 'high')).toBe(true);
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(false);
  });

  it('stops on a talk longer than the slot, and refuses a course file called "case"', async () => {
    await expect(run(gatewayWith({}, [], [plan, plan, plan]), start({ minutes: 1 }))).rejects.toThrow(/over the 55 s the slot allows/);
    expect(() => newCaseJob('c-3', [file('case', 'x.pdf', ['x'])], { course: 'x', text: 'x' })).toThrow(/cannot be called "case"/);
  });

  it('resumes from the saved Job without writing a finished slide or re-checking settled Verdicts', async () => {
    const first = await run(gatewayWith());
    const stopped: CaseJob = { ...first, done: ['web', 'plan', 'flow'], slides: first.slides.map((s, i) => (i < 5 ? s : null)), verdicts: [] };
    const resumed = gatewayWith();
    const done = await run(resumed, stopped);
    expect(done.slides).toEqual(first.slides);
    expect(done.flags).toEqual(first.flags);
    expect(resumed.calls.filter((c) => c.task === 'case.slide')).toHaveLength(6);
    expect(resumed.calls.some((c) => c.task === 'case.plan' || c.task === 'case.flow')).toBe(false);
    // Retrying factcheck sends only claims whose Verdict was missing.
    const partial: CaseJob = { ...first, done: ['web', 'plan', 'flow', 'slides'], verdicts: first.verdicts.filter((v) => !v.claimId.startsWith('q2.')) };
    const retry = gatewayWith();
    await run(retry, partial);
    expect(retry.calls.filter((c) => c.task === 'factcheck.evidence')).toHaveLength(1);
    expect(textOf(retry.calls[0]!)).toContain('claim q2.');
  });

  it('asks again at once for a line the verifier left out, flags it high when left out again, and asks no third time on a retry (#245)', async () => {
    const id = caseClaims(await run(gatewayWith()))[0]!.claim.id;
    const gateway = gatewayWith({}, [], [plan], [id]);
    const first = await run(gateway);
    expect(gateway.calls.filter((c) => c.task === 'factcheck.evidence').flatMap(claimIds).filter((x) => x === id)).toHaveLength(2);
    expect(first.flags.find((f) => f.claimId === id)).toMatchObject({ severity: 'high', message: expect.stringContaining('returned no verdict') });
    expect(factcheckReport(first.verdicts, first.flags, first.reviews)).toMatchObject({ unchecked: 1 });
    expect(checkPublishGate(first.flags, first.reviews).ok).toBe(false);
    const retry = gatewayWith();
    await run(retry, { ...first, done: first.done.filter((s) => s !== 'factcheck') });
    expect(retry.calls.filter((c) => c.task === 'factcheck.evidence')).toEqual([]);
  });

  it('reads the medium Flag that code before #245 saved for a line the verifier left out as high, so publishing waits for its Review', async () => {
    const line = caseClaims(await run(gatewayWith()))[0]!.claim.id;
    const done = await run(gatewayWith({}, [], [plan], [line]));
    // As code before #245 saved it, and as this browser loads it: the stand-in's Flag medium.
    const id = done.flags.find((f) => f.claimId === line)!.id;
    const old = CaseJob.parse(JSON.parse(JSON.stringify({ ...done, flags: done.flags.map((f) => (f.id === id ? { ...f, severity: 'medium' } : f)) })));
    const review = (flagId: string): Review => ({ flagId, decision: 'reject', reviewer: 'Ploy', at: '2026-12-08T09:00:00.000Z' });
    const others = old.flags.filter((f) => f.id !== id).map((f) => review(f.id));
    expect(checkPublishGate(old.flags, others)).toMatchObject({ ok: false, blocking: [{ id, severity: 'high' }] });
    expect(checkPublishGate(old.flags, [...others, review(id)]).ok).toBe(true);
  });

  it('fact-checks refs-styled lists on model slides, cover.say, table.caption, search.heading, trace labels and poll options', async () => {
    const gateway = recordedGateway({
      'case.web': [[]],
      'case.plan': [plan],
      'case.flow': [{ flow: FIXTURE.flow, cites: [page('phys')] }],
      'case.slide': (request) => {
        const id = /Write slide ([\w-]+),/.exec(textOf(request))![1]!;
        const w = written(id);
        if (id === 'end') {
          return {
            ...w,
            slide: {
              ...(w.slide as Extract<CaseSlide, { kind: 'end' }>),
              body: [
                { block: 'list', style: 'refs', items: ['Invented claim hidden in a refs list'] },
                { block: 'table', caption: 'Key hemodynamic table caption', head: ['Sign'], rows: [['Cold limb']] },
                { block: 'search', heading: 'PubMed strategy heading', items: ['acute limb ischemia'], text: 'Searched guidelines.' },
              ],
            },
          };
        }
        return w;
      },
      'factcheck.evidence': (request) => ({
        verdicts: [...textOf(request).matchAll(/^- claim ([^\s:]+)/gm)].map((m) =>
          m[1] === 'end.body.0.items.0'
            ? { claim: m[1]!, verdict: 'contradicted', rationale: 'Not in evidence.', quote: null, fix: null }
            : { claim: m[1]!, verdict: 'supported', rationale: 'ok', quote: null, fix: null },
        ),
      }),
    });
    const job = await run(gateway);
    const claims = caseClaims(job);
    const byId = new Map(claims.map((c) => [c.claim.id, c]));

    // FAIL 1: refs-styled list on a model-written slide produces a Claim and a Flag closing the gate.
    expect(byId.get('end.body.0.items.0')?.claim.text).toContain('Invented claim hidden in a refs list');
    expect(job.flags.some((f) => f.claimId === 'end.body.0.items.0' && f.severity === 'high')).toBe(true);
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(false);

    // FAIL 3: cover.say, table.caption, and search.heading all produce Claims with Citations.
    expect(byId.get('cover.say')?.claim.text).toContain(plain(plan.cover.say));
    expect(byId.get('cover.say')?.claim.citations.length).toBeGreaterThan(0);
    expect(byId.get('end.body.1.caption')?.claim.text).toContain('Key hemodynamic table caption');
    expect(byId.get('end.body.2.heading')?.claim.text).toContain('PubMed strategy heading');

    // Note 4: trace note Claim includes t.t in context.
    const traceSlide = slideOf('f7') as Extract<CaseSlide, { kind: 'trace' }>;
    const t0 = traceSlide.traces[0]!;
    expect(byId.get('f7.traces.0.note')?.claim.text).toBe(`${plain(t0.note)} (${plain(t0.t)}, slide “${plain(traceSlide.title)}”)`);

    // Note 5: poll and flowpoll answer Claims include the option list.
    const pollSlide = slideOf('q2') as Extract<CaseSlide, { kind: 'poll' }>;
    const flowpollSlide = slideOf('f3') as Extract<CaseSlide, { kind: 'flowpoll' }>;
    expect(byId.get(`q2.o.${pollSlide.a}`)?.claim.text).toContain(`Options: A. ${plain(pollSlide.o[0]!)}; B. ${plain(pollSlide.o[1]!)}`);
    expect(byId.get(`f3.o.${flowpollSlide.a}`)?.claim.text).toContain(`Options: A. ${plain(flowpollSlide.o[0]!)}; B. ${plain(flowpollSlide.o[1]!)}`);

    // Approving a review edit on cover.say writes back cleanly into plan.cover.say.
    const coverFlag = { id: 'flag-cover.say', origin: 'verifier' as const, severity: 'high' as const, kind: 'contradicted' as const, message: 'Cover: wrong', claimId: 'cover.say', suggestion: `Fixed intro (slide "${plain(plan.title)}")` };
    const reviewed = applyCaseReview({ ...job, flags: [...job.flags, coverFlag] }, { flagId: 'flag-cover.say', decision: 'approve', reviewer: 'Presenter', at: '2026-12-06T10:00:00.000Z' });
    expect(reviewed.plan!.cover.say).toBe('Fixed intro');
  });

  it('does not crash factcheckCase on a malformed flow edge or out-of-range poll answer index, and closes the publish gate with high Flags', async () => {
    const gateway = recordedGateway({
      'case.web': [[]],
      'case.plan': [plan],
      'case.flow': () => ({ flow: { ...FIXTURE.flow, edges: [...FIXTURE.flow.edges, ['af', 'ghost_node'] as [string, string]] }, cites: [page('phys')] }),
      'case.slide': (request) => {
        const id = /Write slide ([\w-]+),/.exec(textOf(request))![1]!;
        const w = written(id);
        if (id === 'q2') return { ...w, slide: { ...(w.slide as Extract<CaseSlide, { kind: 'poll' }>), a: 9 } };
        return w;
      },
      'factcheck.evidence': (request) => ({
        verdicts: [...textOf(request).matchAll(/^- claim ([^\s:]+)/gm)].map((m) => ({ claim: m[1]!, verdict: 'supported', rationale: 'ok', quote: null, fix: null })),
      }),
    });
    const job = await run(gateway);
    const claims = caseClaims(job);
    expect(claims.some((c) => c.claim.id === 'q2.o.9')).toBe(false);
    expect(claims.some((c) => c.claim.id === `flow.e${FIXTURE.flow.edges.length}`)).toBe(false);
    expect(job.flags.some((f) => f.origin === 'rule' && f.severity === 'high' && f.message.includes('ghost_node'))).toBe(true);
    expect(job.flags.some((f) => f.origin === 'rule' && f.severity === 'high' && f.message.includes('the answer is not one of the options'))).toBe(true);
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(false);
  });

  it('keeps an https published URL on CaseJob and drops non-http(s) URLs on parse', () => {
    const base = start();
    const ok = CaseJob.parse({ ...base, published: { url: ADDRESS, at: '2026-12-07T00:00:00.000Z' } });
    expect(ok.published?.url).toBe(ADDRESS);
    const bad = CaseJob.parse({ ...base, published: { url: 'javascript:alert(1)', at: '2026-12-07T00:00:00.000Z' } });
    expect(bad.published).toBeUndefined();
  });
});

describe('a slide a fallback writer wrote (#181)', () => {
  // The plan and the flowchart are written; the real gateway writes each slide, then the fact-check runs.
  const reply = (body: string) => (checking(body) ? supportedIn(body) : written(/Write slide ([\w-]+),/.exec(body)![1]!));
  const writingF6 = (body: string) => body.includes('Write slide f6,');
  const run = async (declines?: (body: string) => boolean) => {
    const flowed = await runCase(start(), deps(gatewayWith()), 'flow');
    const { gateway, sent } = bestCloud(reply, declines);
    return { sent, job: await runCase(flowed, deps(gateway)) };
  };
  const F6 = ['f6.say', 'f6.why.0', 'f6.why.1', 'f6.o.3'];
  const toGoogle = (sent: Array<{ host: string; body: string }>) => sent.filter((s) => s.host === GOOGLE).flatMap((s) => claimsIn(s.body));
  /** Which model checked each Claim, "none" for a stand-in, beside what `model` says of each slide's group. */
  const checkedBy = (job: CaseJob) => Object.fromEntries(job.verdicts.map((v) => [v.claimId, v.model]));
  const expected = (job: CaseJob, model: (group: string) => string) => Object.fromEntries(caseClaims(job).map((c) => [c.claim.id, model(c.group)]));
  const CLAUDE = 'anthropic:claude-opus-5-5';
  const GEMINI = 'google:gemini-4-carbon';

  it('has the slide Gemini wrote from Claude’s plan and flowchart checked by no model, and every other part by the Preset’s verifier', async () => {
    const { sent, job } = await run(writingF6);
    expect(job.log.filter((e) => e.kind === 'fallback').map((e) => [e.stage, e.message])).toEqual([['slides', 'Claude Opus 5.5 · high effort declined; Knowsis retried it on Gemini 4 Carbon · high effort.']]);
    expect(caseClaims(job).filter((c) => c.group === 'f6').map((c) => c.claim.id)).toEqual(F6);
    expect(checkedBy(job)).toEqual(expected(job, (group) => (group === 'f6' ? 'none' : GEMINI)));
    expect(toGoogle(sent).filter((id) => F6.includes(id))).toEqual([]);
  });

  it('flags each Claim of that slide high, and keeps the publish gate closed, when Claude declines to check it too', async () => {
    const { sent, job } = await run((body) => writingF6(body) || checking(body));
    expect(job.flags.map((f) => [f.claimId, f.severity, f.message.endsWith('No model from another family could check this; a person must.')])).toEqual(F6.map((id) => [id, 'high', true]));
    expect(checkPublishGate(job.flags, job.reviews)).toEqual({ ok: false, blocking: job.flags });
    expect(toGoogle(sent).filter((id) => F6.includes(id))).toEqual([]);
  });

  const replies = (body: string) => (body.includes('You plan a graded') ? plan : body.includes('You write the mechanism flowchart') ? { flow: FIXTURE.flow, cites: [page('phys')] } : reply(body));
  it.each([
    ['plan', 'You plan a graded', (group: string) => (group === 'cover' ? CLAUDE : 'none')],
    ['flow', 'You write the mechanism flowchart', (group: string) => (group === 'cover' ? GEMINI : 'none')],
  ])('has what Gemini wrote in the %s Stage checked by Claude only where Claude wrote none of its text', async (stage, prompt, model) => {
    const { gateway } = bestCloud(replies, (body) => body.includes(prompt));
    const job = await runCase({ ...start(), done: ['web'] }, deps(gateway));
    expect(job.log.filter((e) => e.kind === 'fallback').map((e) => e.stage)).toEqual([stage]);
    expect(checkedBy(job)).toEqual(expected(job, model));
  });

  it('sends back a plan that names a slide “cover”, the plan’s own cover, so the slide Gemini wrote is checked by no model', async () => {
    // The planner names the bonus slide qekg "cover", then gives it back its own id when told the id is reserved.
    const covered = { ...plan, slides: plan.slides.map((s) => (s.id === 'qekg' ? { ...s, id: 'cover' } : s)) };
    const planning = (body: string) =>
      body.includes('You plan a graded') ? (body.includes('Your last answer broke these rules') ? plan : covered)
      : /Write slide cover,/.test(body) ? written('qekg')
      : replies(body);
    // Claude declines that slide under either id, so Gemini writes it.
    const { gateway, sent } = bestCloud(planning, (body) => /Write slide (cover|qekg),/.test(body));
    const job = await runCase({ ...start(), done: ['web'] }, deps(gateway));
    const slide = job.log.find((e) => e.kind === 'fallback')!.unit!;
    expect(checkedBy(job)).toEqual(expected(job, (group) => (group === slide ? 'none' : GEMINI)));
    expect(toGoogle(sent).filter((id) => id.startsWith(`${slide}.`))).toEqual([]);
    expect(sent.filter((s) => s.body.includes('You plan a graded')).map((s) => s.body.includes('The slide id cover repeats or is reserved'))).toEqual([false, true]);
  });

  it('has the slide “cover” Gemini wrote checked by no model in a case older code saved after a plan that names a slide “cover”', async () => {
    // Older code let the planner name the bonus slide qekg "cover", and a case it saved after the plan Stage can be continued.
    const covered = { ...plan, slides: plan.slides.map((s) => (s.id === 'qekg' ? { ...s, id: 'cover' } : s)) };
    const saved = CaseJob.parse({ ...start(), done: ['web', 'plan'], plan: covered, slides: covered.slides.map(() => null) });
    const writing = (body: string) => (/Write slide cover,/.test(body) ? written('qekg') : replies(body));
    const { gateway, sent } = bestCloud(writing, (body) => /Write slide cover,/.test(body));
    const job = await runCase(saved, deps(gateway));
    expect(job.log.filter((e) => e.kind === 'fallback').map((e) => e.unit)).toEqual(['cover']);
    expect(checkedBy(job)).toEqual(expected(job, (group) => (group === 'cover' ? 'none' : GEMINI)));
    expect(toGoogle(sent).filter((id) => id.startsWith('cover.'))).toEqual([]);
    expect(checkPublishGate(job.flags, job.reviews).ok).toBe(false);
  });

  it('has no model check any Claim of a case logged before units existed, when a fallback wrote any of it', async () => {
    const { job: checked } = await run(writingF6);
    const before: CaseJob = { ...checked, done: checked.done.filter((s) => s !== 'factcheck'), verdicts: [], log: checked.log.filter((e) => e.stage !== 'factcheck').map(({ unit: _, ...e }) => e) };
    const { gateway, sent } = bestCloud(reply);
    const job = await runCase(before, deps(gateway));
    expect(checkedBy(job)).toEqual(expected(job, () => 'none'));
    expect(sent).toEqual([]);
  });

  // The case as older code left a fact-check it began: Gemini checked every Claim, whoever wrote it.
  const olderCheck = (job: CaseJob): CaseJob => ({
    ...job,
    done: job.done.filter((s) => s !== 'factcheck'),
    verdicts: job.verdicts.map((v) => ({ ...v, verdict: 'supported', model: GEMINI, rationale: 'The page states it.', quote: null, fix: null })),
  });
  it.each([
    ['slide f6', async () => (await run(writingF6)).job, (group: string) => (group === 'f6' ? 'none' : GEMINI), []],
    ['plan', () => runCase({ ...start(), done: ['web'] }, deps(bestCloud(replies, (body) => body.includes('You plan a graded')).gateway)), (group: string) => (group === 'cover' ? CLAUDE : 'none'), ['cover']],
  ])('asks again for each Claim written from the %s Gemini wrote that an older fact-check had Gemini check, and keeps its Verdicts on the rest', async (_, checkOnce, model, asked) => {
    const done = await checkOnce();
    const { gateway, sent } = bestCloud(replies);
    const job = await runCase(olderCheck(done), deps(gateway));
    expect(sent.map((s) => [s.host, claimsIn(s.body)])).toEqual(asked.map((group) => ['api.anthropic.com', caseClaims(job).filter((c) => c.group === group).map((c) => c.claim.id)]));
    expect(checkedBy(job)).toEqual(expected(job, model));
  });

  it('sends the fact-check’s requests as before, one per slide, all to the Preset’s verifier, when no fallback wrote any part', async () => {
    const { sent, job } = await run();
    expect(job.log.filter((e) => e.kind === 'fallback')).toEqual([]);
    const groups = [...new Set(caseClaims(job).map((c) => c.group))];
    expect(groups).toEqual(['cover', 'flow', 'tap', 'q2', 'f2', 'f3', 'f5', 'f6', 'f7', 'l1', 'end', 'qekg', 'recall']);
    expect(sent.filter((s) => checking(s.body)).map((s) => [s.host, claimsIn(s.body)])).toEqual(
      groups.map((group) => [GOOGLE, caseClaims(job).filter((c) => c.group === group).map((c) => c.claim.id)]),
    );
  });
});
