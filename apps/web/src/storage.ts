import { DO_ABOUT_SPACE } from './errors.ts';

/**
 * Bytes this browser stores for each byte of PDF a person picks: the PDF itself and a 1600 px and a 1024 px JPEG of each
 * page. Measured on 12 lecture PDFs of 80 slides (181 MB read, 375 MB stored: 2.07), rounded up. A text-only PDF stores
 * more, so a Job that still runs out of space says so (`isOutOfSpace`) and drops what it stored.
 */
const STORED_PER_PDF_BYTE = 2.1;

/**
 * Room a Job needs to save what its Stages write. A finished handout's record is 7 kB for an 8-slide lecture (measured), so
 * a real lecture's is well under 1 MB; this is a guess at a few times that.
 */
export const JOB_ROOM = 2 * 2 ** 20;

const mb = (bytes: number, round: (n: number) => number) => `${round(bytes / 2 ** 20)} MB`;

/** Refuses when the browser says it has less than `need` bytes left for this site. A browser that gives no quota (or 0) cannot say and is trusted, as before. */
export async function ensureRoom(need: number, toDo: string, outcome: string): Promise<void> {
  const { quota, usage } = (await navigator.storage?.estimate?.().catch(() => undefined)) ?? {};
  if (!quota || usage === undefined || need <= quota - usage) return;
  throw new Error(`Knowsis needs about ${mb(need, Math.ceil)} ${toDo}, but this browser has only ${mb(quota - usage, Math.floor)} left for it, so ${outcome}. ${DO_ABOUT_SPACE}`);
}

/**
 * Before PDFs are read: asks the browser to keep this site's storage, so it is not cleared under storage pressure (it may
 * refuse, and nothing changes if it does), then refuses PDFs whose stored pages would not fit what is left.
 */
export async function claimRoom(pdfBytes: number): Promise<void> {
  void navigator.storage?.persist?.().catch(() => undefined);
  await ensureRoom(Math.ceil(pdfBytes * STORED_PER_PDF_BYTE), 'to read these files', 'nothing was read');
}
