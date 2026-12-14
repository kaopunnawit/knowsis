import { type ProviderId, automaticRoles } from '@knowsis/ai';
import { describe, expect, it } from 'vitest';
import { HOW, START } from './how.ts';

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
