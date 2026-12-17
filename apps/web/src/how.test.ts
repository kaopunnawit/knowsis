import { type ProviderId, automaticRoles } from '@knowsis/ai';
import { afterEach, describe, expect, it } from 'vitest';
import { hosted } from './hosted.ts';
import { HOW, START, shown } from './how.ts';

const sameFamily = (...connected: ProviderId[]) => automaticRoles(new Set(connected)).sameFamily;
/** The sentences that say when the check comes from another AI family. */
const says = [...HOW.deck, ...HOW.handout, ...START].filter((step) => step.text.includes('another AI family'));

describe('the words on when the check comes from another AI family', () => {
  it('are true of Automatic: two keys check in the writer’s family, and OpenRouter alone does not', () => {
    for (const pair of [['anthropic', 'openai'], ['anthropic', 'google'], ['openai', 'google']] as const) expect(sameFamily(...pair), pair.join(' and ')).toBe(true);
    expect(sameFamily('openrouter')).toBe(false);
  });

  it.each(says.map((step) => [step.title, step.text] as const))('%s: name OpenRouter alone and picking a checker, and never two keys', (_title, text) => {
    expect(text).toMatch(/OpenRouter is the only AI you connect/);
    expect(text).toMatch(/pick a checker from another family/);
    expect(text).not.toMatch(/two AI keys/i);
  });

  it('are in the three places that carry them', () => {
    expect(says).toHaveLength(3);
  });
});

describe('the steps on Knowsis’s Claude, where there is nothing to connect', () => {
  afterEach(() => void (hosted.state = 'checking'));
  const give = (pillar: keyof typeof HOW) => shown(HOW[pillar][0]!).text;

  it('ask for no AI connection or key before a person starts, and the Guide’s first step says there is nothing to connect', () => {
    hosted.state = 'on';
    for (const pillar of ['lecture', 'deck', 'handout'] as const) expect(give(pillar), pillar).not.toMatch(/connection|\bkey\b/i);
    expect(give('lecture')).toMatch(/Knowsis App running on this computer/);
    expect(shown(START[0]!)).toMatchObject({ title: 'Nothing to connect', to: START[0]!.to, link: 'Open AI connections' });
    expect(shown(START[0]!).text).not.toMatch(/^Sign in|add a key from/);
  });

  it('are the same words as before off the website, and a step with no hosted words never changes', () => {
    for (const state of ['checking', 'off'] as const) {
      hosted.state = state;
      expect(HOW.deck.map(shown)).toEqual(HOW.deck);
      expect(START.map(shown)).toEqual(START);
    }
    hosted.state = 'on';
    const plain = HOW.deck.filter((step) => !step.hosted);
    expect(plain.map(shown)).toEqual(plain);
  });

  it('say nothing of "this website", so they are true in the Knowsis App while Knowsis’s Claude runs there too', () => {
    for (const step of [...HOW.lecture, ...HOW.deck, ...HOW.handout, ...START]) if (step.hosted) expect(step.hosted.text, step.title).not.toMatch(/this website/i);
  });

  it('say the checker is Claude too, and no step says another AI family', () => {
    hosted.state = 'on';
    for (const step of [...HOW.lecture, ...HOW.deck, ...HOW.handout, ...START].map(shown)) expect(step.text, step.title).not.toMatch(/another AI family/);
    for (const pillar of ['deck', 'handout'] as const) expect(HOW[pillar].map(shown).map((step) => step.text).join(' '), pillar).toMatch(/the checker is Claude too, the same AI family as the writer/);
  });
});
