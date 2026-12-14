import { DO_ABOUT_BLOCK_SPACE, DO_ABOUT_SPACE } from './errors.ts';
import { countPages } from './pdf.ts';

/**
 * Bytes this browser stores for a page of a lecture PDF: its 1600 px and 1024 px JPEGs. An estimate, from 16:9 and 4:3 decks of
 * text, charts and photos drawn here, which stored 0.14 to 0.29 MB a page whatever their PDF weighed. Dense A4 text stores about
 * 1.3 MB a page, so a block of that outruns the check, and a Job that runs out of space says so (`isOutOfSpace`).
 */
const STORED_PER_PAGE = 300 * 1024;

/** Bytes stored for each byte of a file that is not counted by its pages: the papers, and a PDF that cannot be opened. Measured on 12 image-heavy decks (2.07), rounded up. */
const STORED_PER_PDF_BYTE = 2.1;

/**
 * Room a Job needs to save what its Stages write. A finished handout's record is 7 kB for an 8-slide lecture (measured), so
 * a real lecture's is well under 1 MB; this is a guess at a few times that.
 */
export const JOB_ROOM = 2 * 2 ** 20;

const mb = (bytes: number, round: (n: number) => number) => `${round(bytes / 2 ** 20)} MB`;

/** Refuses when the browser says it has less than `need` bytes left for this site. A browser that gives no quota (or 0) cannot say and is trusted, as before. */
export async function ensureRoom(need: number, toDo: string, outcome: string, remedy = DO_ABOUT_SPACE): Promise<void> {
  const { quota, usage } = (await navigator.storage?.estimate?.().catch(() => undefined)) ?? {};
  if (!quota || usage === undefined || need <= quota - usage) return;
  throw new Error(`Knowsis needs about ${mb(need, Math.ceil)} ${toDo}, but this browser has only ${mb(Math.max(0, quota - usage), Math.floor)} left for it, so ${outcome}. ${remedy}`);
}

/**
 * Before PDFs are read: asks the browser to keep this site's storage, so it is not cleared under storage pressure (it may
 * refuse, and nothing changes if it does), then refuses PDFs whose stored pages would not fit what is left. A lecture counts
 * by its pages; one pdf.js cannot open counts by its bytes, and the read says why it cannot be read. The papers of a block
 * are stored once, so they count once, by their bytes (`counts` ends with the lectures).
 */
export async function claimRoom(lectures: File[], papers: File[], signal?: AbortSignal): Promise<void> {
  void navigator.storage?.persist?.().catch(() => undefined);
  const counts = await countPages(lectures, signal);
  const need = [...lectures, ...papers].reduce((sum, file, i) => sum + (counts[i] === undefined ? file.size * STORED_PER_PDF_BYTE : file.size + counts[i]! * STORED_PER_PAGE), 0);
  await ensureRoom(Math.ceil(need), 'to read these files', 'nothing was read', lectures.length > 1 ? DO_ABOUT_BLOCK_SPACE : DO_ABOUT_SPACE);
}
