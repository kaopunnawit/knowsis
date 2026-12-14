/** What a person does when the browser has no room left for what Knowsis stores. */
export const DO_ABOUT_SPACE = 'Delete Jobs in the Library, or free disk space, then try again.';
export const DO_ABOUT_BLOCK_SPACE = 'Delete Jobs in the Library, free disk space, or queue fewer PDFs at a time, then try again.';
export const OUT_OF_SPACE = `This browser is out of space for Knowsis. ${DO_ABOUT_SPACE}`;

/** IndexedDB refuses a write the browser has no room for with a QuotaExceededError, which Chrome gives with no message. */
export const isOutOfSpace = (e: unknown): boolean => e instanceof Error && e.name === 'QuotaExceededError';

/** The text a screen shows for a failure. A rejection with no message (WebKit's IndexedDB rejects with null) still says what failed. */
export const errorText = (e: unknown, what: string): string =>
  isOutOfSpace(e) ? OUT_OF_SPACE : (e instanceof Error && e.message) || (typeof e === 'string' && e) || `${what} failed, and the browser gave no reason. Try again; if it fails again, try another browser.`;
