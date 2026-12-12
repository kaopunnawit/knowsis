# The backup recording

One continuous video of the live Studio at https://knowsis.vercel.app, for the owner to play if the live demo fails on 15 to 18 Dec. Every model call in it is answered by a recorded reply: the run made 27 requests to model hosts, the capture answered all 27, and the harness's guard (shots.ts) refused none. Fake keys only. Nothing was published and no real GitHub, Ollama, Knowsis App or judge call was made.

Capture: `apps/web/pitch/recording.capture.ts` (1 test). Output: `docs/pitch/recording/`. A run keeps its raw video under `PITCH_RESULTS`.

## Files

| File | What it is | Size |
| --- | --- | --- |
| docs/pitch/recording/knowsis-demo-recorded-replies.webm | The video, VP9, 1280x720, 25 fps, no audio, 2:54 (174.36 s). Playwright's own recording, cut to start at the first frame that shows Home whole, re-encoded. | 6.8 MB |
| docs/pitch/recording/knowsis-demo-recorded-replies.mp4 | The same video, H.264 yuv420p, no audio, `+faststart`, CRF 20 (the script lowers the quality in steps if a take passes 20 MB). | 11.0 MB |
| docs/pitch/recording/knowsis-demo-recorded-replies-still.png | One frame from the middle of the Review (62.3 s + 1.5 s): the contradicted Flag with its claim, the cited slide s4, the verifier's line and the reviewer's name typed. 1280x720. | 0.2 MB |

## How it was made

- One Playwright context made in the file (`recordVideo`, viewport 1280x720, device scale 1, a Mac's Chrome user agent, motion not reduced), so the text is as sharp as a projector shows it. The harness's guard still sits on that context and fails the run on any unanswered model request.
- Playwright's video draws no pointer. A 24 px yellow dot with a dark rim follows the mouse, drawn by an init script in the top frame only. It cannot follow the pointer over the YouTube player (that is another frame), and the video never points there.
- Every click is a pointer path (22 steps) and then a click; the link and the reviewer's name are typed at 70 ms a key; scrolls are eased over 0.6 to 0.9 s. Sleeps are only the holds named in the kickoff plus 250 ms before each click and a few short beats.
- Playwright's video needs its own ffmpeg build, installed once with `pnpm exec playwright install ffmpeg` (it goes in Playwright's own cache, outside the repo). The MP4 and the still are made afterwards with the computer's `ffmpeg`.
- `PITCH_FAST=1` skips the holds, `PITCH_ONLY=home,handout,review,lecture,models,end` picks parts, `PITCH_SNAPS=<folder>` saves a picture at each step. None of the three writes the deliverables.

## Timeline (seconds into the video, as the log prints them)

