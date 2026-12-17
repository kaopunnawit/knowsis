import { CONNECT, knowsisClaudeRuns } from './ai.ts';
import { DIGESTED } from './brand.ts';

/**
 * What a person gives, what Knowsis does, what they check and what they get, for each pillar's start screen. Plain words, in order.
 * `hosted` is what the step says on Knowsis's Claude, where there is nothing to connect.
 */
export type HowStep = { title: string; text: string; hosted?: { title?: string; text: string } };

/** A step as the person reads it: on Knowsis's Claude its `hosted` words replace its own. */
export const shown = <S extends HowStep>(step: S): S => (knowsisClaudeRuns.value && step.hosted ? { ...step, title: step.hosted.title ?? step.title, text: step.hosted.text } : step);

export const HOW: Record<'lecture' | 'deck' | 'handout', readonly HowStep[]> = {
  lecture: [
    { title: 'You give', text: 'A public YouTube lecture link, and a Google Gemini key to transcribe it. With the Companion running on your computer, it transcribes the link or a lecture file instead. Either way you need an AI connection.', hosted: { text: 'A public YouTube lecture link or a lecture file, with the Knowsis App running on this computer to transcribe it.' } },
    { title: 'Knowsis does', text: 'It transcribes the lecture, then writes chapters, a summary, a glossary and a quiz that links each question to the moment taught. It flags moments where the lecturer may have been wrong.' },
    { title: 'You check', text: 'Each flagged moment shows on the timeline. You approve and pin a suggested fix, or dismiss the flag. Only pinned fixes go into the YouTube description.' },
    { title: 'You get', text: 'Captions, notes to download or print, a YouTube description to copy, and a Lecture Format file. Knowsis posts nothing to YouTube.' },
  ],
  deck: [
    { title: 'You give', text: 'Your lecture handouts and lab manuals as PDFs, and the course name. Past papers and answer keys are optional. You need an AI connection first.', hosted: { text: 'Your lecture handouts and lab manuals as PDFs, and the course name. Past papers and answer keys are optional.' } },
    { title: 'Knowsis does', text: 'It plans one section per lecture and lab, writes short cards with blanks on whole slides, and puts each past-paper item after the card it tests. Then a model checks every line blind. It comes from another AI family when OpenRouter is the only AI you connect, or when you pick a checker from another family in AI connections.', hosted: { text: 'It plans one section per lecture and lab, writes short cards with blanks on whole slides, and puts each past-paper item after the card it tests. Then Claude checks every line blind, from the line and its slides alone. While Knowsis’s Claude runs, the checker is Claude too, the same AI family as the writer, so review the Flags with care.' } },
    { title: 'You check', text: 'On the Review screen you approve, edit or reject each Flag. Printing and publishing stay locked until every high-severity Flag has a decision.' },
    { title: 'You get', text: 'A student deck and a tutor deck, the AC-based learning PDF and the Tutor PDF to print, and a ZIP or a GitHub Pages site when you publish.' },
  ],
  handout: [
    { title: 'You give', text: 'A lecture PDF. Past papers and answer keys are optional. You need an AI connection first.', hosted: { text: 'A lecture PDF. Past papers and answer keys are optional.' } },
    { title: 'Knowsis does', text: 'It plans one topic per page in the lecturer’s order and writes each page, every bullet citing its slide. Then a model checks every claim blind. It comes from another AI family when OpenRouter is the only AI you connect, or when you pick a checker from another family in AI connections.', hosted: { text: 'It plans one topic per page in the lecturer’s order and writes each page, every bullet citing its slide. Then Claude checks every claim blind, from the claim and its slides alone. While Knowsis’s Claude runs, the checker is Claude too, the same AI family as the writer, so review the Flags with care.' } },
    { title: 'You check', text: 'You approve, edit or reject each Flag the check raises. Printing and publishing stay locked until every high-severity Flag has a decision.' },
    { title: 'You get', text: 'Pages to print to PDF for GoodNotes. From the Review screen you can also publish a study page, download a ZIP or make an Anki deck.' },
  ],
};

/** The five steps from nothing to a finished handout, for the Guide: what to do, and the screen where it happens. */
export const START: readonly (HowStep & { to: string; link: string })[] = [
  { title: 'Connect an AI', text: 'Sign in with your ChatGPT plan, add a key from Anthropic, Google Gemini, OpenAI or OpenRouter, or use a model on your computer. Keys stay on this device and go only to the provider. The check comes from another AI family when OpenRouter is the only AI you connect, or when you pick a checker from another family in AI connections.', hosted: { title: 'Nothing to connect', text: 'Every Role runs on Claude through Knowsis’s account, so there is nothing to connect. In the Knowsis App, your own AI takes over as soon as you connect one: your ChatGPT plan, a key or a model on your computer.' }, to: CONNECT, link: 'Open AI connections' },
  { title: 'Pick what to make', text: `${DIGESTED} starts from a lecture video, Peer Tutoring Studio from handouts and past papers, and Handout ProMax™ from a lecture PDF. Once Home says Ready, it offers three sample handouts.`, to: '/', link: 'Open Home' },
  { title: 'Watch it build', text: 'Knowsis works through the Stages and shows each one as it goes. You can open another screen meanwhile: the sidebar lists the Job while it runs. Closing the tab stops the run; the Job keeps the Stages it finished, and its screen offers to continue. A recording the Companion is still transcribing is not kept.', to: '/library', link: 'See your Jobs' },
  { title: 'Review the Flags', text: 'A handout or a deck shows each Flag the check raises. You approve, edit or reject it, and printing and publishing stay locked until every high-severity Flag has a decision. A Lecture marks each flagged moment on its timeline; on that line of the transcript you pin a suggested fix or dismiss the flag.', to: '/review', link: 'Open the handout Review screen' },
  { title: 'Print or share', text: 'Print a handout to PDF for GoodNotes. From the Review screen you can also publish a study page, download a ZIP or make an Anki deck. A Lecture gives captions, notes, a YouTube description to copy and a Lecture Format file; Knowsis posts nothing to YouTube.', to: '/library', link: 'Find it in All Jobs' },
];
