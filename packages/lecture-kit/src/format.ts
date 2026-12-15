// Lecture Format v1 as plain types, so the published kit needs neither @knowsis/core nor zod. The schema in
// packages/core is the source; format.test.ts fails the typecheck when the two differ.

/** One place inside a source: a slide, a page, a span of time or a past-paper item. */
export type Locator =
  | { kind: 'slide'; sourceId: string; slide: string }
  | { kind: 'page'; sourceId: string; page: number }
  | { kind: 'time'; sourceId: string; start: number; end: number }
  | { kind: 'item'; sourceId: string; itemId: string };

export interface Citation {
  locator: Locator;
  quote?: string | undefined;
}

/** A question. `ac` is from a past paper, `check` is written from the lecture, `spot` is an image station. */
export interface Item {
  id: string;
  origin: 'ac' | 'check' | 'spot';
  stem: string;
  /** With options, `answer` is the letter of the right one; without, it is the answer's text. */
  options?: string[] | undefined;
  answer: string;
  explanation: string;
  years?: string[] | undefined;
  citations: Citation[];
  recallNote?: string | undefined;
}

/** Something a check found that a person should look at. */
export interface Flag {
  id: string;
  origin: 'rule' | 'verifier' | 'lecture-check';
  severity: 'high' | 'medium' | 'low';
  kind:
    | 'contradicted'
    | 'unsupported'
    | 'uncertain'
    | 'answer-uncertain'
    | 'layout'
    | 'factual_error'
    | 'misspoken'
    | 'unclear'
    | 'oversimplified'
    | 'inconsistent'
    | 'possible_asr_error';
  message: string;
  claimId?: string | undefined;
  locator?: Locator | undefined;
  evidence?: Locator | undefined;
  suggestion?: string | undefined;
}

export type Role = 'planner' | 'writer' | 'verifier' | 'transcriber' | 'vision' | 'coder' | 'fast';

/** Everything a video player needs to show one lecture. Times are seconds. */
export interface LectureFormat {
  version: 1;
  source: { title: string; url?: string | undefined; durationSec: number; language: string };
  segments: { start: number; end: number; text: string }[];
  chapters: { start: number; title: string }[];
  summary: { overview: string; bullets: { text: string; start?: number | undefined }[] };
  quiz: { item: Item; anchor: { start: number; end: number } }[];
  /** Terms the lecturer explains, each with the time of the explanation. */
  glossary?: { term: string; definition: string; start: number }[] | undefined;
  flags: Flag[];
  /** Each model as "provider:model". `transcriber` can list several, comma-separated, when another model took over some windows. */
  provenance: { models: Partial<Record<Role, string>>; createdAt: string; reviewedBy?: string | undefined };
}
