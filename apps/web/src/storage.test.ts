import { afterEach, describe, expect, it, vi } from 'vitest';

/** A file's pages are its name's number, as pdf.js would count them: `deck-80.pdf` has 80, and `broken.pdf` cannot be opened. */
vi.mock('./pdf.ts', () => ({ countPages: async (files: File[]) => files.map((f) => Number(/-(\d+)\.pdf$/.exec(f.name)?.[1]) || undefined) }));
const { claimRoom, ensureRoom } = await import('./storage.ts');

const MB = 2 ** 20;
const browser = (storage: unknown) => vi.stubGlobal('navigator', { storage });
/** A file that says how big it is, so a test of 12 decks of 16 MB holds none of it. */
const file = (name: string, mb: number) => Object.defineProperty(new File([], name, { type: 'application/pdf' }), 'size', { value: mb * MB });
const decks = (count: number, name: string, mb: number) => Array.from({ length: count }, () => file(name, mb));
const FEWER = 'Delete Jobs in the Library, free disk space, or queue fewer PDFs at a time, then try again.';

afterEach(() => vi.unstubAllGlobals());

describe('claimRoom', () => {
  const room = (leftMb: number) => ({ estimate: async () => ({ quota: (100 + leftMb) * MB, usage: 100 * MB }), persist: async () => true });

  it('counts a text-heavy deck by its pages, not its bytes: 12 decks of 80 slides in 0.25 MB PDFs need about 285 MB', async () => {
    browser(room(250));
    await expect(claimRoom(decks(12, 'text-80.pdf', 0.25), [])).rejects.toThrow(`Knowsis needs about 285 MB to read these files, but this browser has only 250 MB left for it, so nothing was read. ${FEWER}`);
    browser(room(290));
    await expect(claimRoom(decks(12, 'text-80.pdf', 0.25), [])).resolves.toBeUndefined();
  });

  it('counts an image-heavy deck by its PDF and its pages: 12 decks of 80 slides in 16 MB PDFs need about 474 MB', async () => {
    browser(room(400));
    await expect(claimRoom(decks(12, 'photos-80.pdf', 16), [])).rejects.toThrow('Knowsis needs about 474 MB to read these files, but this browser has only 400 MB left for it');
  });

  it('counts a PDF that cannot be opened by its bytes, 2.1 times, and leaves the read to say why it cannot be read', async () => {
    browser(room(200));
    await expect(claimRoom([...decks(2, 'text-10.pdf', 0), file('broken.pdf', 100)], [])).rejects.toThrow('Knowsis needs about 216 MB to read these files, but this browser has only 200 MB left for it');
    browser(room(220));
    await expect(claimRoom([...decks(2, 'text-10.pdf', 0), file('broken.pdf', 100)], [])).resolves.toBeUndefined();
  });

  it('counts the papers of a block once, by their bytes, however many lectures there are', async () => {
    browser(room(0));
    // 12 lectures of 1 page and 1 MB, and 10 MB of papers: 12 x 1.29 MB + 21 MB, not 12 x 21 MB more.
    await expect(claimRoom(decks(12, 'slide-1.pdf', 1), [file('AC72.pdf', 10)])).rejects.toThrow('Knowsis needs about 37 MB to read these files');
  });

  it('offers a block fewer PDFs at a time, and a single lecture only what it can do', async () => {
    browser(room(0));
    await expect(claimRoom(decks(2, 'slide-1.pdf', 1), [])).rejects.toThrow(FEWER);
    await expect(claimRoom(decks(1, 'slide-1.pdf', 1), [])).rejects.toThrow(/so nothing was read\. Delete Jobs in the Library, or free disk space, then try again\.$/);
  });

  it('never says less than 0 MB is left, when the browser already holds more than its quota', async () => {
    browser({ estimate: async () => ({ quota: 100 * MB, usage: 130 * MB }) });
    await expect(claimRoom(decks(2, 'slide-1.pdf', 1), [])).rejects.toThrow('but this browser has only 0 MB left for it');
  });

  it('goes on as before when the browser cannot say what is left', async () => {
    for (const storage of [undefined, {}, { estimate: async () => ({}) }, { estimate: async () => ({ quota: 0, usage: 0 }) }, { estimate: async () => Promise.reject(new Error('no')) }]) {
      browser(storage);
      await expect(claimRoom(decks(12, 'photos-80.pdf', 16), [])).resolves.toBeUndefined();
    }
  });

  it('asks the browser to keep this storage, and a refusal or a failure changes nothing', async () => {
    for (const persist of [vi.fn(async () => true), vi.fn(async () => false), vi.fn(async () => Promise.reject(new Error('no')))]) {
      browser({ ...room(500), persist });
      await expect(claimRoom(decks(1, 'slide-1.pdf', 1), [])).resolves.toBeUndefined();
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
