import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appDownload, systemOf } from './app-download.ts';

// What each browser reports about itself.
const WINDOWS_CHROME = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36', platform: 'Win32', userAgentData: { platform: 'Windows' }, maxTouchPoints: 0 };
const WINDOWS_FIREFOX = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', platform: 'Win32', maxTouchPoints: 0 };
const MAC_SAFARI = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 };
const MAC_CHROME = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36', platform: 'MacIntel', userAgentData: { platform: 'macOS' }, maxTouchPoints: 0 };
// An iPad asks for desktop sites by default: it says it is a Mac, and has a touch screen that no Mac has.
const IPAD_AS_MAC = { userAgent: MAC_SAFARI.userAgent, platform: 'MacIntel', maxTouchPoints: 5 };
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 };
const LINUX = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', platform: 'Linux x86_64', maxTouchPoints: 0 };
const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36', platform: 'Linux armv81', userAgentData: { platform: 'Android' }, maxTouchPoints: 5 };

const RELEASE = 'https://github.com/kaopunnawit/knowsis/releases/latest/download';

describe('a Windows visitor', () => {
  it.each([WINDOWS_CHROME, WINDOWS_FIREFOX])('is offered the .exe and the Windows steps', (nav) => {
    const app = appDownload(nav);
    expect(app.href).toBe(`${RELEASE}/KnowsisApp.exe`);
    expect(app.words).toBe('Download it for Windows and open it');
    expect(app.button).toBe('Download the Knowsis App');
    expect(app.firstRun).toContain('More info');
    expect(app.firstRun).toContain('Run anyway');
    expect(app.firstRun).not.toMatch(/macOS|Safari/);
    // One sentence is all its first run asks, so there is no list.
    expect(app.steps).toEqual([]);
    expect(app.stepsTitle).toBe('');
  });
});

describe('a Mac visitor', () => {
  it.each([MAC_SAFARI, MAC_CHROME])('is offered the .dmg and the Mac steps, which say the Studio does not reach the App from Safari yet', (nav) => {
    const app = appDownload(nav);
    expect(app.href).toBe(`${RELEASE}/KnowsisApp-mac.dmg`);
    expect(app.words).toBe('Download it for Mac and open it');
    expect(app.button).toBe('Download the Knowsis App');
    expect(app.firstRun).toContain('Chrome, Edge or Firefox, not from Safari yet');
    expect(app.firstRun).toContain('Apple silicon');
    expect(app.firstRun).toContain('not notarized by Apple');
    // companion/README.md: the speech-to-text extra does not install on an Intel Mac, so the Studio does not send one to the source.
    expect(app.firstRun).toContain('an Intel Mac has no download yet');
    expect(app.firstRun).not.toContain('from source');
    expect(app.firstRun).not.toMatch(/Windows|More info/);
  });

  it('is told the first run as numbered steps that start with the move to Applications and end with the password', () => {
    const { firstRun, stepsTitle, steps } = appDownload(MAC_CHROME);
    const mentions = [/Applications folder.*Done or Cancel/, /Apple menu.*System Settings/, /Privacy & Security/, /Open Anyway.*typically stays for about an hour/, /password or use Touch ID/];
    expect(steps).toHaveLength(mentions.length);
    mentions.forEach((mention, i) => expect(steps[i]).toMatch(mention));
    // It is read in a dialog, beside a button.
    expect(stepsTitle).toBe('To let macOS open Knowsis App:');
    expect([firstRun, stepsTitle, ...steps].join(' ').split(/\s+/).length).toBeLessThan(160);
  });
});

describe('anyone else', () => {
  it.each([
    ['Linux', LINUX],
    ['an Android phone', ANDROID],
    ['an iPhone', IPHONE],
    ['an iPad that says it is a Mac', IPAD_AS_MAC],
  ])('on %s, is sent to the Companion from source, with no file to download', (_, nav) => {
    const app = appDownload(nav);
    expect(app.href).toBe('https://github.com/kaopunnawit/knowsis/blob/main/companion/README.md');
    expect(app.words).toBe('Run the Companion from source');
    expect(app.button).toBe('Run the Companion from source');
    expect(app.firstRun).toContain('no download for this computer');
    expect(app.firstRun).not.toMatch(/More info|Open Anyway/);
    expect(app.steps).toEqual([]);
    expect(app).toEqual(appDownload(LINUX));
  });
});

describe('the system the computer local models are set up for', () => {
  it.each([
    [WINDOWS_CHROME, 'windows'],
    [WINDOWS_FIREFOX, 'windows'],
    [MAC_SAFARI, 'mac'],
    [MAC_CHROME, 'mac'],
    [LINUX, 'linux'],
    [IPAD_AS_MAC, 'other'],
    [IPHONE, 'other'],
    [ANDROID, 'other'],
  ] as const)('is read from what the browser reports', (nav, system) => {
    expect(systemOf(nav)).toBe(system);
  });
});

it('offers only files that the release step uploads', () => {
  const workflow = readFileSync(new URL('../../../.github/workflows/app.yml', import.meta.url), 'utf8');
  for (const nav of [WINDOWS_CHROME, MAC_SAFARI]) expect(workflow).toContain(`downloads/${appDownload(nav).href.split('/').pop()}`);
});
