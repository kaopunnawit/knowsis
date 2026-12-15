import type { Role } from '@knowsis/core';
import { z } from 'zod';
import type { ModelChoice, ProviderId } from './catalog.ts';

// What a caller of the gateway holds: its requests, its answers and the error it throws. The gateway itself
// (gateway.ts) brings every provider library, about 960 kB, so code that only names these imports this module, as
// `@knowsis/ai/contract` (#361).

/** A PDF page as text plus an optional image, for models that cannot read PDF files. */
export type PdfPage = { page: number; text: string; image?: Uint8Array };

export type Part =
  | { type: 'text'; text: string }
  /** A model that reads no images goes without it, unless the request means nothing then (`needed`). */
  | { type: 'image'; data: Uint8Array; mediaType: 'image/png' | 'image/jpeg'; needed?: true }
  | { type: 'pdf'; data: Uint8Array; name: string; pages: PdfPage[] }
  /** A public YouTube video (or another video URL the model can fetch), optionally one window of it. */
  | { type: 'video'; url: string; start?: number; end?: number; audioOnly?: boolean };

export interface GenerateRequest<T> {
  role: Role;
  /** Names the call, such as 'handout.plan', for logs and recorded replies. */
  task: string;
  schema: z.ZodType<T>;
  system: string;
  content: Part[];
  signal?: AbortSignal;
  /**
   * Model families the answer must not come from, such as the family that wrote the text a verifier checks (ADR 0004).
   * The first model of another family among the Role's model, its fallback, the writer, the writer's fallback and the
   * planner answers, and the next one is its fallback.
   */
  avoid?: readonly string[];
  /** Hears, as it happens and before the next model is asked, each move to another model of the Role's own Connection. */
  moving?: (note: string) => void;
}

/** Tokens a provider billed for. */
export type Usage = { input: number; output: number };

/** A model of the Role's own Connection that Knowsis left for the next one, the sentence that says so, and what its asks cost. */
export type Move = { from: ModelChoice; note: string; usage?: Usage };
/** The models a request for `role` left, in order, and the Role's `own` model. */
export type Moved = { own: ModelChoice; role: Role; left: Move[] };

export interface Answer<T> {
  data: T;
  /** The model that produced `data`. */
  model: ModelChoice;
  /** Set when the Role's model declined and another model answered; the Job log records it. */
  fellBack?: { from: ModelChoice; by: 'provider' | 'knowsis' };
  /**
   * Set when the request for `role` went to another model of the Role's own Connection than its `own` (gateway.ts): the
   * models it `left`, in order, or none when it started past a model the run had left. The Job log records each.
   */
  moved?: Moved;
  /** Every ask of `model` for this answer, a second ask after an answer in the wrong shape included. */
  usage: Usage;
}

/** A web page a provider's fetch tool returned the text of. A page cited later must be one of these. */
export const OpenedPage = z.object({
  url: z.url({ protocol: /^https?$/ }),
  title: z.string(),
  text: z.string().refine((s) => s.trim().length > 0),
});
export type OpenedPage = z.infer<typeof OpenedPage>;

export type BrowseRequest = Omit<GenerateRequest<never>, 'schema'>;

export interface Gateway {
  generate<T>(request: GenerateRequest<T>): Promise<Answer<T>>;
  /**
   * Lets the Role's model search and fetch the web with its provider's own tools, and answers the pages the fetch tool
   * returned text for, never an address the model only typed. Empty when that provider's tools do not return page
   * text, so a caller cannot check a claim against them. A gateway without this method offers no web tools.
   */
  browse?(request: BrowseRequest): Promise<Answer<OpenedPage[]>>;
}

export type Problem =
  | 'missing-key'
  | 'needs-local'
  | 'bad-key'
  | 'no-credit'
  | 'rate-limit'
  | 'no-model'
  | 'no-role'
  | 'not-running'
  | 'not-allowed'
  | 'small-context'
  | 'offline'
  | 'provider-down'
  | 'refused'
  | 'same-family'
  | 'bad-output'
  | 'too-large'
  | 'unknown';

export class GatewayError extends Error {
  /** What the failed model's asks cost, when it answered at all, such as in the wrong shape. */
  usage?: Usage;
  /** On the error of a request that got no answer: every model it asked, the last with its own error, and what each cost. */
  asked?: Moved;
  constructor(
    readonly problem: Problem,
    message: string,
    readonly provider?: ProviderId,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}
