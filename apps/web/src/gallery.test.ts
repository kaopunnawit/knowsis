import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GALLERY, KINDS, byCourse, parseGallery, shareUrl } from './gallery.ts';

const example = { id: 'a-deck', kind: 'deck', title: 'A deck', line: 'One line.', url: 'https://example.org/a-deck/', term: 'Y1_1', course: '3000266 CVS SYS I' };
const shared = { ...example, id: 'a-shared-deck', by: 'Mali Example', added: '2026-12-14' };
const collection = { id: 'anki', title: 'Anki', when: 'ใช้ทวน', holds: 'Anki decks.', url: 'https://drive.google.com/drive/folders/1AbC_d-9' };

describe('data/gallery.json', () => {
  it('holds the two Drive folders of the For MDCU screen and an example of each kind, with one thumbnail for each example and none left over', () => {
    expect(GALLERY.collections.map((c) => [c.id, c.when])).toEqual([['handouts', 'ใช้ตอนเรียน'], ['ac-learning', 'ใช้ทวนก่อนสอบ']]);
    for (const c of GALLERY.collections) expect(c.url).toMatch(/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/);
    expect(new Set(GALLERY.examples.map((e) => e.kind))).toEqual(new Set(['handout', 'deck', 'case', 'game', 'flashcard']));
    const drawn = readdirSync(new URL('../public/gallery/', import.meta.url)).sort();
    expect(drawn).toEqual([...GALLERY.examples, ...GALLERY.shared].map((e) => `${e.id}.jpg`).sort());
  });

  it('takes a Drive folder for a collection, also one opened from a second Google account, and a collection with no address yet', () => {
    const urls = [collection.url, 'https://drive.google.com/drive/u/1/folders/1AbC_d-9?usp=sharing', null];
    const parsed = parseGallery({ collections: urls.map((url, i) => ({ ...collection, id: `c${i}`, url })), examples: [example] });
    expect(parsed.collections.map((c) => c.url)).toEqual(urls);
  });

  it('refuses an address that is not https, a collection that is not a Drive folder, an unknown kind and an id used twice, naming the field', () => {
    const bad = (data: unknown) => () => parseGallery(data);
    expect(bad({ collections: [], examples: [{ ...example, url: 'http://example.org/' }] })).toThrow('data/gallery.json: examples.0.url: an example opens an https address');
    for (const url of ['javascript:alert(1)', 'https://user:pw@evil.example/', 'https://kaopunnawit.github.io@evil.example/x', 'https://?/', 'https://localhost/', 'https://example.org/a b', 'https:example.org', 'https:/example.org']) {
      expect(bad({ collections: [], examples: [{ ...example, url }] }), url).toThrow('examples.0.url');
    }
    expect(parseGallery({ collections: [], examples: [{ ...example, url: 'https://example.org' }] }).examples[0]!.url).toBe('https://example.org');
    expect(bad({ collections: [], examples: [{ ...example, title: '  ' }] })).toThrow('examples.0.title');
    expect(bad({ collections: [collection], examples: [] })).toThrow('examples: the Gallery needs an example');
    expect(bad({ collections: [{ ...collection, url: 'https://drive.google.com/file/d/abc/view' }], examples: [] })).toThrow('collections.0.url: a collection opens a Google Drive folder');
    expect(bad({ collections: [{ ...collection, url: 'https://evil.example/drive.google.com/drive/folders/abc' }], examples: [] })).toThrow('collections.0.url');
    expect(bad({ collections: [], examples: [{ ...example, kind: 'spot' }] })).toThrow('examples.0.kind');
    expect(bad({ collections: [{ ...collection, id: 'a-deck' }], examples: [example] })).toThrow('data/gallery.json: the id "a-deck" is used twice');
  });

  it('names the field when a term or a course is not written as the AC drive writes it', () => {
    const bad = (over: object) => () => parseGallery({ collections: [], examples: [{ ...example, ...over }] });
    expect(bad({ term: 'Year 1' })).toThrow('data/gallery.json: examples.0.term: a term is a year and a semester, such as Y1_2');
    expect(bad({ course: 'CVS SYS I' })).toThrow('data/gallery.json: examples.0.course: a course is its seven-digit code and its name, such as 3000266 CVS SYS I');
  });

  it('takes a shared entry with and without a PDF, and a file with no shared list', () => {
    const parsed = parseGallery({ collections: [], examples: [example], shared: [shared, { ...shared, id: 'with-pdf', pdf: 'https://example.org/a-deck.pdf' }] });
    expect(parsed.shared.map((s) => [s.id, s.by, s.added, s.pdf])).toEqual([['a-shared-deck', 'Mali Example', '2026-12-14', undefined], ['with-pdf', 'Mali Example', '2026-12-14', 'https://example.org/a-deck.pdf']]);
    expect(parseGallery({ collections: [], examples: [example] }).shared).toEqual([]);
  });

  it('refuses a shared entry with no name, a bad date, a PDF or page that is not https, and an id an example already has, naming the field', () => {
    const bad = (over: object, others: object[] = []) => () => parseGallery({ collections: [], examples: [example], shared: [{ ...shared, ...over }, ...others] });
    expect(bad({ by: ' ' })).toThrow('shared.0.by');
    expect(bad({ by: undefined })).toThrow('shared.0.by');
    expect(bad({ by: 'N'.repeat(61) })).toThrow('shared.0.by: a name to show is at most 60 characters');
    expect(bad({ by: 'N'.repeat(60) })).not.toThrow();
    expect(bad({ added: '14 Dec 2026' })).toThrow('shared.0.added');
    expect(bad({ added: '2026-02-31' })).toThrow('shared.0.added');
    expect(bad({ pdf: 'http://example.org/a.pdf' })).toThrow('shared.0.pdf: a PDF opens an https address');
    expect(bad({ pdf: 'javascript:alert(1)' })).toThrow('shared.0.pdf');
    expect(bad({ url: 'https://user:pw@evil.example/' })).toThrow('shared.0.url');
    expect(bad({ id: 'a-deck' })).toThrow('data/gallery.json: the id "a-deck" is used twice');
    expect(bad({}, [{ ...shared }])).toThrow('the id "a-shared-deck" is used twice');
  });

  it('groups examples by year and semester, then by course, each in order, and leaves empty groups out', () => {
    const e = (id: string, term: string, course: string) => ({ ...example, id, term, course }) as (typeof GALLERY.examples)[number];
    const grouped = byCourse([e('d', 'Y2_1', '3000364 PRINC IMMU'), e('b', 'Y1_1', '3000266 CVS SYS I'), e('a', 'Y1_1', '3000264 RESP SYS I'), e('c', 'Y1_1', '3000266 CVS SYS I')]);
    expect(grouped.map((t) => [t.label, t.courses.map((c) => [c.course, c.examples.map((x) => x.id)])])).toEqual([
      ['Year 1 · Semester 1', [['3000264 RESP SYS I', ['a']], ['3000266 CVS SYS I', ['b', 'c']]]],
      ['Year 2 · Semester 1', [['3000364 PRINC IMMU', ['d']]]],
    ]);
    expect(byCourse([])).toEqual([]);
  });

  it('opens GitHub\'s new-issue form for this repository with the share template, and fills only the page link it is given', () => {
    const plain = new URL(shareUrl());
    expect([plain.origin + plain.pathname, [...plain.searchParams]]).toEqual(['https://github.com/kaopunnawit/knowsis/issues/new', [['template', 'share.yml']]]);
    const page = 'https://mali.github.io/cvs-heart-handouts/index.html?x=1&y=a b';
    const filled = new URL(shareUrl(page));
    expect(filled.origin + filled.pathname).toBe('https://github.com/kaopunnawit/knowsis/issues/new');
    expect([...filled.searchParams]).toEqual([['template', 'share.yml'], ['page-link', page]]);
    expect(shareUrl('https://mali.github.io/x/')).toBe('https://github.com/kaopunnawit/knowsis/issues/new?template=share.yml&page-link=https%3A%2F%2Fmali.github.io%2Fx%2F');
  });

  it('keeps the form\'s field ids where the link uses them, and asks for all three ticks', () => {
    const form = readFileSync(new URL('../../../.github/ISSUE_TEMPLATE/share.yml', import.meta.url), 'utf8');
    expect(form).toMatch(/^\s+id: page-link$/m);
    for (const kind of Object.values(KINDS)) expect(form).toContain(`- ${kind.one}`);
    const ticks = form.slice(form.indexOf('type: checkboxes'));
    expect(ticks.match(/- label: /g)).toHaveLength(3);
    // A Playground app has no Flags, so the first tick covers the ones a page has.
    expect(ticks).toContain('- label: I made this, and I reviewed it and any Flags it has.');
    expect(ticks.match(/required: true/g)).toHaveLength(3);
  });
});
