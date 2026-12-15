import type { LectureFormat } from '@knowsis/core';
import { THAI_FACES } from '@knowsis/engines';
import { youtubeId } from './link.ts';

// The notes a student takes away from a lecture. One builder reads the Lecture Format and fixes what goes in, in what
// order and how every time is written; the Markdown file and the printable page only draw what it returns.

interface Stamp {
  label: string;
  /** The video at this moment, when the lecture is on YouTube. */
  href?: string;
}
interface Line {
  at?: Stamp;
  /** Printed in bold before the text: a glossary term or a question number. */
  lead?: string;
  text: string;
  sub?: string[];
}
interface Notes {
  title: string;
  sections: Array<{ heading: string; paragraph?: string; lines: Line[] }>;
}

/** mm:ss, or h:mm:ss from the first hour. */
const clock = (sec: number) => {
  const h = Math.floor(sec / 3600);
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const ss = String(Math.floor(sec % 60)).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

function buildNotes(lecture: LectureFormat): Notes {
  const { url } = lecture.source;
  const at = (sec: number): Stamp => {
    if (!url || !youtubeId(url)) return { label: clock(sec) };
    const link = new URL(url);
    link.searchParams.set('t', `${Math.floor(sec)}s`);
    return { label: clock(sec), href: link.href };
  };
  const { overview, bullets } = lecture.summary;
  const sections: Notes['sections'] = [
    { heading: 'Overview', paragraph: overview, lines: [] },
    { heading: 'Chapters', lines: lecture.chapters.map((c) => ({ at: at(c.start), text: c.title })) },
    { heading: 'Summary', lines: bullets.map((b) => ({ ...(b.start === undefined ? {} : { at: at(b.start) }), text: b.text })) },
    { heading: 'Glossary', lines: (lecture.glossary ?? []).map((g) => ({ at: at(g.start), lead: `${g.term}:`, text: g.definition })) },
    {
      heading: 'Quiz',
      lines: lecture.quiz.map(({ item, anchor }, i) => ({
        at: at(anchor.start),
        lead: `Q${i + 1}.`,
        text: item.stem,
        sub: [...(item.options ?? []).map((o, k) => `${'ABCDE'[k]}. ${o}`), `Answer: ${item.answer}. ${item.explanation}`],
      })),
    },
  ];
  return { title: lecture.source.title, sections: sections.filter((s) => s.paragraph || s.lines.length) };
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The notes as Markdown. A timestamp reads [mm:ss], and links to the video at that moment when it is on YouTube. */
export function notesMarkdown(lecture: LectureFormat): string {
  const { title, sections } = buildNotes(lecture);
  const stamp = (s: Stamp) => (s.href ? `[[${s.label}]](${s.href})` : `[${s.label}]`);
  const line = (l: Line) =>
    [`- ${[l.at && stamp(l.at), l.lead && `**${oneLine(l.lead)}**`, oneLine(l.text)].filter(Boolean).join(' ')}`, ...(l.sub ?? []).map((s) => `  - ${oneLine(s)}`)].join('\n');
  const body = sections.map((s) => [`## ${s.heading}`, s.paragraph && oneLine(s.paragraph), s.lines.map(line).join('\n')].filter(Boolean).join('\n\n'));
  return `${[`# ${oneLine(title)}`, ...body].join('\n\n')}\n`;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Thai in WebKit (Safari, the Knowsis App's PDF) falls to Thonburi, and the PDF it prints holds the wrong characters: a search
// for common Thai words finds nothing and a copied line comes out as other characters. So the handout's IBM Plex Sans Thai,
// held in the page as data, is declared for WebKit only: `font: -apple-system-body` is true there and false in Chrome and Edge,
// which print Thonburi's Thai right and read Plex's tone marks over a vowel back wrong. The face holds Thai letters only,
// so Latin text keeps the faces it had.
const PRINT_CSS = `@supports (font: -apple-system-body) { ${THAI_FACES}}
@page { size: A4; margin: 16mm }
* { box-sizing: border-box }
body { margin: 0; color: #18202c; font: 11pt/1.55 "IBM Plex Sans", "IBM Plex Sans Thai", "Noto Sans Thai", Thonburi, system-ui, sans-serif; overflow-wrap: anywhere }
main { max-width: 760px; margin: 0 auto; padding: 16px }
h1 { margin: 0 0 8px; font-size: 20pt; line-height: 1.25 }
h2 { margin: 20px 0 6px; padding-bottom: 3px; border-bottom: 1px solid #c3cbd6; font-size: 13pt; break-after: avoid }
p { margin: 0 0 8px }
ul { margin: 0; padding: 0; list-style: none }
li { margin: 5px 0; break-inside: avoid }
li ul { padding-left: 20px; margin-top: 2px; color: #4f5a6b }
.at { margin-right: 6px; color: #2f3e52; font: 600 9.5pt ui-monospace, "SF Mono", Menlo, monospace; text-decoration: none }
@media print { main { padding: 0 } }`;

/**
 * The same notes as a printable page for the browser's Print to PDF. The text came from a model, so it is escaped and
 * the page's policy forbids scripts, as a second guard in the app's own origin, and lets it read fonts held as data only.
 */
export function notesHtml(lecture: LectureFormat): string {
  const { title, sections } = buildNotes(lecture);
  const stamp = (s: Stamp) => (s.href ? `<a class="at" href="${escape(s.href)}">[${s.label}]</a>` : `<span class="at">[${s.label}]</span>`);
  const line = (l: Line) =>
    `<li>${[l.at && stamp(l.at), l.lead && `<b>${escape(oneLine(l.lead))}</b>`, escape(oneLine(l.text))].filter(Boolean).join(' ')}${
      l.sub ? `<ul>${l.sub.map((s) => `<li>${escape(oneLine(s))}</li>`).join('')}</ul>` : ''
    }</li>`;
  const body = sections.map((s) => `<h2>${s.heading}</h2>${s.paragraph ? `<p>${escape(s.paragraph.trim())}</p>` : ''}${s.lines.length ? `<ul>${s.lines.map(line).join('')}</ul>` : ''}`);
  return `<!doctype html>
<html lang="${escape(lecture.source.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<title>${escape(oneLine(title))}</title><style>${PRINT_CSS}</style></head>
<body><main><h1>${escape(oneLine(title))}</h1>${body.join('')}</main></body></html>`;
}
