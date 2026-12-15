import { LectureFormat } from '@knowsis/core';
import { THAI_FACES } from '@knowsis/engines';
import { describe, expect, it } from 'vitest';
import { notesHtml, notesMarkdown } from './notes.ts';

const lecture = (extra: Partial<LectureFormat> = {}, url: string | null = 'https://www.youtube.com/watch?v=QYNaUkXtS-E') =>
  LectureFormat.parse({
    version: 1,
    source: { title: 'CVS EP.1 สรีรวิทยา', ...(url ? { url } : {}), durationSec: 5892, language: 'th' },
    segments: [{ start: 905, end: 912, text: 'hypercalcemia ก็จะ block excitability' }],
    chapters: [{ start: 0, title: 'Intro' }, { start: 600, title: 'Electrolytes' }, { start: 3725, title: 'ECG' }],
    summary: {
      overview: 'ติว excitability ของ cardiac muscle',
      bullets: [{ text: 'Ca²⁺ raises the threshold potential', start: 905 }, { text: 'A point with no moment' }],
    },
    glossary: [
      { term: 'electrolyte', definition: 'ไอออนในเลือด', start: 600 },
      { term: 'hypercalcemia', definition: 'Ca²⁺ สูง excitability ลดลง', start: 905 },
    ],
    quiz: [
      {
        item: { id: 'q1', origin: 'check', stem: 'Which change raises the threshold potential?', options: ['Hyperkalemia', 'Hypercalcemia'], answer: 'B', explanation: 'Calcium raises the threshold.', citations: [] },
        anchor: { start: 905, end: 960 },
      },
    ],
    flags: [],
    provenance: { models: {}, createdAt: '2026-12-05T10:00:00.000Z' },
    ...extra,
  });

// Every moment the lecture carries: 3 chapters, 1 bullet, 2 glossary entries, 1 question.
const LABELS = ['00:00', '10:00', '1:02:05', '15:05', '10:00', '15:05', '15:05'];

describe('lecture notes', () => {
  it('writes every timestamp of the lecture into the Markdown as [mm:ss]', () => {
    const md = notesMarkdown(lecture());
    expect([...md.matchAll(/\[((?:\d+:)?\d{2}:\d{2})\]/g)].map((m) => m[1])).toEqual(LABELS);
    expect(md).toContain('- [[1:02:05]](https://www.youtube.com/watch?v=QYNaUkXtS-E&t=3725s) ECG');
  });

  it('lays out the title, overview, chapters, summary, glossary and quiz in that order', () => {
    const md = notesMarkdown(lecture());
    expect(md.startsWith('# CVS EP.1 สรีรวิทยา\n\n## Overview\n\nติว excitability ของ cardiac muscle\n\n## Chapters\n\n')).toBe(true);
    expect(md.match(/^## .*$/gm)).toEqual(['## Overview', '## Chapters', '## Summary', '## Glossary', '## Quiz']);
    expect(md).toContain('- A point with no moment\n');
    expect(md).toContain('- [[10:00]](https://www.youtube.com/watch?v=QYNaUkXtS-E&t=600s) **electrolyte:** ไอออนในเลือด');
    expect(md).toContain('  - B. Hypercalcemia\n  - Answer: B. Calcium raises the threshold.');
  });

  it('leaves the links out when the lecture is a file on this computer or not on YouTube', () => {
    for (const url of [null, 'https://example.com/lecture.mp4']) {
      const md = notesMarkdown(lecture({}, url));
      expect([...md.matchAll(/\[((?:\d+:)?\d{2}:\d{2})\]/g)].map((m) => m[1])).toEqual(LABELS);
      expect(md).not.toContain('](');
    }
  });

  it('skips a glossary the lecture does not have', () => {
    const { glossary, ...without } = lecture();
    expect(notesMarkdown(LectureFormat.parse(without))).not.toContain('## Glossary');
  });

  it('keeps a blank line in the overview from starting a heading of its own', () => {
    const md = notesMarkdown(lecture({ summary: { overview: 'ติว excitability\n\n## Hyperkalemia', bullets: [] } }));
    expect(md.match(/^## .*$/gm)).toEqual(['## Overview', '## Chapters', '## Glossary', '## Quiz']);
    expect(md).toContain('## Overview\n\nติว excitability ## Hyperkalemia\n\n## Chapters');
  });

  it('prints the same moments, each linking to the video, and shows model text without running it', () => {
    const html = notesHtml(
      lecture({ glossary: [{ term: '<script>alert(1)</script>', definition: '<img src=x onerror=alert(2)> & "quoted"', start: 905 }] }),
    );
    expect([...html.matchAll(/class="at"[^>]*>\[((?:\d+:)?\d{2}:\d{2})\]</g)].map((m) => m[1])).toEqual(['00:00', '10:00', '1:02:05', '15:05', '15:05', '15:05']);
    expect(html).toContain('<a class="at" href="https://www.youtube.com/watch?v=QYNaUkXtS-E&#38;t=3725s">[1:02:05]</a>');
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain('&#60;img src=x onerror=alert(2)&#62; &#38; &#34;quoted&#34;');
    expect(html).toContain("default-src 'none'");
  });
});

// The Thai the notes drew with Thonburi in WebKit (Safari, the Knowsis App's PDF) printed to a PDF whose text layer was wrong:
// a search for "เลือด" found nothing and a copied line came out as other characters.
describe('Thai text in the printable notes', () => {
  const html = notesHtml(lecture());

  it('carries IBM Plex Sans Thai inside the page, for Thai letters only, and the policy lets the page read fonts held as data and nothing else', () => {
    const faces = [...html.matchAll(/@font-face \{ font-family: "IBM Plex Sans Thai"; font-weight: (\d+); src: url\("data:font\/woff2;base64,([^"]+)"\) format\("woff2"\); unicode-range: ([^}]+) \}/g)];
    expect(faces.map(([, weight]) => Number(weight))).toEqual([400, 700]);
    // The handout's own faces (its test pins their bytes to the font package), not a second copy.
    expect(html).toContain(THAI_FACES);
    for (const [, , , range] of faces) expect(range!.trim()).toBe('U+02D7, U+0303, U+0331, U+0E01-0E5B, U+200C-200D, U+25CC');
    expect(html).toContain("content=\"default-src 'none'; style-src 'unsafe-inline'; font-src data:\"");
  });

  it('keeps the faces Latin text had, with the system Thai faces as fallbacks after the embedded one', () => {
    expect(html).toContain('font: 11pt/1.55 "IBM Plex Sans", "IBM Plex Sans Thai", "Noto Sans Thai", Thonburi, system-ui, sans-serif;');
  });
});
