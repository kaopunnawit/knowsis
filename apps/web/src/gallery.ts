import { z } from 'zod';
import raw from '../../../data/gallery.json';

/** The kinds of finished material the Gallery shows, with the word on a card and on the filter. */
export const KINDS = {
  handout: { one: 'Handout', many: 'Handouts' },
  deck: { one: 'Deck', many: 'Decks' },
  case: { one: 'Case', many: 'Cases' },
  game: { one: 'Game', many: 'Games' },
  flashcard: { one: 'Flashcards', many: 'Flashcards' },
} as const;
export type Kind = keyof typeof KINDS;

const Id = z.string().regex(/^[a-z0-9-]+$/, 'an id is lower-case letters, digits and hyphens');
const Text = z.string().trim().min(1);
/** An https address on a named host with no sign-in part, so a link cannot pose as another site. */
function isHttps(address: string): boolean {
  // "https:example.org" parses too, but as a link it opens a page of the Studio's own site.
  if (!/^https:\/\/\S+$/i.test(address)) return false;
  try {
    // new URL in a try, not URL.canParse: this runs as the Studio starts, also on an iPhone that stops at iOS 16.
    const url = new URL(address);
    return !url.username && !url.password && url.hostname.includes('.');
  } catch {
    return false;
  }
}
const Collection = z.object({
  id: Id,
  title: Text,
  /** When a student reaches for it, in Thai, as the owner says it. */
  when: Text,
  holds: Text,
  /** null until the owner gives the folder's address; a collection without one is not shown. */
  url: z.string().regex(/^https:\/\/drive\.google\.com\/drive\/(u\/\d+\/)?folders\/[\w-]+(\?[\w=&-]*)?$/, 'a collection opens a Google Drive folder').nullable(),
});
const Example = z.object({
  id: Id,
  kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]),
  title: Text,
  line: Text,
  url: z.string().refine(isHttps, 'an example opens an https address'),
  /** Where the example sits in the course, as the AC past-paper drive names its folders: the semester, then the course. */
  term: z.string().regex(/^Y[1-6]_[12]$/, 'a term is a year and a semester, such as Y1_2'),
  course: z.string().regex(/^\d{7} \S.*$/, 'a course is its seven-digit code and its name, such as 3000266 CVS SYS I'),
});
/** What a student offered: an example and who made it, when the owner listed it and, optionally, the same material as a PDF. */
const Shared = Example.extend({
  /** The name or handle shown as "Shared by", short enough for a card at phone width. */
  by: Text.max(60, 'a name to show is at most 60 characters'),
  added: z.iso.date('the day it was listed, such as 2026-12-14'),
  pdf: z.string().refine(isHttps, 'a PDF opens an https address').optional(),
});
const Gallery = z.object({ collections: z.array(Collection), examples: z.array(Example).min(1, 'the Gallery needs an example'), shared: z.array(Shared).default([]) }).superRefine((g, ctx) => {
  const ids = [...g.collections, ...g.examples, ...g.shared].map((x) => x.id);
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) ctx.addIssue({ code: 'custom', message: `the id "${id}" is used twice` });
});
export type Gallery = z.infer<typeof Gallery>;

/** data/gallery.json as the Gallery reads it. main.ts loads this file, so a bad one stops the Studio as it starts and names the field. */
export function parseGallery(data: unknown): Gallery {
  const parsed = Gallery.safeParse(data);
  if (!parsed.success) throw new Error(`data/gallery.json: ${parsed.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(': ')).join('; ')}`);
  return parsed.data;
}

export const GALLERY = parseGallery(raw);

/** Examples, or shared entries, under their year and semester, then under their course: terms in order, courses by code, and no empty group. */
export function byCourse<T extends { term: string; course: string }>(examples: T[]): Array<{ term: string; label: string; courses: Array<{ course: string; examples: T[] }> }> {
  const sorted = <T extends string>(all: T[]) => [...new Set(all)].sort();
  return sorted(examples.map((e) => e.term)).map((term) => {
    const here = examples.filter((e) => e.term === term);
    return {
      term,
      label: `Year ${term[1]} · Semester ${term[3]}`,
      courses: sorted(here.map((e) => e.course)).map((course) => ({ course, examples: here.filter((e) => e.course === course) })),
    };
  });
}

/** GitHub's new-issue address for the "Share study material" form. GitHub fills a form field from the query key that is the field's `id`. */
export const shareUrl = (page?: string) => `https://github.com/kaopunnawit/knowsis/issues/new?${new URLSearchParams({ template: 'share.yml', ...(page ? { 'page-link': page } : {}) })}`;
