# A real run on local models, 13 Dec 2026

The Fully local Preset, run for real on one laptop: a handout from the Medicine sample and a lecture through Lecture Digested. The Studio was the live site, https://knowsis.vercel.app. Every model ran on the laptop, in Ollama or in the Companion. No cloud model was called: the driver refused any request to a model host, and none was attempted.

Each run was made once. A number here is one measurement on one computer, not an average. No time was measured on a PC with a GPU.

## The computer

| | |
| --- | --- |
| Computer | MacBook Air (Mac14,2), Apple M2, 16 GB, macOS 27.2.1 |
| Model server | Ollama 0.40.21, with `OLLAMA_CONTEXT_LENGTH=32768`, the context the Studio asks for |
| Planner and writer | `gpt-oss:20b`, 13.8 GB on disk |
| Verifier, vision and fast | `gemma4:12b`, 7.7 GB on disk |
| Transcriber | Whisper large-v3 in the Companion 0.1.2, backend `faster-whisper-cpu` (int8). The Companion found no GPU backend on this Mac. |
| Coder | `qwen3.6:27b` was not downloaded. A handout and a lecture do not use it. |

## What it found

| Step | Result | Time |
| --- | --- | --- |
| Download both Ollama models | 21.5 GB | 7 min 13 s |
| Download Whisper large-v3 | 3.09 GB | 45 s |
| Save and test, in the Studio | "gpt-oss:20b answered in 69.3 s; 2 models found" | 1 min 9 s |
| Handout, the Preset as it ships | Stopped at the 2-hour limit with 2 of 6 topics written | 2 h |
| Handout, Gemma 4 12B also planning and writing | Stopped at the 2-hour limit with 3 of 6 topics written | 2 h |
| Lecture, transcribing 10 minutes of audio | Finished | 1 h 17 min 48 s |
| Lecture, analysis by gpt-oss 20B, the Preset's writer | Failed twice. See below. | 26 min and 32 min before each failure |
| Lecture, analysis by Gemma 4 12B | Finished: 6 chapters, a summary, 11 glossary terms, 6 quiz questions, 6 Flags | 15 min 34 s |

The laptop also restarted itself once, about a minute after the first lecture analysis failed. Its panic report (iBoot, SOCD) names no process and no reason for the crash.

## The handout, with the Preset as it ships

The Medicine sample, a 10-page deck written for testing. The clock starts at the click on Home's link "Try the Medicine sample handout".

| Stage | Model | From | To | Took |
| --- | --- | --- | --- | --- |
| Inventory and numbering | Gemma 4 12B, reading the page images | 0.8 s | 80.1 s | 1 min 19 s |
| Topic plan | gpt-oss 20B | 80.1 s | 729.0 s | 10 min 49 s |
| Past-paper pool | none, the sample has no past papers | 729.0 s | 729.9 s | under 1 s |
| Pages, topic 1 of 6 | gpt-oss 20B | 729.9 s | 4,227.6 s | 58 min 18 s |
| Pages, topic 2 of 6 | gpt-oss 20B | 4,227.6 s | 7,186.2 s | 49 min 19 s |
| Pages, topic 3 of 6 | gpt-oss 20B | 7,186.2 s | stopped at 7,200 s | |

- The plan named 6 topics and skipped 1 page.
- Each topic took three writer calls. The page rules sent the first two answers back, and the third still left problems, so both written topics are marked Check for a person.
- Topic 1's three calls wrote 12,272 tokens in 58 min 18 s, and topic 2's wrote 11,999 in 49 min 19 s. That is 3.5 to 4 tokens a second.
- Build and check, the fact-check and the Review were not reached. There is no time for them, and no Flag was raised or decided.
- "Start again: Pages" keeps the topics already written, so a second sitting would go on from topic 3. It was not run.

## The handout, with Gemma 4 12B also planning and writing

A second try, to see whether the smaller model finishes. The Studio warns on this set-up that the verifier is then the writer's own family.

| Stage | Took |
| --- | --- |
| Inventory and numbering | 1 min 7 s |
| Topic plan | 7 min 44 s |
| Pages, topic 1 of 6 | 44 min 3 s |
| Pages, topic 2 of 6 | 37 min 38 s |
| Pages, topic 3 of 6 | 28 min 50 s |
| Pages, topic 4 of 6 | stopped at 2 hours |

