import { afterEach, describe, expect, it, vi } from 'vitest';

const { readPlan } = vi.hoisted(() => ({ readPlan: vi.fn(async () => true) }));
vi.mock('./chatgpt.ts', () => ({ readPlan }));

import { detectCompanion, local, oldApp, oldAppCause, splitBrowsers } from './companion.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('./app-download.ts');
});

it('reads the ChatGPT plan once a Companion answers, again once it is gone, and asks nothing more when none ever answered', async () => {
  const asked: string[] = [];
  let running = false;
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url.replace('http://127.0.0.1:8780', ''));
    if (!running) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(url.endsWith('/health') ? { version: '0.1.0' } : { gpus: [], auto: null, whisperCpp: [] }));
  });
  await detectCompanion();
  await vi.dynamicImportSettled();
  expect(asked).toEqual(['/health']);
  expect(readPlan).not.toHaveBeenCalled();

  running = true;
  await detectCompanion();
  await vi.dynamicImportSettled();
  expect(readPlan).toHaveBeenCalledTimes(1);

  // Read once more when the Companion stops, which forgets the plan (chatgpt.ts).
  running = false;
  await detectCompanion();
  await vi.dynamicImportSettled();
  expect(readPlan).toHaveBeenCalledTimes(2);
});

it('in the Knowsis App asks the App at the page’s own address, and a check that fails says nothing of getting the App and is tried again', async () => {
  vi.useFakeTimers();
  vi.stubEnv('MODE', 'app');
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:8795' });
  vi.resetModules();
  try {
    const app = await import('./companion.ts');
    const asked: string[] = [];
    let up = false;
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      if (!up) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(url.endsWith('/health') ? { version: '0.1.4' } : { gpus: [], auto: null, whisperCpp: [] }));
    });
    await app.detectCompanion();
    expect(asked).toEqual(['http://127.0.0.1:8795/health']);
    expect(app.local.checked).toBe(false);
    expect(app.local.reach).toBeUndefined();
    up = true;
    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(() => expect(app.local).toMatchObject({ checked: true, version: '0.1.4' }));
    expect(asked.slice(0, 2)).toEqual(['http://127.0.0.1:8795/health', 'http://127.0.0.1:8795/health']);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('ends once the Companion’s health and plan are read, and what it can transcribe with follows (#431)', async () => {
  readPlan.mockClear();
  // The Knowsis App's first answer about this computer's video card can take seconds.
  let answer = (_: Response) => {};
  const capabilities = new Promise<Response>((go) => (answer = go));
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('/capabilities') ? capabilities : new Response(JSON.stringify({ version: '0.1.0' }))));
  const ended = await Promise.race([detectCompanion().then(() => 'ended'), new Promise((wait) => setTimeout(() => wait('waiting'), 100))]);
  expect(ended).toBe('ended');
  expect(local.version).toBe('0.1.0');
  expect(readPlan).toHaveBeenCalledTimes(1);
  expect(local.capabilities).toBeUndefined();
  answer(new Response(JSON.stringify({ gpus: [], auto: 'faster-whisper-cpu', whisperCpp: [] })));
  await vi.waitFor(() => expect(local.capabilities).toMatchObject({ auto: 'faster-whisper-cpu' }));
});

it('a check that ends after a later one found the Companion does not undo what that one found', async () => {
  // The first request is held, as Chrome holds one while its question is open; the Companion answers the second.
  let end = (_: Error) => {};
  const held = new Promise<Response>((_, reject) => (end = reject));
  let asked = 0;
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/health') && ++asked === 1 ? held : new Response(JSON.stringify(url.endsWith('/health') ? { version: '0.1.0' } : { gpus: [], auto: null, whisperCpp: [] })),
  );
  const first = detectCompanion();
  await detectCompanion();
  expect(local.version).toBe('0.1.0');
  end(new DOMException('The operation timed out.', 'TimeoutError'));
  await first;
  expect(local.version).toBe('0.1.0');
});

