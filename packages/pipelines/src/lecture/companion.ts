import type { Segment } from './transcribe.ts';

/**
 * The Knowsis App: the Companion answers on this computer. Knowsis Web: it does not. The Studio built for the App
 * (`vite build --mode app`) is served by the App itself, so it asks at its own address.
 */
export const COMPANION = import.meta.env?.MODE === 'app' ? location.origin : 'http://127.0.0.1:8780';

export interface CompanionJob {
  status: string;
  progress: number;
  message: string;
  backend: string | null;
  segments: Segment[];
  title: string | null;
  durationSec: number | null;
}

/** Why the Companion refused: its own words, or the status when the body is not its JSON. */
const refusal = async (response: Response): Promise<unknown> => (await response.json().catch(() => undefined))?.detail ?? response.status;

/** A Stop that the Knowsis App could not take: it has no stop route (0.1.1), so it transcribes on to the end. */
export class CompanionCannotStop extends Error {
  override name = 'CompanionCannotStop';
}

/**
 * Starts a transcription job and polls it to the end. `said` prefixes the Companion's own words when it fails to start or
 * fails mid-job. When `signal` aborts, the Companion is asked to stop the job too, and the job ends with the abort once
 * the Companion says it has ended, which is at the end of its current step, or once it no longer answers. A Companion
 * with no stop route ends it at once with CompanionCannotStop, and is asked nothing more.
 */
export async function runCompanionJob(
  form: FormData,
  onProgress: (fraction: number, message: string) => void,
  said = { start: '', fail: '' },
  signal?: AbortSignal,
): Promise<CompanionJob> {
  // The Studio names the job, so a Stop reaches it even while the file is still being sent and no id has come back.
  let id: string = crypto.randomUUID();
  form.set('id', id);
  let cannot!: (yes: true) => void;
  const cannotStop = new Promise<true>((done) => (cannot = done));
  const stop = () => void fetch(`${COMPANION}/transcribe/${id}/stop`, { method: 'POST' }).then((r) => r.status === 404 && cannot(true), () => undefined);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    try {
      const started = await fetch(`${COMPANION}/transcribe`, { method: 'POST', body: form, ...(signal ? { signal } : {}) });
      if (!started.ok) throw new Error(`${said.start}${await refusal(started)}`);
      ({ id } = (await started.json()) as { id: string });
    } catch (error) {
      if (!signal?.aborted) throw error;
    }
    for (;;) {
      if (await Promise.race([new Promise<false>((done) => setTimeout(done, 1000, false)), cannotStop])) throw new CompanionCannotStop();
      const polled = await fetch(`${COMPANION}/transcribe/${id}`).catch((error: unknown) => {
        if (signal?.aborted) return Response.error();
        throw error;
      });
      const status = polled.ok ? ((await polled.json()) as CompanionJob) : undefined;
      if (signal?.aborted) {
        // Stopped: the job has ended once the Companion says so, or no longer answers.
        if (status?.status === 'running') continue;
        throw signal.reason;
      }
      // A Companion that restarted no longer knows the job; without this the poll would wait forever.
      if (!status) throw new Error(`${said.fail}${await refusal(polled)}`);
      onProgress(status.progress, status.message);
      if (status.status === 'done') return status;
      if (status.status === 'error' || status.status === 'stopped') throw new Error(`${said.fail}${status.message}`);
    }
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}
