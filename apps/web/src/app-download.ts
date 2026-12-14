// The Knowsis App's download for the visitor's system, and the steps for its first run: every screen that offers it
// reads APP_DOWNLOAD, so none names a system or a step of its own. The files are the ones the release step of
// .github/workflows/app.yml uploads; companion/release-notes.md says the same steps.
interface Seen {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string };
}
export type System = 'windows' | 'mac' | 'linux' | 'other';

/** The visitor's system, from what the browser reports. A phone or tablet is 'other', though its user agent names Mac or Linux too. */
export function systemOf(nav: Seen = navigator): System {
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent;
  // An iPad that asks for desktop sites says it is a Mac, but its touch screen is one that no Mac has.
  if (/Android|iPhone|iPad/.test(`${platform} ${nav.userAgent}`) || (/mac/i.test(platform) && (nav.maxTouchPoints ?? 0) > 1)) return 'other';
  return /Windows|Win32/.test(platform) ? 'windows' : /mac/i.test(platform) ? 'mac' : 'linux';
}

export interface AppDownload {
  /** The file for this system; for one with no download, the Companion's README, which says how to run it from source. */
  href: string;
  /** What to do, as a sentence that starts with a capital: a link's text, or the sentence that sends a person to the button. */
  words: string;
  /** The words on the button that goes to `href`. */
  button: string;
  /** What a person should know before the first run, and all it asks of them when that is one sentence. */
  firstRun: string;
  /** What the steps are for, as the line a screen sets above them; empty for a system with no steps. */
  stepsTitle: string;
  /** The steps of the first run, in order; empty for a system with no more than one. */
  steps: string[];
}

const RELEASE = 'https://github.com/kaopunnawit/knowsis/releases/latest/download';
const DOWNLOAD = 'Download the Knowsis App';

const SOURCE: AppDownload = {
  href: 'https://github.com/kaopunnawit/knowsis/blob/main/companion/README.md',
  words: 'Run the Companion from source',
  button: 'Run the Companion from source',
  firstRun: 'There is no download for this computer, only for Windows and for Macs with Apple silicon. companion/README.md says how to run the Companion from source.',
  stepsTitle: '',
  steps: [],
};

const BY_SYSTEM: Record<System, AppDownload> = {
  windows: {
    href: `${RELEASE}/KnowsisApp.exe`,
    words: 'Download it for Windows and open it',
    button: DOWNLOAD,
    firstRun: 'The first time, Windows asks before it runs: choose More info, then Run anyway.',
    stepsTitle: '',
    steps: [],
  },
  mac: {
    href: `${RELEASE}/KnowsisApp-mac.dmg`,
    words: 'Download it for Mac and open it',
    button: DOWNLOAD,
    firstRun:
      'It needs a Mac with Apple silicon (M1 or newer) and macOS 14 Sonoma or newer; an Intel Mac has no download yet. ' +
      'On a Mac, Knowsis Studio reaches the Knowsis App from Chrome, Edge or Firefox, not from Safari yet. ' +
      'The download is not notarized by Apple, so the first time macOS says it cannot open Knowsis App.',
    stepsTitle: 'To let macOS open Knowsis App:',
    steps: [
      'Move Knowsis App into your Applications folder, double-click it, and click Done or Cancel on the alert.',
      'Open the Apple menu (top left of the screen) and choose System Settings.',
      'Click Privacy & Security in the sidebar, then scroll down to Security.',
      'Click Open Anyway next to the message about Knowsis App. The button typically stays for about an hour after you try to open the app.',
      'Enter your Mac login password or use Touch ID, then confirm to open the app.',
    ],
  },
  linux: SOURCE,
  other: SOURCE,
};

export const appDownload = (nav?: Seen): AppDownload => BY_SYSTEM[systemOf(nav)];

/** For the visitor's own browser, read once: a computer does not change its system while a page is open. */
export const APP_DOWNLOAD = appDownload();