Gemma 4 12B wrote about 11 tokens a second, three times gpt-oss 20B's rate, and about twice as many tokens for each call (6,232 to 10,786, against 2,026 to 7,717). Each topic again took three writer calls.

## Lecture Digested

The first 10 minutes of CVS EP.1, the public lecture of the eval set `cvs-ep1`, as an audio file chosen on the Lecture screen. The Companion ran from source on the laptop.

**Transcription finished.** From the click on "Start: transcribe on this computer" to the first analysis step, the 10 minutes of audio took 4,667.7 s: 1 h 17 min 48 s, close to 8 times the audio's length. The first "Transcribed" line came 60.7 s after the click. The Companion's process used about 7 cores' worth of processor time for nearly the whole run. Its pace between progress lines was uneven, and the logs do not say why.

**The analysis did not finish with the Preset's writer.**

1. First try, straight after the transcription. gpt-oss 20B answered the analysis request after 22 minutes with 5,510 tokens. The Studio then asked again, which the gateway does once when an answer does not fit the shape it asked for (`packages/ai/src/gateway.ts`). Four minutes into the second request the browser cut it. Chrome's console says "Permission was denied for this request to access the loopback address space". The Studio stopped the Job with "No model server answered at that address", although Ollama was running and answering. The laptop restarted itself about a minute later.
2. Second try, after the restart, with Continue on the same Job. The Job had kept its transcript, so only the analysis ran. The browser cut the request the same way after 32 minutes, with 5,184 tokens written. The repo's test suite ran on the laptop during this try, so its speed is not a clean measurement.

Why Chrome ends the request is not known. Each time, Ollama was still answering its other requests, and the model was still writing when it was cut off. In the first try it wrote at its usual 4 tokens a second until the cut. In the second it had slowed to under 1 token a second by then.

**The analysis finished with Gemma 4 12B as the writer.** Third try, Continue on the same Job with the Writer Role changed to Gemma 4 12B and the rest of the Preset as it ships. One request, 15 min 34 s from the click to the finished lecture. The Lecture screen then showed 6 chapters, a summary, 11 glossary terms, a quiz of 6 questions and 6 Flags, all 6 of the kind "Check the audio". Nothing was decided on the Flags, and nobody has checked the model's summary, quiz or glossary. Some tests and small scripts ran on the laptop during this try.

## What limits it

- **Memory, for the writer.** `ollama ps` showed gpt-oss 20B taking 14 GB at a context of 32,768 tokens, split 23% on the processor and 77% on the GPU. The laptop has 16 GB, and swap stood at about 11 to 15 GB after the first handout's first ten minutes.
- **Gemma 4 12B fits.** It took 8.4 to 10 GB, all of it on the GPU.
- **The transcriber ran on the processor alone.** The Companion found no GPU backend for Whisper on this Mac.
- **Three writer calls a topic.** Neither model's first or second answer met the page rules, for any topic, so each topic cost three calls.

## What was not measured

- Any time on a PC with a GPU.
- Build and check, the fact-check and the Review of a handout written by local models.
- A second run of anything, so no number here says how much the times vary.
- The download times depend on the connection they were made on.

## The pictures and the logs

Neither is in git.

- `docs/pitch/screens/local-real/`: the Studio's screen at each step, numbered in the order they were taken, and a picture every two minutes of each long step in the folders `handout-timeline`, `handout-gemma-timeline`, `lecture-timeline` and `lecture-continue-timeline`. The finished lecture is pictures 81 to 89.
- These pictures show the real, unreviewed output of local models. The topic names on them are a model's own words. Nothing in them was approved or rejected.
- The pictures taken after the second handout show "Gemma 4 12B writes" in the Studio's status line, also on the first handout's screens, because the line shows the Roles at the time of the picture.
- The step logs, the Ollama and Companion logs, memory samples every 30 seconds, the two stopped Jobs as Job files, the finished lecture as a Lecture Format file, the list of hosts the browser contacted and the script that drove the browser are in `.audit/local-run/` on the laptop that made the run.
