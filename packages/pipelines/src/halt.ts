import type { Gateway, GenerateRequest } from '@knowsis/ai/contract';
import { z } from 'zod';

/** What a Job's run takes to be halted: Pause and Stop abort it. */
export interface Halt {
  signal?: AbortSignal;
}

/**
 * When the person stopped the Job. A stopped Job runs only when the person starts it again from its screen, which clears
 * this. None for a Job that runs or was paused, or that was saved before Stop; a value that is no time reads as none.
 */
export const stoppedField = z.iso.datetime().optional().catch(undefined);

/**
 * A Job's dependencies, halted when `signal` aborts: no model request is sent, the one in flight is given up through
 * the provider call's own signal, an answer that arrives after it is dropped, and nothing more is saved. The run
 * rejects at once, whatever the call is still waiting on. What finished Stages and a Stage's own progress saved before
 * it stays, so the next turn continues from there. A move to another model of a Role's Connection is said on the run's
 * line (`progress`) while that model answers; then the line is the Stage's own again (''), until the run is halted.
 */
export function halting<D extends Halt & { gateway: Gateway; save: (job: never) => Promise<void>; progress?: (text: string, fraction?: number) => void }>(deps: D): D {
  const { signal, gateway, progress } = deps;
  const generate = async <T>(request: GenerateRequest<T>) => {
    if (!progress) return gateway.generate(request);
    let moved = false;
    const moving = (note: string) => {
      if (signal?.aborted) return;
      moved = true;
      progress(note);
    };
    try {
      return await gateway.generate({ moving, ...request });
    } finally {
      if (moved && !signal?.aborted) progress('');
    }
  };
  if (!signal) return progress ? { ...deps, gateway: { ...gateway, generate } satisfies Gateway } : deps;
  const ask = async <A>(own: AbortSignal | undefined, send: (signal: AbortSignal) => Promise<A>): Promise<A> => {
    signal.throwIfAborted();
    let halt!: () => void;
    const halted = new Promise<never>((_, reject) => signal.addEventListener('abort', (halt = () => reject(signal.reason)), { once: true }));
    let answer: A;
    try {
      answer = await Promise.race([send(own ? AbortSignal.any([signal, own]) : signal), halted]);
    } catch (error) {
      // A provider library words a cancelled call its own way; it is the halt all the same.
      signal.throwIfAborted();
      throw error;
    } finally {
      signal.removeEventListener('abort', halt);
    }
    signal.throwIfAborted();
    return answer;
  };
  const browse = gateway.browse?.bind(gateway);
  return {
    ...deps,
    gateway: {
      generate: (request) => ask(request.signal, (s) => generate({ ...request, signal: s })),
      ...(browse ? { browse: (request) => ask(request.signal, (s) => browse({ ...request, signal: s })) } : {}),
    } satisfies Gateway,
    save: (async (job: never) => {
      signal.throwIfAborted();
      await deps.save(job);
    }) as D['save'],
  };
}
