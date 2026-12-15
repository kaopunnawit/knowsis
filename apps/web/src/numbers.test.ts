import { describe, expect, it } from 'vitest';
import { madeLine, numbersLine } from './numbers.ts';

const free = { usd: 0, unpriced: [] as string[] };
const n = (over: Partial<Parameters<typeof numbersLine>[0]> = {}) => ({ ms: 4 * 60_000, checked: 212, flags: 3, cost: { usd: 0.384, unpriced: [] as string[] }, stoodIn: [], ...over });

describe('the line of numbers on a finished handout', () => {
  it('joins time, claims, Flags and cost', () => {
    expect(numbersLine(n())).toBe('Made in 4 min · 212 claims checked · 3 Flags · about $0.38 at list prices');
  });

  it('rounds the time to the nearest minute and says so under a minute', () => {
    expect(numbersLine(n({ ms: 59_999 }))).toContain('Made in under a minute · ');
    expect(numbersLine(n({ ms: 60_000 }))).toContain('Made in 1 min · ');
    expect(numbersLine(n({ ms: 89_999 }))).toContain('Made in 1 min · ');
    expect(numbersLine(n({ ms: 150_000 }))).toContain('Made in 3 min · ');
  });

  it('leaves the time out when none was kept', () => {
    expect(numbersLine(n({ ms: undefined }))).toBe('212 claims checked · 3 Flags · about $0.38 at list prices');
  });

  it('leaves the claims out for a Job with no Verdicts, as a Lecture is', () => {
    expect(numbersLine(n({ checked: undefined }))).toBe('Made in 4 min · 3 Flags · about $0.38 at list prices');
  });

  it('says claim and Flag in the singular, and no Flags for none', () => {
    expect(numbersLine(n({ checked: 1, flags: 1 }))).toContain('1 claim checked · 1 Flag · ');
    expect(numbersLine(n({ flags: 0 }))).toContain('212 claims checked · no Flags · ');
  });

  it('shows the cost to the cent, and under a cent says so', () => {
    expect(numbersLine(n({ cost: { usd: 12.345, unpriced: [] } }))).toMatch(/about \$12\.35 at list prices$/);
    expect(numbersLine(n({ cost: { usd: 0.004, unpriced: [] } }))).toMatch(/under \$0\.01 at list prices$/);
  });

  it('says no model cost when nothing was paid for', () => {
    expect(numbersLine(n({ cost: free }))).toMatch(/ · no model cost$/);
  });

  it('names the models with no price instead of a wrong sum', () => {
    expect(numbersLine(n({ cost: { usd: 0.5, unpriced: ['openai:a', 'openai:b'] } }))).toMatch(/ · cost unknown for openai:a, openai:b$/);
  });

  it('ends by naming each model that answered in place of a Role’s own, and how many of each Role’s requests', () => {
    const stoodIn = [
      { from: 'chatgpt:gpt-6.2-sol', to: 'chatgpt:gpt-6-luna', times: { writer: 3, verifier: 2 } },
      { from: 'chatgpt:gpt-6.2-sol', to: 'chatgpt:a-model-of-tomorrow', times: { planner: 1 } },
      { from: 'google:gemini-4-carbon', to: 'google:gemini-4-neon', times: { vision: 1, writer: 4, verifier: 1 } },
    ];
    expect(numbersLine(n({ cost: free, stoodIn }))).toBe(
      'Made in 4 min · 212 claims checked · 3 Flags · no model cost · GPT-6 Luna answered 3 writing requests for GPT-6.2 Sol, and 2 checking requests · a-model-of-tomorrow answered 1 planning request for GPT-6.2 Sol · Gemini 4 Neon answered 1 page-reading request for Gemini 4 Carbon, 4 writing requests, and 1 checking request',
    );
  });
});

describe('the line on Home of what this browser has made', () => {
  const m = (kind: Parameters<typeof madeLine>[0][number]['kind'], checked: number | undefined, flags: number) => ({ kind, checked, flags });

  it('says nothing when nothing is made', () => {
    expect(madeLine([])).toBeUndefined();
  });

  it('names one Job, one claim and one Flag in the singular', () => {
    expect(madeLine([m('handout', 1, 1)])).toBe('Made in this browser: 1 handout · 1 claim checked · 1 Flag');
  });

  it("lists the kinds in the Library's order with their counts, and adds up claims and Flags", () => {
    const made = [m('lecture', undefined, 2), m('deck', 148, 0), m('handout', 212, 3), m('handout', 1480, 32), m('spot', 0, 0), m('case', 10, 0)];
    expect(madeLine(made)).toBe('Made in this browser: 2 handouts, 1 deck, 1 lecture, 1 case and 1 spot test · 1,850 claims checked · 37 Flags');
  });

  it('joins two kinds with "and"', () => {
    expect(madeLine([m('deck', 5, 0), m('spot', 5, 0), m('spot', 5, 0)])).toBe('Made in this browser: 1 deck and 2 spot tests · 15 claims checked · no Flags');
  });

  it('leaves the claims out when only lectures are made, which count none', () => {
    expect(madeLine([m('lecture', undefined, 0), m('lecture', undefined, 0)])).toBe('Made in this browser: 2 lectures · no Flags');
  });
});