it('a check that a later one overtook ends when that one ends, so whoever waited for it does not act on half an answer (#411)', async () => {
  readPlan.mockClear();
  let end = (_: Error) => {};
  const held = new Promise<Response>((_, reject) => (end = reject));
  // The plan is read slowly: a person signed in with ChatGPT must not be asked to connect an AI meanwhile.
  let planRead = () => {};
  readPlan.mockImplementationOnce(() => new Promise<boolean>((done) => (planRead = () => done(true))));
  let asked = 0;
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/health') && ++asked === 1 ? held : new Response(JSON.stringify(url.endsWith('/health') ? { version: '0.1.0' } : { gpus: [], auto: null, whisperCpp: [] })),
  );
  let firstEnded = false;
  const first = detectCompanion().then(() => (firstEnded = true));
  const second = detectCompanion();
  end(new DOMException('The operation timed out.', 'TimeoutError'));
  await vi.waitFor(() => expect(readPlan).toHaveBeenCalledTimes(1));
  await new Promise((tick) => setTimeout(tick, 20));
  expect(firstEnded).toBe(false);
  planRead();
  await Promise.all([first, second]);
  expect(local.version).toBe('0.1.0');
});

it('a check that a later one overtook says nothing of its own, so no screen reads "not running" while the newest still waits', async () => {
  local.checked = false;
  const ends: Array<(why: Error) => void> = [];
  vi.stubGlobal('fetch', () => new Promise<Response>((_, reject) => ends.push(reject)));
  const first = detectCompanion();
  const second = detectCompanion();
  ends[0]!(new DOMException('The operation timed out.', 'TimeoutError'));
  await new Promise((tick) => setTimeout(tick, 20));
  expect(local.checked).toBe(false);
  ends[1]!(new TypeError('Failed to fetch'));
  await Promise.all([first, second]);
  expect(local.checked).toBe(true);
  expect(local.version).toBeUndefined();
});

describe('what the browser says about this page reaching the Knowsis App (#61)', () => {
  const HEALTH = () => new Response(JSON.stringify({ version: '0.1.0' }));
  // Chrome's refusal fails the request at once, as no App listening does.
  const refused = async () => { throw new TypeError('Failed to fetch'); };
  /** A browser whose permission to reach this computer is `state`, under the names it knows (Firefox and Safari know none). */
  function browserSays(state: PermissionState, names = ['loopback-network', 'local-network-access']) {
    const status = Object.assign(new EventTarget(), { state });
    const query = async ({ name }: { name: string }) => {
      if (!names.includes(name)) throw new TypeError(`'${name}' is not a valid value for enumeration PermissionName.`);
      return status;
    };
    vi.stubGlobal('navigator', { permissions: { query } });
    return status;
  }
  /** A page opened afresh, which has not yet asked the browser anything. */
  async function open() {
    vi.resetModules();
    return import('./companion.ts');
  }

  it('says the browser blocks the page when it refused it, though the App may be running', async () => {
    browserSays('denied');
    vi.stubGlobal('fetch', refused);
    const { detectCompanion, local } = await open();
    await detectCompanion();
    expect(local).toMatchObject({ checked: true, reach: 'blocked' });
    expect(local.version).toBeUndefined();
  });

  it('reads the name an older Chrome gives the permission', async () => {
    browserSays('denied', ['local-network-access']);
    vi.stubGlobal('fetch', refused);
    const { detectCompanion, local } = await open();
    await detectCompanion();
    expect(local.reach).toBe('blocked');
  });

  it('says the browser is asking while its question holds the check, ends the check on time, and finds the App once the person allows it', async () => {
    const status = browserSays('prompt');
    let allowed = false;
    // An unanswered question holds the request until the Studio stops waiting for it.
    vi.stubGlobal('fetch', (_: string, init: RequestInit) =>
      allowed ? Promise.resolve(HEALTH()) : new Promise((_, fail) => init.signal!.addEventListener('abort', () => fail(init.signal!.reason))),
    );
    const { detectCompanion, local } = await open();
    const started = Date.now();
    await detectCompanion();
    expect(Date.now() - started).toBeLessThan(2500);
    expect(local).toMatchObject({ checked: true, reach: 'asking' });

    allowed = true;
    status.state = 'granted';
    status.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(local.version).toBe('0.1.0'));
    expect(local.reach).toBeUndefined();
  });

  it('says nothing of the browser where it has no such permission, allows the page, or is never asked', async () => {
    vi.stubGlobal('fetch', refused);
    // Firefox and Safari; then a browser that allows the page while no App runs; then a page on this computer, which
    // the browser lets through without a question, so the permission stays unanswered.
    for (const browser of [() => browserSays('denied', []), () => browserSays('granted'), () => browserSays('prompt')]) {
      browser();
      const { detectCompanion, local } = await open();
      await detectCompanion();
      expect(local.checked).toBe(true);
      expect(local.reach).toBeUndefined();
    }
  });
});

