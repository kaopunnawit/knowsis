import { expect, it } from 'vitest';
import { HOSTED_MODELS } from '../../../api/_proxy.ts';
import { automaticRoles } from './automatic.ts';

// Knowsis's Claude runs Automatic on Anthropic alone, and its function relays only the models that Automatic uses there.
// Spares are left out: the hosted plan moves to none, since the function does not allow Opus.
it('lets the function relay exactly the Claude models Automatic’s Roles and fallbacks use on Anthropic, no more and no fewer', () => {
  const { roles, fallbacks } = automaticRoles(new Set(['anthropic']));
  const used = new Set([...Object.values(roles), ...Object.values(fallbacks)].map((choice) => choice.model));
  expect(new Set(HOSTED_MODELS)).toEqual(used);
});