| Time | On screen |
| --- | --- |
| 0:00 | **Home**, Ready on Best quality: "Claude Opus 5.5 · high effort writes, Gemini 4 Carbon · high effort checks." Held 3 s, then the pointer goes to Handout ProMax. |
| 0:04 | Handout ProMax, the empty form. |
| 0:11 | Form filled: `heme_metabolism_2026.pdf`, Cardiovascular, hematology, "2 files chosen" (two past papers). Held 2.5 s. |
| 0:14 | Start. "Reading heme_metabolism_2026.pdf", "Rendering page 2 of 8", "Reading past paper 1 of 2", 1.5 s each. |
| 0:21 | Stage 1 Inventory and numbering, 2.5 s. 0:24 Stage 2 Topic plan. 0:27 Stage 3 Past-paper pool. |
| 0:30 | Stage 4 Pages, "Writing topic 2 of 3: Synthesis and its rate-limiting step". 0:32 **Pause**: "Paused. Continue takes it up at the Stage it was in." (2 s). 0:35 **Continue: Pages**. Then "Writing the summary pages and hooks…". |
| 0:40 | Stage 5 Build and check. 0:44 Stage 6 Fact-check. |
| 0:47 | Finished: "Made in under a minute · 18 claims checked · 2 Flags · about $0.07 at list prices", Review 2 flags. Held 3 s. |
| 0:51 | Scroll to "Checks so far": Fact-check, "18 claims checked blind by google:gemini-4-carbon: 16 supported, 1 contradicted, 1 unsupported or uncertain. 2 Flags, 2 still to review (1 high)." Held 4.5 s. |
| 0:57 | **Review**: the two Flags, "Publishing stays locked until the high-severity flag is approved, edited or rejected." Then the reviewer's name, "Tutor Ploy", is typed. |
| 1:02 | The contradicted Flag: claim "Lead inhibits ⟨ALA synthase⟩", cited slide s4, the verifier's line "The cited page says the opposite." (3 s). 1:06 the suggested fix "Lead inhibits ⟨ALA dehydratase⟩" with Approve fix (3 s), then Approve fix is clicked. |
| 1:11 | The second Flag, unsupported: claim "Barbiturates induce ALAS2 in the liver.", its cited slide s7 "Porphyrias", the verifier's line "The cited page does not say this." Held 3 s. **Nothing is decided on it.** |
| 1:16 | The gate is open on the High Flag alone: "2 flags, 1 still to review. Every high-severity flag has a decision; the handout can be exported and published." Publish is enabled (the pointer rests on it, not clicked), the list shows the unsupported Flag open and the High Flag Approved. Held 3 s. |
| 1:21 | The approved Flag is clicked and "The page" shows the handout page re-drawn with the approved wording, "Lead inhibits ⟨ALA dehydratase⟩." (3.5 s). |
| 1:25 | **Lecture Digested**: the YouTube link is typed, Check link, the real title and thumbnail of the owner's lecture appear (1:35). |
| 1:39 | Start. "Transcribing 0:00–15:00 of 1:38:11" (2.5 s), 1:41 "Transcribing 15:00–30:00" (2.5 s), the other windows pass at once, 1:44 "Writing chapters, summary, quiz and flags…" (2.5 s). |
| 1:47 | The finished lecture: title, "Made in under a minute · 1 Flag · about $0.01", player, transcript with the 15:05 Flag (3 s). |
| 1:51 | Quiz tab (2 s); 1:55 the answer B Hypercalcemia clicked, "Calcium raises the threshold." (2.5 s). |
| 2:01 | Flags tab, "CVS handout" chosen, Check against this handout: "Listing what the tutor states…" (2.5 s); 2:04 "Checking the tutor's statements: part 1 of 2" (2.5 s). |
| 2:07 | The Flags with handout pages: "Not what the handout says · handout page 2", "Fix: Ca²⁺ raises the threshold potential." (3.5 s). 2:13 Approve and pin on that Flag: "Pinned to the description" (2.5 s). |
| 2:18 | A chapter (10:00 Electrolytes) is clicked. The player goes black (see below). 1.8 s. |
| 2:21 | **Any model**: AI connections. 2:24 Best quality, 2:27 Balanced, 2:29 Budget, 1.5 s each, Roles change. 2:31 the pointer rests on the Verifier's "Other family" (3 s). |
| 2:34 | Fully local: Roles become gpt-oss 20B, Gemma 4 12B, Qwen 3.6 27B. 2:38 Save and test: "The Fully local Preset uses models this server does not have", `ollama pull` lines. |
| 2:42 | Download all 2 in Knowsis: "Asking Ollama…", then the bar at 2.4 of 8.0 GB, 5.6 of 8.0 GB, then the second model at 3.2 of 8.0 GB. |
| 2:47 | "gpt-oss:20b answered in 0.0 s; 3 models found", Connected. |
| 2:51 | **Home**: "Ready gpt-oss 20B writes, Gemma 4 12B checks." Held 3 s. End at 2:54. |

## What on screen is a recorded reply and must not be presented as a real model's answer

