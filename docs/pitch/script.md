# The 7-minute script, for the live Studio (draft of 12 Dec 2026)

This is the run of show for the pitch on 15 to 18 Dec 2026, written against knowsis.vercel.app as it is served today. It follows the slide draft slide for slide; each slide's speaker notes hold the same lines. Everything in square brackets is the owner's to fill.

The demo shows three live slices (docs/PLAN.md, decision 3): Handout ProMax with a second-model fact-check and Review, Lecture Digested from a YouTube link, and the switch from a cloud model to a local model.

## Before going on

1. **Pre-run Jobs, on the pitch laptop, in the browser that will be shown.** A finished handout with its Flags still to review, a finished lecture (CVS EP.1) with a handout to check against, and one deck. A 98-minute lecture does not transcribe on stage, and a real handout run is not something to wait for there. Jobs live in that browser only: make them there, or move them with **Export ZIP** and **Import ZIP** in the Library.
2. **Keys.** The website needs none: every Role runs on Claude through Knowsis's account, and a judge who wants to try it opens knowsis.vercel.app with no code. The Knowsis App uses your own keys: its Best quality Preset needs an Anthropic key and a Google key, each tested on AI connections so the row reads Connected.
3. **The local slice** needs the PC with the GPU, Ollama running, and the Fully local Preset's models already downloaded. Home must read Ready on that Preset before the pitch.
4. **Run it twice end to end** on that laptop, on the venue's network if possible, with a stopwatch.
5. **The fallback** is the recording in `docs/pitch/recording/` (recorded replies, no sound) and the appendix slides. If a live step stalls for more than five seconds, say what it is doing, press Pause, and move to the pre-run Job.

## The seven minutes

| Time | Slide | Say | Do live |
| --- | --- | --- | --- |
| 0:00 to 0:15 | Cover | "Every medical student already uses AI to study. Nobody can tell which sentence it made up. Knowsis is study material you can check." | |
| 0:15 to 0:40 | The problem | [One true story: a wrong fact you found in an AI summary, and how long it took to find.] Then the three reasons: no source, the model marks its own work, it is shared before it is read. | |
| 0:40 to 1:00 | What Knowsis is | "One web app. You start from what you already have: the lecture video, the lecture PDF, or your handouts and the past papers." | Show Home. Point at the Ready line: it names the model that writes and the model that checks. |
| 1:00 to 1:35 | Three gates | "First, code: every bullet cites its slide. Second, a different model, checking blind. Third, you." | |
| 1:35 to 2:15 | Handout, running | Name each Stage as it runs. Do not wait for it. | Press the Medicine sample on Home, or Start on the pre-filled form. After two Stages, open the pre-run Job. |
| 2:15 to 2:35 | Handout, result | Read the fact-check line aloud. "It does not say the handout is correct. It says which lines need a person." | Scroll to the checks. |
| 2:35 to 3:20 | Review | Read the claim, then the slide it cites, then the verifier's line. | Press **Review flags**. Type the reviewer's name first, since each decision is logged under it. Approve the high Flag's fix with **A**. Show that Publish opens only now. Leave the medium Flag open and say it still waits. |
| 3:20 to 3:55 | Lecture | "A link becomes a transcript, chapters and a quiz, and each one jumps to the moment." | Paste the CVS EP.1 link, press **Check link**, then open the pre-run lecture. Click a chapter, then answer a quiz question. |
| 3:55 to 4:20 | The tutor's fact-check | "The same idea, turned on the tutor: what was said is checked against the handout." | Open Flags. Pin one fix. Open the YouTube description with its corrections block. |
| 4:20 to 4:35 | The Knowsis App | "A lecture that is not public is transcribed on your own computer." | Nothing, unless asked. |
| 4:35 to 5:00 | Any model | "The pipeline never names a model. It asks for a writer and a verifier, and you decide who fills them." | AI connections: click Best quality, Balanced, Budget. Point at "Other family". |
| 5:00 to 5:25 | Local | "No key, no cloud, no bill." | Switch the Preset to Fully local. Show Ready. Start the Medicine sample and let one Stage run. |
| 5:25 to 5:45 | Peer Tutoring Studio | "Handouts and the past papers go in. The past papers decide which ideas get a card." | Open a pre-built deck. Reveal one blank and one flowchart step. |
| 5:45 to 5:55 | Also in the Studio | "The same shape gives a case presentation, a spot-test paper and small study games." | |
| 5:55 to 6:15 | The evidence | [Only with real numbers from a committed scorecard, with the Preset beside them. Otherwise: "We built the harness and the sets; the run is this week."] | |
| 6:15 to 6:35 | How it reaches people | "It is live today, free to run with your own key, and the code is open." | |
| 6:35 to 7:00 | The ask | [The ask, in one sentence.] Then the address. | |

## What not to say

- **No accuracy figure** until `evals/results/` holds a scorecard for it. The counts on the sample handout ("18 claims checked, 16 supported") describe one sample, not how often Knowsis is right.
- **Not "it never makes mistakes".** The claim is that a mistake is cited, checked by a second model and put in front of a person before anything is shared.
- **Not the timing or the cost on the pictures.** "Made in under a minute" and "about $0.07" come from recorded replies, not from a run. Quote a time or a cost only from a run you measured.
- **Not the plan-only ChatGPT state** next to "a model from another family": with only a ChatGPT plan, the writer and the verifier are the same model, and AI connections says so.

## If asked

- **Does it work on a Mac?** Yes. The Knowsis App is a `.dmg` for Apple silicon, opened from Chrome, Edge or Firefox. Safari cannot reach the App, and that is not planned (#435).
- **Can I use my subscription?** ChatGPT Plus or Pro, through the Knowsis App's official sign-in; the first real sign-in is still to be done (#61). Claude and Gemini plans cannot be used inside another app, so the Skill Pack runs the same Pipelines inside Claude Code or Gemini's own tools.
- **Where does my lecture go?** On the website, through Knowsis's own site to Anthropic, on Knowsis's account; Knowsis stores and logs no lecture. In the Knowsis App with your own key, to the model provider you chose and nowhere else. Lectures, handouts and Jobs are kept in your browser. On the Fully local Preset nothing leaves the computer.
- **What stops a wrong handout being published?** Publish and export open only when every high Flag has a decision, and the decision is logged under the reviewer's name.