describe('splitBrowsers', () => {
  it('puts Chrome, Firefox and Safari first, in that order, and the Companion’s other browsers after them', () => {
    expect(splitBrowsers(['brave', 'chrome', 'chromium', 'edge', 'firefox', 'opera', 'safari', 'vivaldi', 'whale'])).toEqual({
      common: ['chrome', 'firefox', 'safari'],
      others: ['brave', 'chromium', 'edge', 'opera', 'vivaldi', 'whale'],
    });
  });

  it('offers only what the Companion can read', () => {
    expect(splitBrowsers(['safari', 'edge'])).toEqual({ common: ['safari'], others: ['edge'] });
    expect(splitBrowsers(['chrome'])).toEqual({ common: ['chrome'], others: [] });
    expect(splitBrowsers(undefined)).toEqual({ common: [], others: [] });
  });
});

it('calls a Knowsis App older than 0.1.3 too old for a ChatGPT plan, comparing each number, and says nothing while none answers', () => {
  const says = (version?: string) => {
    if (version) local.version = version;
    else delete local.version;
    return oldApp.value;
  };
  expect(says('0.1.2')).toMatch(/^The Knowsis App on this computer is version 0\.1\.2, and making material on a ChatGPT plan needs 0\.1\.3 or newer\./);
  expect(says('0.0.9')).toContain('version 0.0.9');
  // Not as text: 0.1.10 is newer than 0.1.3, though "0.1.10" sorts before "0.1.3".
  for (const fine of ['0.1.3', '0.1.10', '0.2.0', '0.10.0', '1.0.0', '0.1.3.dev1', '0.1.4rc1']) expect(says(fine)).toBeUndefined();
  // A version that does not read as numbers is not called old.
  for (const odd of ['dev', '']) expect(says(odd)).toBeUndefined();
  expect(says(undefined)).toBeUndefined();
});

const CAUSE = 'The Knowsis App on this computer is version 0.1.2, and making material on a ChatGPT plan needs 0.1.3 or newer.';

it('says the cause of an App too old for the plan in one sentence, which the longer message starts with', () => {
  local.version = '0.1.2';
  expect(oldAppCause.value).toBe(CAUSE);
  expect(oldApp.value).toMatch(new RegExp(`^${CAUSE.replaceAll('.', '\\.')} `));
  local.version = '0.1.3';
  expect(oldAppCause.value).toBeUndefined();
  delete local.version;
  expect(oldAppCause.value).toBeUndefined();
});

describe('what a person with an App too old for the plan does, in the order they do it', () => {
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
  const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
  /** The message a visitor on `userAgent` reads. */
  async function messageOn(userAgent: string) {
    vi.resetModules();
    vi.doMock('./app-download.ts', async (original) => {
      const real = await original<typeof import('./app-download.ts')>();
      return { ...real, APP_DOWNLOAD: real.appDownload({ userAgent }) };
    });
    const { local: seen, oldApp: message } = await import('./companion.ts');
    seen.version = '0.1.2';
    return message.value!;
  }
  /** Whether the phrases come in this order, each once. */
  const inOrder = (text: string, ...phrases: string[]) => {
    const at = phrases.map((phrase) => text.indexOf(phrase));
    return at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1]!));
  };

  it('quits the old App and removes old copies, then opens the new one, then reloads', async () => {
    expect(inOrder(await messageOn(MAC), 'Quit the Knowsis App', 'Download it for Mac and open it', 'reload this page')).toBe(true);
  });

  it('tells a Windows person what Windows asks before the new App runs, before the reload', async () => {
    const message = await messageOn(WINDOWS);
    expect(inOrder(message, 'Quit the Knowsis App', 'Download it for Windows and open it', 'choose More info, then Run anyway', 'reload this page')).toBe(true);
  });

  it('tells a Linux person there is no download for their computer, before the reload', async () => {
    const message = await messageOn(LINUX);
    expect(inOrder(message, 'Quit the Knowsis App', 'Run the Companion from source', 'There is no download for this computer', 'reload this page')).toBe(true);
  });

  it('leaves the first run of a Mac to the steps the screen lists under the message', async () => {
    expect(await messageOn(MAC)).not.toContain('not notarized');
  });
});