- **Home, Ready**: the Studio's own reaction to the fake keys `sk-ant-e2e` and `AIza-e2e`; no key was tested against a provider.
- **Handout**: the lecture is `e2e/fixtures.ts`'s 8-slide "Heme metabolism" deck, made in the browser, and the two past papers are generated PDFs of the AIP item; none is a real lecture or paper. The topic plan, every bullet, Check, summary, mnemonic, diagram and the hook (House M.D. S1E22) are recorded replies. The bullets restate each slide's own words.
- **The planted wrong claims**: "Lead inhibits ⟨ALA synthase⟩" (contradicted, fix "ALA dehydratase" from the slide) and "Barbiturates induce ALAS2 in the liver" (unsupported) are written into the recorded writer reply on purpose (review.spec.ts), and the verifier's lines and the counts "16 supported, 1 contradicted, 1 unsupported or uncertain" are canned. No model found them. The reviewer "Tutor Ploy" is the spec's name.
- **The second Flag is left undecided.** The video shows it (claim, cited slide, verifier's line) and decides nothing on it, so no scripted click puts a reviewer's name on an unsupported claim. The Review's own lines say "2 flags, 1 still to review" next to the enabled Publish.
- **Numbers**: "Made in under a minute", "about $0.07" and "about $0.01 / $0.02" come from the mock replies' token counts at list prices and from the mock's timing. They are not a real run's time or cost.
- **Lecture**: only the title, channel, length (1:38:11) and thumbnail come from YouTube (the owner's real public video). The transcript lines, chapters (Intro, Electrolytes, ECG), summary, quiz, glossary, the 15:05 Flag, the windows' timing, the check's statements and verdicts are `lecture.spec.ts`'s recorded replies; the lecturer does not say them. The windows after 15:00 return no speech.
- **"CVS handout"** the lecture is checked against is a two-page stand-in written into the browser's store (pages "ECG: QT interval" and "Ca raises the threshold potential", 4-byte placeholder images). It is not a handout Knowsis made, and "handout page 2" is its page 2. It appears in the sidebar from 1:26.
- **Any model**: the model names are the Studio's catalogue. The local server is a stand-in the capture answers; its download sizes (8.0 GB for each model, progress 2.4, 5.6 and 3.2 GB), "answered in 0.0 s" and "3 models found" are placeholders from `connections.spec.ts`, not real downloads or speeds.
- **Home at the end**: "Made in this browser: 1 handout and 1 lecture · 18 claims checked · 5 Flags" counts the jobs made above, the stand-in included.

## Where the video differs from the kickoff, and what it cannot show

- **The chapter click is last in the Lecture part, not before the Quiz.** YouTube does not stream to this automated Chrome: after a chapter is clicked the real player goes black (no picture, no spinner). Done early it left a black box beside 50 s of the lecture, so it is the last step there, 1.8 s. In a person's own browser the click plays the video. The real player's picture before the click is the real thumbnail.
- **The reviewer's name is typed before the decisions, not after**: the review log records the name at the moment of each decision (the field defaults to "Reviewer").
- **The Contradicted Flag's hold is in two views (3 s + 3 s), not one**: claim, slide and verifier's line fit one screen; the suggested fix and its buttons need a short scroll down.
- **The Publish dialog is not opened** (it would imply publishing with a Flag open); Publish is shown enabled, and the handout page is shown instead, by clicking the approved Flag.
- After Approve fix the Studio itself scrolls down to "The page" (its own behaviour); the recording scrolls back up to the second Flag.
- At 2:54 the video is a little under the 3 to 4 minutes the script names; the holds are the ones named. No audio.
- Not recorded: a real model answering, a real YouTube play, a real GitHub publish or Anki push, the Knowsis App.
- One page error line in the console, "Failed to load resource: net::ERR_CONNECTION_REFUSED" (twice), comes from the capture refusing the Knowsis App's address; nothing on screen shows an error.

## Checked by watching it

On 12 Dec 2026 a frame every 10 seconds, and one frame after each Review step, were opened: the order is the table above, no frame is blank or mid-navigation, the first frame is Home whole, and no error shows. A scan of every frame for a uniform picture found none.

## Re-record

```
cd apps/web && PITCH_CHROME="<path to Chrome>" pnpm exec playwright test -c pitch/playwright.config.ts pitch/recording.capture.ts --project desktop
```

About 4 minutes of recording and 1 more for ffmpeg; it needs the network (the live site, YouTube, cdnjs for the diagram script). It overwrites the three files. 1 test, passing.
