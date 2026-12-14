import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimRoom, ensureRoom } from './storage.ts';

const MB = 2 ** 20;
const browser = (storage: unknown) => vi.stubGlobal('navigator', { storage });

afterEach(() => vi.unstubAllGlobals());

describe('claimRoom', () => {
  const room = { estimate: async () => ({ quota: 500 * MB, usage: 100 * MB }), persist: async () => true };

  it('lets files through when about 2.1 times their bytes fits what is left', async () => {
    browser(room);
    await expect(claimRoom(190 * MB)).resolves.toBeUndefined();
  });

  it('refuses files that will not fit, with both sizes and what to do', async () => {
    browser(room);
    await expect(claimRoom(200 * MB)).rejects.toThrow(
      'Knowsis needs about 420 MB to read these files, but this browser has only 400 MB left for it, so nothing was read. Delete Jobs in the Library, or free disk space, then try again.',
    );
  });

  it('goes on as before when the browser cannot say what is left', async () => {
    for (const storage of [undefined, {}, { estimate: async () => ({}) }, { estimate: async () => ({ quota: 0, usage: 0 }) }, { estimate: async () => Promise.reject(new Error('no')) }]) {
      browser(storage);
      await expect(claimRoom(10_000 * MB)).resolves.toBeUndefined();
    }
  });

  it('asks the browser to keep this storage, and a refusal or a failure changes nothing', async () => {
    for (const persist of [vi.fn(async () => true), vi.fn(async () => false), vi.fn(async () => Promise.reject(new Error('no')))]) {
      browser({ ...room, persist });
      await expect(claimRoom(MB)).resolves.toBeUndefined();
      expect(persist).toHaveBeenCalledTimes(1);
    }
  });
});

describe('ensureRoom', () => {
  it('names what the room is for and what was not done', async () => {
    browser({ estimate: async () => ({ quota: 5 * MB, usage: 4.5 * MB }) });
    await expect(ensureRoom(2 * MB, 'to save this handout’s work', 'no model was asked')).rejects.toThrow(
      'Knowsis needs about 2 MB to save this handout’s work, but this browser has only 0 MB left for it, so no model was asked.',
    );
  });
});
