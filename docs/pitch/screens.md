# Every picture, by folder

The pictures were taken from https://knowsis.vercel.app on 12 Dec 2026 by the capture files in `apps/web/pitch/` ([README](README.md) says how to retake them). They are not in git: the set is about 130 MB, and one command draws it again. Each table gives the file under `docs/pitch/screens/`, what it shows, and which recorded reply or fixture its content came from.

Nothing in any picture is a model's real answer. Where a picture shows a time, a cost, a count of claims, a transcript, a Flag or a download size, it comes from a recorded reply or a test fixture.

## AI connections and the tour

Taken from https://knowsis.vercel.app (the live Studio) by `apps/web/pitch/connections.capture.ts`, `tour.capture.ts` and `tour.phone.capture.ts`. Desktop pictures are 1280 px wide at twice the pixels; where a picture holds the Preset buttons and the whole Roles table, or a long dialog, the window is made taller for that one picture (1280 x 900 to 1280 x 1240), and those are marked "tall". Phone pictures are a Pixel 7 (412 px wide at 2.625x), under `phone/`.

Every model, local-server, Knowsis App and judge-session request was answered by the capture; the harness's guard saw none unanswered. Fake keys only (`sk-ant-e2e`, `AIza-e2e`, `sk-e2e`, and `sk-ant-e2e-pitch-Z9Y8`, which shows as `····Z9Y8`). The judge code `demo-judge-code` is made up and answered by the capture's own `/api/session`; it is typed into a masked field and never shown.

"Use" says how the lead might use a picture: **slide** for the one a slide would carry, **detail** for a close-up, variant or second state.

Where a picture's content comes from, "Studio" means the live app's own text and layout with nothing added; "data/gallery.json" is the repo file the live site is built from (the capture asserts the live page matches it); the recorded replies are the ones in `apps/web/e2e/`: `CLAUDE_OK` and `CLAUDE_REFUSED` (connections.spec.ts, connect-dialog.spec.ts), Ollama's replies (connections.spec.ts, and `llama3.2:1b` from connect-dialog.spec.ts), the Knowsis App's replies and `student@example.com` (chatgpt.spec.ts), the site session (judge.spec.ts).

Rerun: `cd apps/web && PITCH_RESULTS=../../.audit/pitch-results-connect PITCH_CHROME="<path to Chrome>" pnpm exec playwright test -c pitch/playwright.config.ts pitch/connections.capture.ts --project desktop` (23 tests), the same with `pitch/tour.capture.ts` (18 tests), and with `pitch/tour.phone.capture.ts --project phone` (8 tests).

### home/ (17)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-first-visit | Home with no AI connected: "First step", Connect an AI link, the three pillars. | Studio | slide |
| 02-first-visit-whole-page | The whole of Home with no AI: pillars, More tools, Finished examples. | Studio | detail |
| 03-status-first-step | The top of Home with the "First step" status line. | Studio | detail |
| 04-status-one-more-step-provider-not-connected | "One more step: your models run on Anthropic, which is not connected" (Best quality Preset, only a Google key). | Studio, fake Google key | slide |
| 05-status-one-more-step-nothing-fills-the-roles | "One more step: nothing you connected can fill the planner, writer, verifier and vision" (a local server address with no listed model). | Studio, fake local address | slide |
| 06-status-one-more-step-local-models-missing | "One more step: your Roles use gpt-oss:20b and gemma4:12b, which your local model server did not list" and no sample offered (Fully local Preset, a server that lists only llama3.2:1b, reached through the question). | Ollama reply with `llama3.2:1b` (connect-dialog.spec.ts) | slide |
| 07-ready | Home "Ready: Claude Opus 5.5 writes, Gemini 4 Carbon checks" with the three sample handouts (Biology, Medicine, Physics). | Studio, fake Anthropic and Google keys | slide |
| 08-ready-one-key-no-transcriber | "Ready" with one key: the same family writes and checks, and a Lecture link has no transcriber yet. | Studio, fake Anthropic key | detail |
| 09-ready-whole-page | The whole of Home when Ready, sidebar's Preset card at the bottom. | Studio | detail |
| 10-pillars | The three pillars: Lecture Digested, Peer Tutoring Studio, Handout ProMax, each with Start and See an example. | Studio | slide |
| 11-ready-with-sample-handouts | The top block of Home when Ready, with the "Try a sample handout" row. | Studio | detail |
| 12-more-tools | The More tools list: Case presentation, Spot test, Playground, each marked Preview. | Studio | detail |
| 13-finished-examples | The Finished examples strip: a handout, a deck, a case and a game. | data/gallery.json | detail |
| 14-continue-a-job-whole-page | Home with one stored Job: the Continue section and the sidebar's Recent row (a lecture titled CVS EP.1, never run). | The lecture title the specs use throughout, stored as e2e/home.spec.ts stores one | detail |
| 15-ready-fully-local | The same Job-ready Home on the Fully local Preset: "gpt-oss 20B writes, Gemma 4 12B checks", with the samples. | Ollama replies (connections.spec.ts), after the download in local-models/ | slide |
| 16-ready-chatgpt-plan | Home "Ready" with a ChatGPT plan's model writing and checking, and the transcriber note. | Knowsis App replies (chatgpt.spec.ts) | detail |
| 17-continue-row | The Continue row alone: the stored lecture with its Open button. | as 14 | detail |

### connections/ (29)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-first-visit-question | A first visit to a screen that is not Home: "How do you want to connect an AI?" with ChatGPT, models on your computer, and an API key. | Studio | slide |
| 02-first-visit-warning | "Not now" closes the question and the Studio says what cannot be made without an AI, with Connect an AI and Look around. | Studio | slide |
| 03-way-key | The key way: a plan is not a key, a provider list, Get a key, Save and test off until a key is typed. | Studio | slide |
| 04-way-key-typed | A fake key typed into the masked field. | fake key | detail |
| 05-key-testing | The key being tested: "Testing…" with the button off (the provider's answer is held). | `CLAUDE_OK`, held | slide |
| 06-key-connected | "claude-haiku-5-5 answered in 0.1 s" and "Connected. Knowsis can make a handout now." | `CLAUDE_OK` | slide |
| 07-sidebar-names-the-models | The sidebar's card after connecting: "Preset · Automatic", "Claude Sonnet 5.5 writes", "Claude Sonnet 5.5 checks", AI connections link. | Studio | detail |
| 08-key-refused | A wrong key: "Anthropic did not accept this key. Copy the whole key again and save it." | `CLAUDE_REFUSED` (401) | slide |
| 09-key-connected-other-provider-missing | A key that works while the Balanced Preset also needs Google: "Connected, but your Roles also run on Google Gemini, which is not connected." | `CLAUDE_OK` | detail |
| 10-page-no-ai | AI connections with nothing connected: Judge access box, Preset buttons (Automatic pressed), Roles all "Nothing connected fills this Role". | Studio (the live site answers its own `/api/session`) | slide |
| 11-page-no-ai-whole-page | The whole AI connections screen with nothing connected: Roles, Providers, Publishing, the Skill Pack note, where keys go. | Studio | detail |
| 12-page-add-key | Add key on the Anthropic row: the masked key field, Save and test, Get a key. | fake key | detail |
| 13-page-key-testing | The Anthropic row showing "Testing…". | `CLAUDE_OK`, held | slide |
| 14-page-key-connected | The Anthropic row Connected, with `····Z9Y8` and "claude-haiku-5-5 answered in 0.1 s". | `CLAUDE_OK` | slide |
| 15-keys-stay-on-this-device | "Where your keys go": saved in this browser only, sent only to the provider. The capture asserts the key never appeared in an address, in the console, or in a request to any host but api.anthropic.com. | Studio | slide |
| 16-page-key-refused | The Anthropic row "Not working" with "Anthropic did not accept this key." | `CLAUDE_REFUSED` (401) | detail |
| 17-preset-automatic | The Automatic Preset ("Fills each Role from the AI you connected") with its Roles table. Tall. | Studio, fake keys | slide |
| 18-preset-best-quality | Best quality ("Handouts and decks you publish"): Claude Opus writes, Gemini Carbon checks, Other family. Tall. | Studio | slide |
| 19-preset-balanced | Balanced ("Everyday study material") and its Roles. Tall. | Studio | slide |
| 20-preset-budget | Budget ("Drafts and large batches") and its Roles. Tall. | Studio | slide |
| 21-preset-openai | OpenAI ("People with an OpenAI key"): GPT writes, Gemini checks. Tall. | Studio | slide |
| 22-preset-fully-local | Fully local ("Private or offline work on your own computer"): gpt-oss, Gemma, Qwen and Whisper. Tall. | Studio | slide |
| 23-roles-other-family | The Verifier row on Balanced: Gemini 4 Hydrogen, "Other family". | Studio | slide |
| 24-warning-same-family | Verifier set to Claude Opus 5.5 on Balanced: "Same family as the writer" and the warning "Checks use the same family as the writer. Add a second key for a stronger check." Tall. | Studio | slide |
| 25-warning-same-family-closeup | The Verifier row with the "Same family as the writer" badge. | Studio | detail |
| 26-role-overridden | The Preset block saying "1 role changed from Balanced". | Studio | detail |
| 27-specialty-profile | The Specialty profile picker, MDCU medicine, "Sets the subject colours, exam labels and Hook source of new handouts." It is the only profile in data/profiles. | Studio, data/profiles | detail |
| 28-skill-pack-note | "Have Claude Pro or Google AI Pro?" with Get the Skill Pack, and Where your keys go. | Studio | detail |
| 29-sidebar-no-ai | The sidebar's card with no AI: "No AI connected yet. Add a key or a local model to start." | Studio | detail |

### local-models/ (12)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-question-local-step | The local step of the question: what it needs, Ollama's address http://localhost:11434/v1, Save and test. | Studio | slide |
| 02-question-not-running | A server that is not running: "No model server answered at that address", then the steps for a Mac (Download Ollama, the three `ollama pull` lines, the OLLAMA_ORIGINS line, context length). Tall. | connection refused, answered by the capture | slide |
| 03-card-not-running | The same steps on the AI connections card, "Not working". | as 02 | detail |
| 04-question-refuses-this-page | A server that refuses this page (403): "running at that address, but it does not let this page talk to it", with the OLLAMA_ORIGINS line naming this site. Tall. | 403, answered by the capture | slide |
| 05-card-refuses-this-page | The same on the card. | as 04 | detail |
| 06-card-lacks-models | A server that lists only gpt-oss:20b: Connected, "The Fully local Preset uses models this server does not have", the two `ollama pull` lines and "Download all 2 in Knowsis". | Ollama replies (connections.spec.ts) | slide |
| 07-download-asking | Download started: "Asking Ollama for gemma4:12b…, then 1 more", a pulsing light, the button off, the bar empty. | the pull held by the capture | slide |
| 08-download-first-model-part-way | "Downloading gemma4:12b: 2.4 of 8.0 GB, then 1 more", the bar a third full. | progress lines written by the capture; the 8 GB total is the placeholder of connections.spec.ts, not Ollama's real size | slide |
| 09-download-last-model | "Downloading qwen3.6:27b: 3.2 of 8.0 GB", the last one. | as 08 | detail |
| 10-models-listed-connected | The server tested again by itself: "gpt-oss:20b answered in 0.0 s; 3 models found", Connected, nothing left to download. | Ollama replies | slide |
| 11-roles-on-local-models | The Fully local Preset's Roles table with every Role on a local model. Tall. | Studio | detail |
| 12-question-connected-models-missing | A server that lists only llama3.2:1b: connected, "Download all 3 in Knowsis", and "Connected, but your Roles use gpt-oss:20b and gemma4:12b, which your local model server did not list." Tall. | Ollama reply with `llama3.2:1b` (connect-dialog.spec.ts) | slide |

### knowsis-app/ (17)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-row-no-app-mac | The ChatGPT row with no Knowsis App, as a Mac sees it: Download the Knowsis App (.dmg), Apple silicon and macOS 14, Chrome Edge or Firefox not Safari, Open Anyway. | Studio, Mac user agent | slide |
| 02-row-no-app-windows | The same row as Windows sees it: the .exe, "More info, then Run anyway". | Studio, Windows user agent | slide |
| 03-row-no-app-linux | The same row on Linux: "Run the Companion from source", no download. | Studio, Linux user agent | detail |
| 04-question-no-app-mac | The question's ChatGPT way with no App: the download button and Continue with ChatGPT off. | Studio, Mac user agent | detail |
| 05-row-app-running | With the App answering: the row Not connected with Continue with ChatGPT on, no download offer. | Knowsis App replies (chatgpt.spec.ts) | slide |
| 06-sign-in-waiting | "Waiting for sign-in…" and "Finish signing in on OpenAI's page, which the Knowsis App opened in your browser." | as 05 | slide |
| 07-signed-in | "Signed in as student@example.com", Connected, Sign out. | `student@example.com` of chatgpt.spec.ts | slide |
| 08-roles-filled-by-the-plan | The Roles table with GPT-6 Luna filling the Roles from the plan's model list (and the same-family warning, since one plan is one family). Tall. | plan models `gpt-6-luna` and `a-model-of-tomorrow` of chatgpt.spec.ts | slide |
| 09-signed-out | After Sign out: Not connected, Continue with ChatGPT back. | as 07 | detail |
| 10-question-chatgpt-ready | The question's ChatGPT way with the App running. | as 05 | detail |
| 11-question-chatgpt-waiting | The question waiting for the sign-in. | as 06 | detail |
| 12-question-chatgpt-connected | "Connected. Knowsis can make a handout now." | as 07 | slide |
| 13-plan-models-not-known | A plan whose models Knowsis does not know: Connected, and "Knowsis does not know this plan's models yet… pick one of its models for each Role above." | `a-model-of-tomorrow` of chatgpt.spec.ts | detail |
| 14-plan-model-picked-for-the-writer | The Writer given that model by hand; the note is gone. Tall. | as 13 | detail |
| 15-no-plan-usage | A sign-in with no plan usage: "No plan usage" and why. | chatgpt.spec.ts | detail |
| 16-sign-out-not-confirmed | "Signed out on this computer. OpenAI did not confirm that it ended the sign-in on its side." | chatgpt.spec.ts | detail |
| 17-sign-in-not-started | The App's own sentence when a sign-in is already open in the browser. | chatgpt.spec.ts | detail |

### judge-mode/ (8)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-judge-access-box | The Judge access box on AI connections: "Have a judge code?" | `/api/session` answered 401 by the capture | slide |
| 02-wrong-code | A wrong code: "That judge code is not right." | judge.spec.ts's message, answered by the capture | detail |
| 03-signed-in | "Judge mode: AI runs on Knowsis's account", Signed in, Sign out; the Preset buttons and the Roles are locked. | answered by the capture | slide |
| 04-every-role-on-knowsis-account | Balanced pressed and disabled, every Role on a Claude or Gemini model, all locked. Tall. | Studio | slide |
| 05-sidebar-judge-mode | The sidebar's card: Preset Balanced, "Judge mode: AI runs on Knowsis's account". | Studio | detail |
| 06-home-judge-mode | Home as a judge sees it: "Judge mode. The AI runs on Knowsis's account. Tap a sample to watch a handout build." with the three samples. | Studio | slide |
| 07-signed-out-own-keys-back | After sign-out: the code box is back and the person's own Preset (Best quality) returns. | Studio | detail |
| 08-judge-link-signed-in | A `?judge=` link signs in with no click; the code is taken out of the address (asserted). | answered by the capture | detail |

### for-mdcu/ (6)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-top | For MDCU: two large doors, Handout ProMax and AC-based learning, each "Open in Google Drive". | data/gallery.json | slide |
| 02-whole-page | The whole screen (it is short). | data/gallery.json | detail |
| 03-door-handout-promax | The first door: "ใช้ตอนเรียน", Finished handouts, ready to print or to open in GoodNotes. | data/gallery.json | detail |
| 04-door-ac-based-learning | The second door: "ใช้ทวนก่อนสอบ", Peer-tutoring files built around past exam questions. | data/gallery.json | detail |
| 05-opens-the-handout-folder-on-google-drive | What the first door opens: the Drive folder in a second tab (Y1/1 coming soon, Y1/2), signed out. | the real folder, as Drive serves it to a signed-out browser | detail |
| 06-opens-the-ac-learning-folder-on-google-drive | The second door: the AC-based learning Drive folder, signed out. | the real folder | detail |

### examples/ (16)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-top | Examples: cases, games and flashcards by year, semester and subject. | data/gallery.json | slide |
| 02-whole-page | The whole screen: Year 1 Semester 1 (RESP, CVS) and Semester 2 (Neuroscience). | data/gallery.json | detail |
| 03-card-acute-limb-ischemia | The case card (CVS I case 4). | data/gallery.json | detail |
| 04-card-idiopathic-pulmonary-fibrosis | The case card (RS I case 1). | data/gallery.json | detail |
| 05-card-pft-labyrinth-escape | The game card. | data/gallery.json | detail |
| 06-card-nsi-recap-flashcards | The flashcards card. | data/gallery.json | detail |
| 07-opens-acute-limb-ischemia | What opening the case does: its live site in a second tab. | the live example site | slide |
| 08-opens-idiopathic-pulmonary-fibrosis | The second case's live site. | the live example site | detail |
| 09-opens-pft-labyrinth-escape | The game's live site. | the live example site | detail |
| 10-opens-nsi-recap-flashcards | The flashcards' live site. | the live example site | detail |
| 11-opens-gi-i-handouts | Home's "See an example" on Handout ProMax: the GI I handouts site. | the live example site | slide |
| 12-opens-cvs-i-peer-tutoring-deck | Home's "See an example" on Peer Tutoring Studio: the CVS I deck. | the live example site | slide |
| 13-made-with-this-handout | "Made with this" on the Handout ProMax start screen: GI I and NS I handouts. | data/gallery.json | detail |
| 14-made-with-this-peer-tutoring | "Made with this" on the Deck builder: the five peer-tutoring decks. | data/gallery.json | detail |
| 15-made-with-this-case | "Made with this" on Case presentation. | data/gallery.json | detail |
| 16-made-with-this-playground | "Made with this" on Playground: the game and the flashcards. | data/gallery.json | detail |

### guide/ (10)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-top | The Guide, reached from Home's "New here? See how Knowsis works". | Studio (apps/web/src/how.ts) | slide |
| 02-whole-page | The whole Guide. | Studio | detail |
| 03-start-here | "Start here": the five steps from nothing to a finished handout, each with a link. | apps/web/src/how.ts | slide |
| 04-how-each-pillar-works | "How each pillar works": the three pillars, four steps each. | apps/web/src/how.ts | detail |
| 05-pillar-lecture-digested | Lecture Digested: You give, Knowsis does, You check, You get. | apps/web/src/how.ts | detail |
| 06-pillar-peer-tutoring-studio | Peer Tutoring Studio, four steps. | apps/web/src/how.ts | detail |
| 07-pillar-handout-promax | Handout ProMax, four steps. | apps/web/src/how.ts | detail |
| 08-how-this-works-lecture | The open "How this works" block on the Lecture screen with no Job. | apps/web/src/how.ts | detail |
| 09-how-this-works-peer-tutoring | The same block on the Deck builder. | apps/web/src/how.ts | detail |
| 10-how-this-works-handout | The same block on Handout ProMax. | apps/web/src/how.ts | detail |

### misc/ (11)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| 01-sidebar-miscellaneous-open | Home with Miscellaneous expanded in the sidebar: Case presentation, Spot test, Playground (each Preview) and Examples. | Studio | slide |
| 02-sidebar-menu-closeup | The sidebar's main menu with Miscellaneous open. | Studio | detail |
| 03-new-material-opens-handout-promax | "New material" is one button and it opens Handout ProMax; it offers no choices. | Studio | detail |
| 04-case-presentation | Case presentation, the first item under Miscellaneous (no AI connected: its Build button is off). | Studio | detail |
| 05-spot-test | Spot test. | Studio | detail |
| 06-playground | Playground, with "The coder needs a model" because no AI is connected. | Studio | detail |
| 07-lecture-kit-readme | The Lecture Kit's README, a page of the Studio (`/lecture-kit.html`). | Studio | detail |
| 08-lecture-kit-readme-whole-page | The whole README. | Studio | detail |
| 09-skill-pack-opens-its-repository | "Get the Skill Pack" opens github.com/KAOPUNnawit/knowsis-skills in a second tab (public, as a signed-out visitor sees it). | the real repository | detail |
| 10-no-screen-at-this-address | An address with no screen: "No screen at this address", the address as typed, Go to Home. | Studio | detail |
| 11-no-screen-long-address | A 300-character address wraps with no sideways scrolling. | Studio | detail |

### phone/ (22; Pixel 7, no AI unless stated)

| File | What it shows | Comes from | Use |
| --- | --- | --- | --- |
| phone/home/01-first-visit | Home on a phone with no AI: slim bar with Menu, "First step". | Studio | slide |
| phone/home/02-first-visit-whole-page | The whole of Home on a phone. | Studio | detail |
| phone/home/03-menu-open | The menu open: New material, the five screens, Miscellaneous, All Jobs, Guide, the AI card. | Studio | slide |
| phone/home/04-menu-miscellaneous-open | The menu with Miscellaneous expanded. | Studio | detail |
| phone/home/05-ready | Home "Ready" with the three samples on a phone (fake Anthropic and Google keys). | Studio | slide |
| phone/connections/01-ai-connections-top | AI connections on a phone, nothing connected. | Studio | slide |
| phone/connections/02-ai-connections-whole-page | The whole screen on a phone. | Studio | detail |
| phone/connections/03-roles | The Roles table on a phone (the "What it does" column folds away). | Studio | detail |
| phone/connections/04-providers | The Providers list on a phone. | Studio | detail |
| phone/connections/05-chatgpt-row-no-app | The ChatGPT row on a phone: no download for this computer, "Run the Companion from source". | Studio | detail |
| phone/connections/06-local-models-row | The models-on-your-computer row. | Studio | detail |
| phone/connections/07-preset-and-roles | Best quality and its Roles on a phone. | Studio, fake keys | detail |
| phone/connections/08-roles-other-family | The Verifier row with "Other family" on a phone. | Studio | detail |
| phone/connections/09-question | The connect question on a phone. | Studio | slide |
| phone/connections/10-question-not-now-warning | The warning after Not now. | Studio | detail |
| phone/connections/11-question-key-testing | The key way testing. | `CLAUDE_OK`, held | detail |
| phone/connections/12-question-key-connected | "Connected. Knowsis can make a handout now." | `CLAUDE_OK` | detail |
| phone/connections/13-question-local-not-running | The local way with no server running; the dialog scrolls on a phone, so the lower steps are below the edge. | connection refused, answered by the capture | detail |
| phone/for-mdcu/01-top | For MDCU on a phone: the two doors one under the other. | data/gallery.json | slide |
| phone/for-mdcu/02-whole-page | The whole screen. | data/gallery.json | detail |
| phone/examples/01-top | Examples on a phone, reached from the menu. | data/gallery.json | slide |
| phone/examples/02-whole-page | The whole Examples screen on a phone. | data/gallery.json | detail |

### What I could not photograph, and what differs from the request

- A real model's answer, a real download size, and a real ChatGPT sign-in page: none is shown (the brief forbids a real call). The download's 8.0 GB is the placeholder total of `connections.spec.ts`; say so if a slide quotes it.
- "The New material button's choices": on the live site it is a single link to Handout ProMax with no menu, so misc/03 shows what it does.
- "Examples (`/gallery`)": the old `/gallery` address opens For MDCU (asserted in `tour.capture.ts`); Examples is `#/misc`.
- "Mac sees": the Playwright desktop device reports a Windows user agent, so the connections capture sets a Mac user agent for the whole file and the Windows and Linux pictures set theirs. Everything else in the Studio was identical.

## Handout ProMax, Review and the Library

Pictures taken from the live Studio at https://knowsis.vercel.app with every model call answered by the capture. The lecture is the e2e fixture deck, the plan is HEME_PLAN. Captures: `apps/web/pitch/handout.capture.ts` (8 tests), `apps/web/pitch/library.capture.ts` (4), `apps/web/pitch/handout.phone.capture.ts` (2, `--project phone`).

### Content notes (read before building slides)

- **Lecture and plan**: `DECK` (the 8-slide "Heme metabolism" deck, slide 5 hidden), `deckPdf`, `HEME_PLAN`, from `apps/web/e2e/fixtures.ts`. Past papers: `paperPdf` with the AIP item of `handout-papers.spec.ts`.
- **Writer replies are not all recorded replies.** The specs' own bullets are placeholders ("Point 1 with [[term 1]]"), which would read as unfinished on a slide. The capture writes bullets, Check items and the Summary line that restate each slide's own words from `DECK` (for example slide 6: "ALA dehydratase, Inhibited by lead"). No fact beyond the slide is added. The replies sit in one object (`PAGES`) in `handout.capture.ts` if you prefer the placeholders.
- **Taken as recorded**: the two wrong claims "Lead inhibits ⟨ALA synthase⟩" and "Barbiturates induce ALAS2 in the liver" (`review.spec.ts`, without its "(contradict)" / "(unsupported-claim)" test markers); the verifier's rationales "The cited page says the opposite." and "The cited page does not say this."; the mnemonic, look-alike, [USMLE] line, diagram, Quiz and Think prompts and the hook of the recorded Job in `packages/pipelines/src/handout/mdcu-snapshot.test.ts`; the hook's episode is a real row of `data/dramas/episodes.tsv`.
- **One deviation**: the contradicted claim's suggested wording is "Lead inhibits [[⟨ALA dehydratase⟩]]." (the slide's own words) in place of the spec's stand-in "The corrected wording from the page."
- **Numbers**: "Made in under a minute · 18 claims checked · 2 Flags · about $0.07 at list prices" come from the mock replies' token counts at catalog prices; a real run would show minutes and a larger cost.
- **Stubs**: AnkiConnect and GitHub are answered by the capture (as `exports.spec.ts` and `publish.spec.ts` do). The token is a fake `github_pat_e2e_…`, the account "Tutor-Ploy" and the reviewer "Tutor Ploy" are the specs' own names. Nothing was published and no key was used.
- **Library rows** of other kinds are written straight into the Studio's IndexedDB stores in the shapes of `runs.spec.ts`, `all-jobs.spec.ts` and `handout-numbers.spec.ts` (titles "Heme metabolism", "CVS I", "Excitability", "Mock spot"). The batch, the running handout, the exported ZIP and the delete/undo/import are real runs of the Studio.
- **Held replies**: "Pausing…" and "Stopping…" are shown by holding the browser's files store (as `pause-stop.spec.ts` does); the reading and rendering states by holding the app's file read and its page images; the Build and check Stage by holding the template's diagram script request.

### Not photographed

- A dose Flag (code check). The only dose text in the repo is a unit-test string, and the spec's seeded "Topic 1: gives a drug dose." would sit on an unrelated claim.
- A real Print dialog, the downloaded Job file, report, Anki file, question-bank sheet and ZIP contents (downloads, not screens). The print layout (review/15, 16) is the same document in print media.
- A diagram from a model that rendered it live: the diagram shown is the recorded Mermaid `ALA --> PBG` of the snapshot fixture.
- The Biology and Physics samples running (only Home's buttons and the Medicine sample run; no recorded plan exists for the sample decks).
- A real iPad or iPhone.

### Pictures

#### docs/pitch/screens/handout/

| file | what it shows | content from |
| --- | --- | --- |
| 01-empty-screen.png | The Handout ProMax screen on arrival: its title, the one-line promise and the open "How this works" steps. | Studio text only |
| 02-empty-screen-whole-page.png | The whole empty screen: how it works, the lecture form with its samples, and the two published handout sets under "Made with this". | Studio text; the two set cards are the Studio's own examples |
| 03-lecture-chosen.png | The form with the lecture PDF chosen and "Start the handout" enabled. | fixture deck (deckPdf), named heme_metabolism_2026.pdf as in handout-plan.spec.ts |
| 04-form-filled-subject-and-past-papers.png | The form with the lecture, two past papers ("2 files chosen") and the subject block "Cardiovascular, hematology". | fixture deck; two paperPdf files named as in handout-papers.spec.ts |
| 05-form-close-up.png | Close-up of the filled form, with its samples, past-paper buttons and the Start button. | as 04 |
| 06-home-sample-handouts.png | Home with its "Try a sample handout" row (Biology, Medicine, Physics) above the three material cards. | Studio text; samples row as in home-sample.spec.ts |
| 07-home-sample-handouts-close-up.png | Close-up of Home's hero: the Ready line and the three sample buttons. | as 06 |
| 08-reading-the-pdf.png | A run just started: "Reading heme_metabolism_2026.pdf" at the top of the screen, the form below disabled. | file read held (File.arrayBuffer), as handout-run.spec.ts holdRead |
| 09-reading-the-pdf-stop.png | Close-up of the form while the PDF is read: Start is greyed and the Stop button is beside it. | as 08 |
| 10-rendering-page-2-of-8.png | "Rendering page 2 of 8": the lecture is drawn page by page in the browser. | page render held at the 6th image encoded (capture's canvas hold) |
| 11-reading-past-paper-1-of-2.png | "Reading past paper 1 of 2" with the paper's file name, after the lecture's pages are drawn. | as 10, held at the 17th image; the two paperPdf files |
| 12-stage-1-inventory-running.png | Stage 1, Inventory and numbering, running: the Stages list, the step line, Pause and Stop in the header. | numbering call held; reply is geminiRouter's printed numbers for DECK (hidden slide 5) |
| 13-stage-2-topic-plan-running.png | Stage 2, Topic plan, running; Stage 1 done and its "Slide numbers: Pass" check shown. | plan call held; reply is HEME_PLAN (fixtures.ts) |
| 14-stage-3-past-papers-running.png | Stage 3, Past-paper pool, running, with the topic plan table already filled and every page "Waiting". | AC-read call held; reply is the AIP item of handout-papers.spec.ts |
| 15-stage-4-pages-writing-topic-2.png | Stage 4, Pages: "Writing topic 2 of 3: Synthesis and its rate-limiting step"; topic 1 is "Written", the others wait. | page-2 call held; replies are the writer replies described under Content |
| 16-stage-4-pages-summary-and-hooks.png | Stage 4 still running: "Writing the summary pages and hooks…", all three topic pages Written. | summary call held; reply is the Summary reply described under Content |
| 17-stage-5-build-and-check-running.png | Stage 5, Build and check, running: the pages are laid out and measured against A4 (the diagram script held). | handout template's mermaid request held at the CDN |
| 18-stage-6-fact-check-running.png | Stage 6, Fact-check, running with its bar near the end; Preview pages is already offered. | verify call held; reply is the verifier Verdicts described under Content |
| 19-run-finished-review-waiting.png | The run done: the numbers line, "Review 2 flags", Preview pages, and every Stage ticked up to Fact-check. | as the run |
| 20-pausing.png | The header says "Pausing…" while the Stage is still reading page images from a held browser store. | files store held (holdStore as in pause-stop.spec.ts startHeld) |
| 21-paused-continue.png | Paused: "Continue: Topic plan" and "Paused. Continue takes it up at the Stage it was in." | as 20 |
| 22-continued-running-again.png | Continue pressed: the Job is back in Topic plan with Pause and Stop. | as 20 |
| 23-stopping.png | The header says "Stopping…" while the held read ends. | as 20 |
| 24-stopped-start-again.png | Stopped: the "Stopped by you" tag, "Start again: Topic plan" and "Stopped. Nothing continues it until you start it again."; the sidebar row says Stopped. | as 20 |
| 25-stopping-the-read.png | Stop pressed while the lecture is still being drawn: "Stopping…" beside the form's Start button. | page render held at the 4th image |
| 26-read-stopped-no-job-made.png | The read stopped: "Stopped. No Job was made from the file being read, and nothing of it was kept." | as 25 |
| 27-result-top.png | The finished handout screen: the numbers line, the actions, the Stages and the topic plan. | fixture deck, HEME_PLAN, the writer and verifier replies |
| 28-result-whole-page.png | The whole finished screen: Stages, Source, Topic plan, Past papers and the Checks panel with the fact-check counts. | as 27 |
| 29-numbers-and-actions-close-up.png | Close-up of the header: "Made in under a minute · 18 claims checked · 2 Flags · about $0.07 at list prices" and its buttons. | numbers from the mock replies' token counts (claudeJson usage) at catalog prices |
| 30-stages-all-done-close-up.png | The Stages panel with Stages 1 to 6 done and Review and Export still to come. | as 27 |
| 31-topic-plan-close-up.png | The topic plan: three topics in the lecturer's order with printed slide ranges (s4–6 keeps the hidden slide), AC items, a Mermaid diagram on topic 3 and "Written" pages. | HEME_PLAN, DECK numbering, AIP pool item, diagram from the mdcu-snapshot fixture |
| 32-past-papers-read-close-up.png | The Past papers report: both papers read, AC72 and AC70, one item each on this lecture. | paperPdf files of handout-papers.spec.ts |
| 33-checks-and-fact-check-counts-close-up.png | The Checks panel: five Pass rows and the Fact-check row "18 claims checked blind by google:gemini-4-carbon: 16 supported, 1 contradicted, 1 unsupported or uncertain. 2 Flags, 2 still to review (1 high)." | verifier Verdicts under Content |
| 34-preview-pages-print-locked.png | Preview pages opened: the A4 cover in the preview frame; Print to PDF is disabled until the high Flag is decided. | handoutHtml of the Job |
| 35-handout-cover.png | The handout cover: title, source, topic table with slide ranges and page numbers, the how-to-read legend. | the Studio's handout template; DECK, HEME_PLAN |
| 36-handout-page-topic-1.png | Topic 1 page: the two cited slides as thumbnails (s2, s3), cited bullets with taped terms underlined, an AC-based Check with its answer folded at the foot. | DECK slides; writer reply for topic 1 |
| 37-handout-page-topic-2-wrong-claim.png | Topic 2 page, with the wrong claim "Lead inhibits ⟨ALA synthase⟩" printed as the writer wrote it, beside the slide it cites (s4). | DECK; the wrong claim is review.spec.ts's, without its test marker |
| 38-handout-page-topic-3-past-paper-diagram-hook.png | Topic 3 page: diagram, bullets, mnemonic, look-alike and [USMLE] lines, the past-paper item with AC70 · AC72 and the Netflix-based learning hook. | mdcu-snapshot.test.ts recorded Job (diagram, lines, hook); AIP item of handout-papers.spec.ts; drama row House M.D. S1E22 from data/dramas |
| 39-handout-summary-page.png | The Summary page: a cited bullet, and the Quiz and Think prompts with their answers folded at the foot. | Summary reply from the mdcu-snapshot fixture |
| 40-exports-dialog-anki-and-question-bank.png | The Exports dialog on the Review screen: the Anki deck name, Send to Anki, Download for import, and the question bank. | Job of this run; stand-in AnkiConnect as in exports.spec.ts |
| 41-question-bank-downloaded.png | The question bank saved: "1 question saved." with the items left out and why (no options, five options and the game shows four). | as 40 |
| 42-anki-closed-how-to-connect.png | Send to Anki with Anki closed: the message saying how to get AnkiConnect. | stand-in AnkiConnect refusing the connection |
| 43-anki-notes-added.png | Send to Anki with Anki open: "Added 4 notes to “Heme metabolism”." | stand-in AnkiConnect answering every action |
| 44-publish-dialog-no-token-zip.png | Publish with no GitHub token: the note to add one in AI connections and the Download ZIP button. | as review.spec.ts |
| 45-publish-dialog-needs-permission.png | Publish dialog with a GitHub token: repository cvs-handouts, a Drive folder, the permission box unticked and Publish disabled. | stand-in GitHub as in publish.spec.ts; fake token, persona Tutor-Ploy |
| 46-publish-dialog-ready.png | The same dialog with the permission ticked and Publish to GitHub Pages enabled. | as 45 |
| 47-publish-refused-by-github.png | The first publish refused: "This token may not do that." with what the token needs. | as 45 (the stand-in refuses the first create) |
| 48-published-address-shown.png | After the second try the dialog closes and the Review screen shows "Published at https://tutor-ploy.github.io/…" (nothing was published for real). | as 45 |
| 49-cover-with-qr-codes.png | The handout cover now carries two QR codes, the interactive page and the Drive folder. | as 45 |
| 50-sample-loading.png | Home's Medicine sample tapped: "Loading the Medicine sample…". | the Studio's own samples/cardiac-cycle.pdf, request held then let through |
| 51-sample-reading.png | "Reading cardiac-cycle.pdf" for the sample. | as 50 |
| 52-sample-rendering-page-2-of-10.png | "Rendering page 2 of 10" of the sample. | as 50 |
| 53-sample-inventory-running.png | The sample Job on its own screen (cardiac-cycle) in Stage 1, Inventory and numbering. | numbering reply by page, as home-sample.spec.ts |
| 54-sample-topic-plan-running.png | The sample in Stage 2, Topic plan, with its slide-numbers check passed; the plan is never answered. | as 53 |

#### docs/pitch/screens/review/

| file | what it shows | content from |
| --- | --- | --- |
| 01-review-publishing-locked.png | Review: "2 flags, 2 still to review", Publishing stays locked until the high-severity flag is decided; Publish and Print to PDF are disabled. | Job of the run |
| 02-review-whole-page.png | The whole Review screen: flag list, the selected Flag's Claim, cited slide, verifier, decision, and the re-rendered handout page. | as 01 |
| 03-flag-list-close-up.png | The Flags list: the high Contradicted Flag and the medium Unsupported Flag with the page each cites, and the reviewer-name box. | verifier Verdicts under Content |
| 04-claim-close-up.png | The Claim card: Topic 2, "Lead", HIGH, Contradicted, "Lead inhibits ⟨ALA synthase⟩.", Page 3 cites s4. | wrong claim of review.spec.ts, marker removed |
| 05-cited-slide-and-verifier-close-up.png | The cited slide (s4, ALA synthase, Rate-limiting step; needs vitamin B6) beside "Verifier · Gemini 4 Carbon: The cited page says the opposite." and the blind-check note. | DECK slide 4; Verdict reply of review.spec.ts / geminiRouter |
| 06-verifier-close-up.png | Close-up of the verifier panel: which model checked it, its rationale, and that it saw only the claim and the pages it cites. | as 05 |
| 07-flag-card-contradicted.png | The whole Flag card in one picture: Claim, Citation, Verdict, verifier model, suggested fix and Approve fix / Edit / Reject flag. | as 05; the suggested wording is the slide's own (see Content) |
| 08-flag-card-unsupported.png | The second Flag card: "Barbiturates induce ALAS2 in the liver.", Unsupported, cited slide s7, "The cited page does not say this.", no fix, Approve as is / Edit / Reject. | wrong claim of review.spec.ts, marker removed |
| 09-editing-the-wording.png | Edit pressed: the box opens on the suggested wording "Lead inhibits [[⟨ALA dehydratase⟩]]." with Save edit and Cancel. | as 07 |
| 10-high-flag-edited-gate-open.png | After the edit: the high Flag says Edited, the header says every high-severity flag has a decision, Print to PDF and Publish are on. | as 07 |
| 11-signed-off-top.png | Sign-off done: Edited and Rejected Flags, "2 flags, 0 still to review", Publish enabled. | as 07 |
| 12-flag-list-after-sign-off-close-up.png | The Flags list after the edit and the rejection, with the reviewer's name. | reviewer name "Tutor Ploy" as in review.spec.ts |
| 13-signed-off-whole-page.png | The whole Review screen after sign-off. | as 11 |
| 14-page-after-the-edit.png | The topic 2 page re-rendered with the edited wording "Lead inhibits ⟨ALA dehydratase⟩." | as 07 |
| 15-print-layout-a4-pages.png | The handout in print layout: five A4 pages (cover, three topics, Summary), as Print to PDF would print them (print media emulated in a page of the same document). | the Job; same document handout-print.spec.ts prints |
| 16-print-layout-topic-2-page.png | The topic 2 page in print layout. | as 15 |
| 17-both-flags-approved-signed-off.png | The other sign-off: both Flags Approved, Print to PDF and Publish on. | as 07 |
| 18-flag-list-both-approved-close-up.png | The Flags list with both Flags Approved. | as 17 |

#### docs/pitch/screens/library/

| file | what it shows | content from |
| --- | --- | --- |
| 01-empty-library.png | The Library with no Jobs: "No Jobs in this browser yet…" and Import ZIP. | Studio text |
| 02-empty-sidebar-all-jobs-link.png | The sidebar's foot with no Jobs: only All Jobs and Guide. | Studio text |
| 03-jobs-of-every-kind.png | The Library with a handout, a deck, a lecture, a case and a spot test, each with Open, Export ZIP and Delete. | Jobs written to IndexedDB in the shapes of runs.spec.ts, all-jobs.spec.ts and handout-numbers.spec.ts |
| 04-jobs-of-every-kind-whole-page.png | The whole Library page with the five Jobs. | as 03 |
| 05-job-rows-close-up.png | Close-up of the five rows: kind and "n of m Stages done". | as 03 |
| 06-handout-row-with-flag-close-up.png | The handout row: "Handout · 6 of 8 Stages done · 0 of 1 flags reviewed". | handout-numbers.spec.ts Job (one verifier Flag) |
| 07-home-with-recent-jobs.png | Home with the sidebar's Recent list of the five Jobs and what each needs (Review 1, n of m). | as 03 |
| 08-sidebar-recent-close-up.png | Close-up of Recent: Review 1 on the handout, Stage counts on the others, All Jobs, Guide. | as 03 |
| 09-library-before-the-run-continue-offered.png | The Library rows of a handout and a deck before any run. | pause-stop.spec.ts shapes; titles "Heme metabolism", "CVS I" |
| 10-running-job-row-with-pause-and-stop.png | The Library with the handout running: its row has Pause and Stop, and the sidebar shows its live dot. | model request held (pause-stop.spec.ts holdModels) |
| 11-running-job-row-close-up.png | Close-up of the running row: Pause, Stop, Open, Export ZIP, Delete. | as 10 |
| 12-home-continue-rows-with-a-running-job.png | Home while the handout runs: it is listed under the Continue rows. | as 10 |
| 13-sidebar-recent-with-a-running-job.png | Recent with a running Job: the live dot, the deck's "0 of 6" and "Tell me when it finishes". | as 10 |
| 14-row-paused-after-pause.png | The Library after Pause pressed on the row: "Paused. Continue on its screen takes it up at the Stage it was in." | as 10 |
| 15-paused-row-close-up.png | Close-up of the paused row (its Delete button wraps to a second line). | as 10 |
| 16-batch-form-three-lectures-queue-button.png | The Handout form with three PDFs chosen: the button reads "Queue 3 handouts". | fixture deck three times as lecture-01..03.pdf, as batch.spec.ts |
| 17-batch-queued-first-job-running.png | The Library after queueing: "Batch of 3 handouts" Running with Pause and Stop; lecture-01 "Running: Inventory and numbering", the others Queued. | fixtures.ts geminiRouter / anthropicRouter, calls held |
| 18-batch-and-job-rows-close-up.png | Close-up of the batch row and the three Job rows. | as 17 |
| 19-batch-first-job-planning.png | lecture-01 "Running: Topic plan" inside the batch. | as 17 |
| 20-batch-three-plans-waiting-for-approval.png | All three Jobs "Waiting for you to approve the topic plan" with Approve plan buttons; "0 still to run here, 3 waiting for you". | as 17 |
| 21-plan-waiting-approve-button-close-up.png | Close-up of one row: "Waiting for you to approve the topic plan" and Approve plan. | as 17 |
| 22-plan-approved-job-writing-pages.png | The first plan approved: lecture-01 "Running: Pages" with its own Pause and Stop. | as 17 |
| 23-batch-paused-resume-offered.png | The batch paused: "Paused. Resume the batch takes it up where it was." and Resume the batch. | as 17 |
| 24-batch-paused-row-close-up.png | Close-up of the paused batch row. | as 17 |
| 25-batch-resumed-first-job-waiting-for-review.png | After Resume the batch: lecture-01 "Waiting for you to review 1 flag"; the others still wait for approval; the sidebar says Review 1. | as 17; the one Flag is batch.spec.ts's "(contradict)" claim |
| 26-batch-resumed-rows-close-up.png | Close-up of the rows after the resume. | as 25 |
| 27-delete-dialog-asks.png | Delete pressed on a handout: "Delete this handout?" over the dim Library. | a real handout made by the capture, with the other kinds stored beside it |
| 28-delete-dialog-close-up.png | The delete dialog alone: what is removed, Cancel and Delete. | as 27 |
| 29-deleted-with-undo-toast.png | The row is gone and a line says "Deleted the handout “heme metabolism 2026”." with Undo. | as 27 |
| 30-undo-put-it-back.png | Undo pressed: the row is back and the line says "Put back the handout …". | as 27 |
| 31-job-file-imported.png | The ZIP made by Export ZIP imported after a second delete: "Imported the handout …" and the five rows again. | ZIP downloaded from the Export ZIP button of this run |
| 32-import-notice-and-rows-close-up.png | Close-up of Your Jobs with the import notice and Import ZIP. | as 31 |

#### docs/pitch/screens/phone/handout/

| file | what it shows | content from |
| --- | --- | --- |
| 01-phone-empty-screen.png | Handout ProMax on a phone (Pixel 7): header with Menu, title, How this works. | Studio text |
| 02-phone-form-filled.png | The form on a phone with the lecture, two papers and the subject chosen. | as handout 04 |
| 03-phone-stage-running.png | A run in Topic plan on a phone: Pause, Stop and the Stages list in one column. | as handout 13 |
| 04-phone-stage-running-whole-page.png | The whole screen of that run on a phone. | as 03 |
| 05-phone-finished-numbers-and-actions.png | The finished handout on a phone: numbers line, Review 2 flags, Preview pages, Stages. | as handout 27 |
| 06-phone-checks-and-fact-check-counts.png | The Checks panel on a phone with the fact-check counts. | as handout 33 |
| 07-phone-handout-page-topic-2.png | The topic 2 page in the preview on a phone, scaled to the narrow frame. | as handout 37 |

#### docs/pitch/screens/phone/review/

| file | what it shows | content from |
| --- | --- | --- |
| 01-phone-review-publishing-locked.png | Review on a phone: the lock line and the Flags. | as review 01 |
| 02-phone-flag-card-contradicted.png | The Flag card on a phone: Claim, cited slide, verifier, suggested fix and decision buttons. | as review 07 |
| 03-phone-flag-list.png | The Flags list on a phone. | as review 03 |

#### docs/pitch/screens/phone/library/

| file | what it shows | content from |
| --- | --- | --- |
| 01-phone-library-with-a-handout.png | The Library on a phone with one finished handout. | as handout 27 |
| 02-phone-menu-with-recent-job.png | The open phone menu with the Recent row "heme metabolism 2026 · Review 2". | as handout 27 |

## Lecture Digested

Taken from https://knowsis.vercel.app (the live Studio) on 12 Dec 2026 with this Mac's Chrome 159, 1280x720 of page at twice the density (2560x1440), unless a row says otherwise. No model was called: every reply was answered by the capture (`apps/web/pitch/lecture.capture.ts`, `lecture-app.capture.ts`, `lecture.phone.capture.ts`).

### Read this before building slides

- **The player is the real YouTube player, and its picture is the real thumbnail** of the owner's own public lecture, "[CVS I EP.1] Physiology of CVS by Kaopun" (Academic MDCU82, video QYNaUkXtS-E, 1:38:11 as the player reports it). The thumbnail is a Zoom screen with the presenter's name on it. YouTube does not stream to this automated Chrome (the player stays black while it buffers), so **no picture shows the real video playing or seeking**. A click on a chapter, line or quiz time does call the player's `seekTo` (the spec checks that); it cannot be photographed here. The file player of the Knowsis App flow and the Lecture Kit starters do play, beside a made-up dark video, and show a seek.
- **The words on the transcript, chapters, summary, quiz, glossary, Flags and notes are the repo's recorded replies, not what the lecturer says.** They come from `apps/web/e2e/lecture.spec.ts` (YouTube lecture, "CVS EP.1 สรีรวิทยา") and `apps/web/e2e/companion.spec.ts` (Knowsis App lectures, "NS I tutoring"), copied as they are. The recorded transcript has four lines in the first 25 minutes; the video is 1:38 long, so windows 3 to 7 came back with no speech. A slide should say "sample" for these.
- **The numbers line ("Made in under a minute · 1 Flag · about $0.01 at list prices") comes from the recorded replies' token counts and the mock's own timing.** It is not a measured cost of a real run. I took no picture of lecture-numbers.spec.ts's seeded "4 min · about $3.00" line: its token counts are invented for the test.
- The browser reports itself as the harness's Windows Chrome (so the offer says "Download it for Windows and open it"), except the pictures named `-mac`, which send a Mac Chrome user agent.
- Every picture with the player is taken in a window really at twice the density (`--force-device-scale-factor=2`), because an emulated density draws the YouTube frame at half size in the corner. Phone pictures are 500 CSS pixels wide (Chrome will not make a window narrower), at 2.625 times the density.

Content sources used below:
- **live YT**: the real YouTube oEmbed answer and player (title, channel, thumbnail, length).
- **G**: recorded Gemini transcript windows, `lecture.spec.ts` first test (window 1 at 0:00 and 10:00, window 2 at 15:05 and 20:00).
- **A**: recorded writer reply `ANALYSIS` in `lecture.spec.ts` (title, chapters, summary, quiz, one Flag at 15:05).
- **GL**: recorded `GLOSSARY` in `lecture.spec.ts` (two entries are kept, two dropped as the app does).
- **CK**: recorded check replies in `lecture.spec.ts` "checks a session against a handout" (listing of two statements, two verdicts).
- **H**: the handout the spec "spells the transcript from a linked handout" makes: `deckPdf` (8-page heme deck) through `anthropicRouter` and `geminiRouter` in `e2e/fixtures.ts`.
- **CVSH**: the two-page "CVS handout" `seedHandoutCheck` in `lecture.spec.ts` seeds, written to the app's IndexedDB stores.
- **CP**: the Knowsis App as `companion.spec.ts` fakes it (`/health`, `/capabilities`, `/transcribe`, progress, `/stop`); **NS**: that spec's `ANALYSIS` ("NS I tutoring") and its three transcript lines.
- **KIT**: `packages/lecture-kit` built with vite as `lecture-kit.spec.ts` builds it, with the starter's own `lecture.json` ("How this page works").
- **Studio**: text of the Studio itself, no recorded reply.

### docs/pitch/screens/lecture/ (43)

| File | What it shows | Source |
| --- | --- | --- |
| 01-empty-screen.png | The Lecture Digested screen before anything is typed: the "How this works" steps and the empty YouTube link field. | Studio |
| 02-empty-screen-whole-page.png | The same screen, top to bottom, with the Knowsis App offer under the form. | Studio |
| 03-link-typed.png | The link typed into the field, before Check link. | Studio |
| 04-link-checked-video-shown.png | The link checked: the video's title and channel, the Start button, and the video's own thumbnail in the player. | live YT |
| 05-video-closeup.png | Close-up of the player with the real thumbnail. | live YT |
| 06-transcribing-first-window.png | Mock processing, first step: "Transcribing 0:00–15:00 of 1:38:11", the bar still empty, Pause and Stop. | live YT, G held |
| 07-transcribing-progress-bar.png | Close-up of the step's name and its bar. | live YT |
| 08-paused-with-continue.png | After Pause: Continue and "Paused. Continue takes it up at the Stage it was in." | Studio |
| 09-transcribing-second-window.png | After Continue and the first window's reply: "Transcribing 15:00–30:00 of 1:38:11", the bar a little way on. | G |
| 10-stopped-with-start-again.png | After Stop: the "Stopped by you" tag, Start again, and "Stopped. Nothing continues it until you start it again." | Studio |
| 11-transcribing-last-window.png | After Start again: "Transcribing 1:30:00–1:38:11 of 1:38:11", the bar at 43%. | G (windows 3 to 6 answered with no speech) |
| 12-analysing.png | The second Stage: "Writing chapters, summary, quiz and flags…", the bar at 50%, Pause and Stop. | A held |
| 13-finished.png | The finished lecture: the title, the numbers line, the export buttons, the player beside the transcript, the amber mark on the timeline. | A, G, live YT |
| 14-finished-whole-page.png | The finished lecture top to bottom: player, chapters, quiz, and the transcript panel. | A, G, live YT |
| 15-numbers-for-the-run.png | The header's numbers line: "Made in under a minute · 1 Flag · about $0.01 at list prices". | recorded token counts (see above) |
| 16-chapters.png | The chapters card: 0:00 Intro, 10:00 Electrolytes, 20:00 ECG. | A |
| 17-transcript-tab.png | The Transcript tab, four lines, the 15:05 line marked with its Factual error Flag and a suggested fix. | G, A |
| 18-summary-tab.png | The Summary tab: the overview and one point with its time. | A |
| 19-quiz-tab.png | The Quiz tab: the question, its answer and the moment it was taught. | A |
| 20-flags-tab.png | The Flags tab: one Flag at 15:05 with its message and fix. | A |
| 21-quiz-question.png | The quiz card before an answer: four options and "Taught at 15:05". | A |
| 22-quiz-wrong-answer.png | A wrong option picked: it turns red and the right one green. | A |
| 23-quiz-right-answer.png | The right option picked: green, with the explanation and the time it was taught. | A |
| 24-flag-on-the-timeline.png | The finished screen with "Amber marks: 1 flagged moment, 1 still to decide." under the timeline. | A |
| 25-flagged-line-close-up.png | The 15:05 transcript line with its Flag, the fix, Approve and pin and Dismiss. | G, A |
| 26-flag-pinned.png | The same line after Approve and pin: "Pinned to the description". | A |
| 27-youtube-description.png | The YouTube description box with the pinned correction block, chapters and hashtags. | A |
| 28-handout-chosen-for-spelling-hints.png | The start form with the link typed and "Heme metabolism · 6 key terms" chosen as the handout for spelling hints. | H |
| 29-finished-with-the-handouts-terms.png | The header of the finished lecture saying "6 key terms from “Heme metabolism” as spelling hints", the numbers line and the export buttons. | H, A |
| 30-glossary-tab.png | The Glossary tab: electrolyte 10:00 and hypercalcemia 15:05 with their definitions. | GL |
| 31-notes-markdown-file.png | The downloaded notes file opened as text: chapters, summary, glossary and quiz, each with a timestamp link to the video. The Studio does not show this file; the capture reads the real download and draws it as text. | A, GL |
| 32-notes-print-view.png | The notes as the Print notes to PDF button prepares them (the print document, drawn with the print stylesheet), every line stamped [mm:ss]. | A, GL |
| 33-flags-tab-handout-to-check-against.png | The Flags tab with "Check what is said against a handout", the handout "CVS handout" chosen, and Check against this handout. | CVSH |
| 34-handout-chooser-close-up.png | Close-up of the handout chooser, the button and its explanation. | CVSH |
| 35-check-listing-the-statements.png | The check running, first step: "Listing what the tutor states…", Pause and Stop. | CK held |
| 36-check-first-statement-read.png | The check running, second step: "Checking the tutor's statements: part 1 of 2", the bar half full. | CK held |
| 37-check-finished.png | The check done: "Checked 2 of the 2 statements the handout covers." and the Flags (3 now). | CK |
| 38-flags-with-handout-pages.png | The Flags tab after the check: the lecture's Flag, "Not what the handout says · handout page 2" with its fix, "The handout does not settle it · handout page 1". | CK, A |
| 39-flag-handout-page-and-fix.png | Close-up of the handout Flag: its handout page and "Fix: Ca²⁺ raises the threshold potential." | CK |
| 40-flag-the-handout-does-not-settle.png | Close-up of the Flag that has no fix, so it cannot be pinned. | CK |
| 41-transcript-line-with-two-flags.png | The 15:05 transcript line with two Flags, the lecture's and the handout's, each with its own Approve and pin and Dismiss. | CK, A |
| 42-flags-decided.png | The same panel after one Flag is pinned and the other dismissed. | CK, A |
| 43-description-with-the-pinned-correction.png | The YouTube description with the handout's fix pinned in the corrections block above the chapters. | CK, A |

### docs/pitch/screens/lecture-kit/ (14)

| File | What it shows | Source |
| --- | --- | --- |
| 01-build-into-your-player-tab.png | The "Build this into your player" tab of the finished lecture: what the Lecture Kit is, the three steps and Download lecture.json. | A, live YT |
| 02-panel-steps.png | Close-up of that panel. | Studio |
| 03-panel-plain-html-starter-code.png | The same panel scrolled to the plain HTML starter's code. | Studio |
| 04-lecture-format-file.png | The Lecture Format file this lecture downloads, opened as text (version, source, segments, chapters, and on). The Studio does not show it; the capture reads the download. | A, G |
| 05-readme.png | The Lecture Kit's README as the Studio serves it at /lecture-kit.html: the four components and how to use them. | Studio |
| 06-readme-whole-page.png | The README top to bottom. | Studio |
| 07-html-starter.png | The plain HTML starter in a browser: a player with its chapters, summary, quiz and transcript built from the one file. | KIT |
| 08-html-starter-whole-page.png | The same page top to bottom. | KIT |
| 09-html-starter-following-the-video.png | The starter at 0:20 of its video: the current chapter and transcript line marked. | KIT |
| 10-html-starter-quiz-answered.png | The starter's quiz after a wrong and a right answer, with the explanation that plays the moment it was taught. | KIT |
| 11-vue-starter.png | The Vue starter, with a video.js player. | KIT |
| 12-vue-starter-following-the-video.png | The Vue starter at 0:31: the last transcript line and the second chapter marked. | KIT |
| 13-angular-starter.png | The Angular starter, with a video.js player. | KIT |
| 14-angular-starter-following-the-video.png | The Angular starter at 0:31, the same marks. | KIT |

### docs/pitch/screens/lecture-on-this-computer/ (34)

| File | What it shows | Source |
| --- | --- | --- |
| 01-no-knowsis-app-windows.png | With no Knowsis App answering: the offer "Download it for Windows and open it" and the Windows first-run step (More info, then Run anyway). | Studio |
| 02-offer-close-up-windows.png | Close-up of that offer. | Studio |
| 03-no-knowsis-app-mac.png | The same screen on a Mac's Chrome: "Download it for Mac and open it", the Apple silicon and macOS 14 needs, Chrome, Edge or Firefox but not Safari, and the Open Anyway steps. | Studio |
| 04-offer-close-up-mac.png | Close-up of the Mac offer and its first-run steps. | Studio |
| 05-private-video-needs-the-app.png | A video that is not public, checked: "This video is private, so Gemini cannot read it. Use a public link, or the Knowsis App's Companion with your own sign-in." (YouTube's private-video answer, stubbed.) | Studio |
| 06-another-site-needs-the-app.png | A Google Drive link checked with no App: "Knowsis Web reads public YouTube links. For Google Drive, MDCU E-Learning or another site, use the Knowsis App". | Studio |
| 07-app-found-start-of-the-screen.png | With the Knowsis App found: the screen's top, and the sidebar saying "Knowsis™ App · Companion 0.1.0". | CP |
| 08-app-found-lecture-file-offered.png | The form with "Or a lecture file, transcribed on this computer" and "The Companion 0.1.0 runs Whisper with whisper.cpp-vulkan; the file never leaves this computer." | CP |
| 09-file-chosen.png | A lecture file chosen ("NS tutoring.mp4"), Start: transcribe on this computer, and the file's own player. The file is three minutes of plain dark frames made with ffmpeg. | CP |
| 10-sending-the-file.png | Mock processing: "Sending the file to the Companion…" with Stop alone (the App keeps no part, so no Pause). | CP held |
| 11-transcribing-on-this-computer-40.png | "Transcribing on this computer: Transcribing 40%", the bar at 20% of the whole lecture, and Stop. | CP |
| 12-progress-and-stop-close-up.png | Close-up of the step and its bar. | CP |
| 13-transcribing-on-this-computer-80.png | "Transcribing 80%", the bar at 40%. | CP |
| 14-analysing-the-transcript.png | The transcript back: "Writing chapters, summary, quiz and flags…" at 50%, now with the lecture's own Pause and Stop. | CP, NS held |
| 15-finished.png | The finished lecture: "transcribed on this computer by the Companion", the numbers line, the export buttons, the file's player and the transcript. | NS |
| 16-finished-whole-page.png | The same screen top to bottom, with chapters and quiz. | NS |
| 17-header-close-up.png | Close-up of the header and its export buttons. | NS |
| 18-chapter-seeks-the-file-player.png | A chapter pressed (1:00): the file's player at 1:00 / 3:00, playing, beside the transcript. | NS |
| 19-transcript-panel.png | The transcript panel: three lines at 0:00, 1:00 and 2:00. | NS |
| 20-quiz-tab.png | The Quiz tab: "Which tract carries pain? (A)", Spinothalamic, taught at 2:00. | NS |
| 21-link-typed-fetch-on-this-computer.png | A Google Drive link typed; the field now reads "YouTube link, or any lecture link" and the block "Or let the Companion fetch the link above on this computer" is on the form. | CP |
| 22-fetch-block-close-up.png | Close-up of that block: what it reads, the Sign-in to use list and Start: fetch and transcribe on this computer. | CP |
| 23-sign-in-other-browsers-start-waits.png | "Other browsers…" chosen: the second list appears, "Choose the browser you are signed in with. Start waits until you do." and Start is disabled. | CP |
| 24-asking-the-companion-to-fetch-the-link.png | Mock processing: "Asking the Companion to fetch the link…" with Stop. | CP held |
| 25-downloading-from-google-drive.png | "Downloading from Google Drive: 50%", the bar at 25%, Stop alone. | CP |
| 26-away-in-the-library-while-it-runs.png | The person has left for the Library while the fetch runs (#434). | CP |
| 27-back-from-the-library-progress-and-stop-still-there.png | Back on the Lecture screen: the progress and Stop are still there and Start is disabled (#434). | CP |
| 28-stopping.png | After Stop: "Stopping…" and "The Knowsis App ends the transcription at the end of its current step, which can take a few minutes on this computer." | CP |
| 29-stopped-the-app-ended-it.png | "Stopped. The Knowsis App ended the transcription on this computer." and Start enabled again. | CP |
| 30-stopped-line-close-up.png | Close-up of that line. | CP |
| 31-link-transcribed-now-analysing.png | A fetched link's transcript back and being analysed: "Writing chapters, summary, quiz and flags…" at 50%. | CP, NS held |
| 32-link-lecture-finished.png | The fetched link's lecture finished: "NS EP.10 · 3:00 · transcribed on this computer by the Companion". | CP, NS |
| 33-the-companions-own-words-for-a-private-video.png | A link the App cannot read: its own sentence, "That video is private. If your own account can watch it, choose the browser you are signed in with and try again." | CP |
| 34-an-app-that-cannot-stop.png | An older Knowsis App that cannot stop: "Stopped on this screen only: this Knowsis App cannot stop a transcription it has started…" with the download link. | CP |

### docs/pitch/screens/phone/ (7, 500 CSS pixels wide, a Pixel 7's user agent)

| File | What it shows | Source |
| --- | --- | --- |
| phone/lecture/01-empty-screen.png | The empty screen under the Menu button. | Studio |
| phone/lecture/02-link-checked-video-shown.png | The link typed and checked, Start, and the real thumbnail below. | live YT |
| phone/lecture/03-analysing-with-pause-and-stop.png | Mock processing: "Writing chapters, summary, quiz and flags…" at 50%, Pause and Stop. | live YT, A held |
| phone/lecture/04-finished.png | The finished lecture: title, numbers, export buttons, then the player. | A, G, live YT |
| phone/lecture/05-transcript-with-a-flag.png | The transcript panel with the 15:05 Flag and its fix. | A, G |
| phone/lecture/06-quiz-answered.png | The quiz with the right option picked and the explanation. | A |
| phone/lecture-on-this-computer/01-no-knowsis-app-on-a-phone.png | With no App on a phone: "Run the Companion from source" (there is no download for a phone). | Studio |

### Not photographed

- A click on a chapter, line or quiz time seeking the real YouTube player (see above). Seeks are shown with the Knowsis App's file player (lecture-on-this-computer/18) and the Lecture Kit's starters (lecture-kit/09, 12, 14).
- "Checked against a handout" for a lecture from a file (the Companion); same screen, not repeated.
- The ChatGPT sign-in rows of `chatgpt.spec.ts`: they are on the Connections screen, not the Lecture screen. Not taken here.

## Peer Tutoring Studio, case presentation, spot test and Playground

Taken from https://knowsis.vercel.app, 12 Dec 2026, by `apps/web/pitch/{tutoring,case,spot,playground}.capture.ts`. Every model reply is recorded in those files (copied from the repo's own specs); the guard in shots.ts refused any request that was not answered, and none was. Nothing was published to GitHub: its API is answered by the captures.

Things to know before building slides:
- The Studio's numbers line ("Made in under a minute · N claims checked · N Flags · about $X at list prices") is computed from the recorded replies' fake token counts. Do not quote it. It shows in the finished-screen pictures of every Studio screen.
- Medical content comes only from the specs' fixtures (the heme deck and AC70 question; the audiogram flowchart and baroreceptor card from the Engine fixture; the acute limb ischemia case; the made-up spot key with placeholder text). Several fixtures use placeholder wording ("Placeholder 5", "Count 0").
- The sidebar tags Case presentation, Spot test and Playground "Preview" in every Studio picture.
- The Playground pictures are taken at 1280x720 laid out on a one-pixel screen and captured at twice the scale; at the config's emulated two-pixel screen this Mac's Chrome lays the sandboxed preview out at half size (see the report).

### Peer Tutoring Studio: 64 pictures in `docs/pitch/screens/tutoring/`

| file | what it shows | where its content came from |
|---|---|---|
| `tutoring/01-empty-form.png` | The Peer Tutoring Studio as a first visit shows it: title, the one-line promise and the open How this works panel. | No model reply; the Studio's own screen. |
| `tutoring/02-empty-form-whole-page.png` | The same screen in full: How this works, the form, the sample line and the Made with this examples. | No model reply; the examples are data/gallery.json. |
| `tutoring/03-sample-decks-line.png` | Close-up of the line "No slides at hand? Try a sample: Biology · Medicine · Physics". | No model reply; src/samples.ts. |
| `tutoring/04-form-filled.png` | The form filled in: course Heme I, branding line, one lecture PDF and one past paper chosen (How this works folded so the form fits). | Fixture lecture deckPdf and recalled paper (AC70 Heme, paperPdf) from apps/web/e2e/fixtures.ts; file names from studio.spec.ts. |
| `tutoring/05-reading-the-files-top.png` | Reading the files, new today: the status line "Reading Heme metabolism.pdf" at the top of the screen. | No model reply; the read is held by the capture. |
| `tutoring/06-reading-the-files-with-stop.png` | The same read, scrolled to the form: Build the deck greyed and Stop the only button (no Pause). | No model reply. |
| `tutoring/07-reading-the-files-whole-page.png` | The whole screen during the read. | No model reply. |
| `tutoring/08-reading-the-files-stopping.png` | Stop pressed: the button reads "Stopping…" and is disabled. | No model reply. |
| `tutoring/09-reading-the-files-stopped.png` | The read has ended: "Stopped. No Job was made from the file being read, and nothing of it was kept." and Build the deck is ready again. | No model reply. |
| `tutoring/11-stage-1-section-plan-running.png` | Stage 1 Section plan in flight: "Section plan…", an empty bar, Pause and Stop, Stage 1 lit. | Planner reply (PLAN) of deck-publish.spec.ts, held. |
| `tutoring/12-stage-2-concept-cards-running.png` | Stage 2 Concept cards in flight: "Writing the cards of section H, 1 of 1", bar at 17 percent, Stage 1 done with "1 sections", Pause and Stop. | Card reply (CARD) of deck-publish.spec.ts, held. |
| `tutoring/13-stage-2-whole-page.png` | The whole screen during Stage 2. | As 12. |
| `tutoring/14-paused-with-continue.png` | Pause pressed: "Paused. Continue takes it up at the Stage it was in." and the Continue: Concept cards button. | CARD, held then given up by Pause. |
| `tutoring/15-stopped-with-start-again.png` | Stop pressed after Continue: "Stopped by you" tag, "Start again: Concept cards" and "Stopped. Nothing continues it until you start it again." | CARD, held then given up by Stop. |
| `tutoring/16-stage-3-past-papers-running.png` | Stage 3 Past papers in flight: "Reading AC70_Heme_metabolism…pdf", bar at 33 percent. | Paper reader reply (PAPER_ITEMS) of studio.spec.ts, held. |
| `tutoring/17-stage-4-answers-running.png` | Stage 4 Answers in flight: "Answering the past papers of section H", bar at 50 percent. | Answerer reply (ANSWERS) of studio.spec.ts, held. |
| `tutoring/18-stage-5-thai-and-tutor-layers-running.png` | Stage 5 Thai and tutor layers in flight: "Writing the Thai and tutor layers of section H", bar at 67 percent. | layerReply of studio.spec.ts, held. |
| `tutoring/19-stage-6-fact-check-running.png` | Stage 6 Fact-check in flight: "Fact-check…", bar at 83 percent, five Stages done. | The verifier (Gemini) reply of deck-publish.spec.ts, held. |
| `tutoring/20-finished.png` | Finished: six Stages done, the numbers line, Preview student/tutor deck, the two Print buttons, Publish and Review 1 flag, and the lock line. NUMBERS LINE: "Made in under a minute · 25 claims checked · 1 Flag · about $0.05 at list prices" is computed from the recorded replies' fake token counts; do not quote it. | All recorded replies; the one Flag is the verifier's contradicted verdict on "needs vitamin B6". |
| `tutoring/21-finished-whole-page.png` | The whole finished screen. Same numbers-line caution. | As 20. |
| `tutoring/22-stages-list.png` | Close-up of the Stages list, all six done ("1 sections", "1 cards", "1 items from 1 files", "1 answered", "1 video planned", "1 flag, 1 high"). | As 20. |
| `tutoring/23-section-plan-table.png` | Close-up of the Section plan table: section H, Heme metabolism.pdf p. 2–7, 1 card, 1 AC item. | PLAN, CARD, PAPER_ITEMS. |
| `tutoring/24-past-papers-read.png` | Close-up of the Past papers list: the AC70 recalled paper, "AC70 · paper · 1 item kept". | PAPER_ITEMS; the stem and options are the spec's. |
| `tutoring/30-review-flag-open.png` | Review: the contradicted high Flag "needs vitamin B6", its claim, the cited slide image (Heme metabolism.pdf p. 4) and the lock line. | The verifier verdict and the fix text of deck-publish.spec.ts; the slide is the fixture deck's page 4. |
| `tutoring/31-review-whole-page.png` | The whole Review screen. | As 30. |
| `tutoring/32-review-flag-and-fix.png` | Close-up of the right column: the Claim, the cited slide, the verifier's note "checked blind" and the suggested fix with Approve fix / Edit / Reject flag. | As 30; fix "needs vitamin B6 as pyridoxal phosphate" is the spec's. |
| `tutoring/33-review-flag-list.png` | Close-up of the Flags list and the reviewer-name box. | As 30. |
| `tutoring/34-review-approved.png` | After Approve fix: the Flag reads Approved and "Every high-severity flag has a decision, so the deck can be published." | As 30. |
| `tutoring/35-studio-after-review-gate-open.png` | Back on the deck screen: Print and Publish enabled, "See the Review" in place of "Review 1 flag". | As 30. |
| `tutoring/40-student-deck-start-card.png` | The student deck opened from Preview student deck: the start card with its counts and section list. | Built from the recorded replies by the live Engine. |
| `tutoring/41-student-deck-concept-card-blanks-hidden.png` | A concept card with its three cloze blanks hidden beside the whole slide (p. 4), with the Thai key points. | CARD (lines, blanks, figure) and layerReply (Thai key points). |
| `tutoring/42-student-deck-one-blank-revealed.png` | Space pressed: one blank revealed. | As 41. |
| `tutoring/43-student-deck-all-blanks-revealed.png` | Enter pressed: every blank revealed (ALA synthase, porphobilinogen, B6). | As 41. |
| `tutoring/44-student-deck-past-paper-question.png` | The past-paper question after the card, AC70 core: "Which enzyme is rate limiting in heme synthesis?" with three options. | PAPER_ITEMS and ANSWERS (studio.spec.ts). |
| `tutoring/45-student-deck-question-answered.png` | An option chosen: the key A (ALA synthase) shown with its Thai answer bullet. | ANSWERS and layerReply. |
| `tutoring/46-student-deck-browse.png` | Browse mode listing every card and question. | As 44. |
| `tutoring/47-tutor-deck-concept-card-notes-and-diagram.png` | The tutor deck on the same card: Thai key points, the SAY line, three tutor notes and the ASCII diagram. | layerReply (notes, say, diagram). |
| `tutoring/49-tutor-deck-question-with-its-answer.png` | The tutor deck on the question with the answer marked and its SAY line. | ANSWERS and layerReply. |
| `tutoring/50-tutor-deck-browse.png` | The tutor deck in Browse mode. | As 47. |
| `tutoring/60-deck-with-a-flowchart-finished.png` | A second deck, built from a PDF made of the Engine fixture's strings, finished with no failing checks. | Cards, flowchart and Thai sub-points copied from packages/engines/src/deck/deck.fixture.ts (FIXTURE, SUB_FIXTURE, FLOW_FIXTURE); planner and verifier replies are the capture's own minimal ones. The slides are laid out from the same fixture strings (the audiogram flowchart is the fixture's, on the baroreceptor card as FLOW_FIXTURE has it). |
| `tutoring/61-student-card-with-sub-points-and-flowchart.png` | A concept card with nested sub-points (Thai key points, the "Not the same:" trap), hidden blanks and the whole slide. | As 60. |
| `tutoring/63-flowchart-idle.png` | Close-up of the interactive flowchart "Reading a pure-tone audiogram" before a case is chosen. | FLOW_FIXTURE. |
| `tutoring/64-flowchart-step-1-of-3.png` | The flowchart with the preset case Sensorineural (p.87) at step 1 of 3 and its vignette. | FLOW_FIXTURE. |
| `tutoring/65-flowchart-step-3-of-3-diagnosis.png` | The flowchart at step 3 of 3: the path lit to Sensorineural hearing loss, the outcome and the step list. | FLOW_FIXTURE. |
| `tutoring/66-tutor-card-with-sub-points.png` | The tutor deck on the card with sub-points and the flowchart. | As 60. |
| `tutoring/70-print-buttons-enabled.png` | Close-up of the action row once the gate is open: both Print buttons and Publish enabled. | Recorded replies, no flags. |
| `tutoring/71-printed-tutor-pdf-page-1.png` | Tutor PDF page 1: cover with counts, recording plan and contents (the hidden print frame shown at page width). | Recorded replies; layerReply videos plan. |
| `tutoring/72-printed-tutor-pdf-page-2.png` | Tutor PDF page 2: section page with the big picture, three exam traps and the five-point summary. | layerReply. |
| `tutoring/73-printed-tutor-pdf-page-3.png` | Tutor PDF page 3: the concept card with every blank revealed, SAY line, tutor notes, diagram and the AC70 question with its answer. | CARD, layerReply, PAPER_ITEMS, ANSWERS. |
| `tutoring/74-printed-tutor-pdf-page-4.png` | Tutor PDF page 4: the next printed page. | As 73. |
| `tutoring/81-printed-ac-based-learning-pdf-page-1.png` | AC-based learning PDF page 1: cover. | Recorded replies. |
| `tutoring/82-printed-ac-based-learning-pdf-page-2.png` | AC-based learning PDF page 2. | Recorded replies. |
| `tutoring/83-printed-ac-based-learning-pdf-page-3.png` | AC-based learning PDF page 3. | Recorded replies. |
| `tutoring/84-printed-ac-based-learning-pdf-page-4.png` | AC-based learning PDF page 4. | Recorded replies. |
| `tutoring/90-publish-dialog-open.png` | The Publish dialog just opened: the two expected PDF names, the repository name and the permission box; Publish to GitHub Pages disabled. | Fake GitHub token set by the capture; no GitHub call is real. |
| `tutoring/91-publish-dialog-pdf-names-wrong.png` | The two PDFs chosen in each other's place: both alerts "Expected …, got …", both actions disabled. | The capture's tiny stand-in PDFs, named as deck-publish.spec.ts names them. |
| `tutoring/92-publish-dialog-ready.png` | The right PDFs chosen and the permission box ticked: Publish to GitHub Pages enabled. | As 91. |
| `tutoring/93-publishing-signing-in.png` | Publishing in flight: the button reads "Signing in to GitHub…"; the New deck button behind is disabled. | GitHub answers held and given by the capture (login demo-tutor). |
| `tutoring/94-published-link.png` | Published: "Published at https://demo-tutor.github.io/heme-i-peer-tutoring/ (tutor deck)". | GitHub answers are the capture's own; nothing was published. |
| `tutoring/95-published-deck-start-card-with-two-qr-codes.png` | The student deck's start card after publishing: a QR code for the interactive deck and one for the AC-based learning PDF. | As 94. |
| `tutoring/96-publish-dialog-no-token.png` | The Publish dialog with no GitHub token: "add a GitHub token in AI connections". | No token set. |
| `tutoring/97-publish-dialog-zip-ready.png` | The same dialog with both PDFs chosen: Download ZIP enabled. | As 91. |
| `tutoring/98-sample-deck-loading.png` | A sample deck loading: "Loading the Medicine sample…" with Stop. | The sample PDF the live site serves (cardiac-cycle.pdf); no model reply. |
| `tutoring/99-sample-deck-section-plan-running.png` | The sample deck as a Job: cardiac-cycle.pdf, 10 pages, Section plan in flight. No reply was ever given, so no sample content is shown beyond the PDF's name and page count. | The sample PDF; model request held for good. |

### Playground: 38 pictures in `docs/pitch/screens/playground/`

The Playground has no "attach a file" control (checked in src/views/PlaygroundView.vue and in the live bundle); the notes a template asks for go in the chat box after "My notes:".

| file | what it shows | where its content came from |
|---|---|---|
| `playground/01-empty.png` | The empty Playground: title, the promise, the empty preview with its four templates and the chat. | No model reply; the Studio's own screen. |
| `playground/02-empty-whole-page.png` | The whole empty screen down to Made with this. | data/gallery.json examples. |
| `playground/03-templates.png` | Close-up of the template list: PFT labyrinth, Quiz show, Flashcards, Escape room. | src/templates.ts (prompts/playground). |
| `playground/10-description-typed.png` | A site described in plain English in the chat box. | Message from playground.spec.ts. |
| `playground/11-coder-turn-running-with-stop.png` | The coder turn running: Send reads "Writing the site…" and Stop is the only button. | Coder reply of playground.spec.ts, held. |
| `playground/12-coder-turn-running-whole-page.png` | The whole screen during the turn. | As 11. |
| `playground/13-coder-turn-stopped.png` | After Stop: "Stopped. The coder's reply is dropped, and the site and the chat are as they were." and the words still in the box. | The held reply is dropped. |
| `playground/14-site-in-the-sandboxed-preview.png` | The site the coder wrote (a counter page titled Cranial nerves) in the sandboxed preview, with its turns and files. | counter('Cranial nerves') reply of playground.spec.ts. |
| `playground/15-site-whole-page.png` | The whole screen with the site, the chat and the Files list. | As 14. |
| `playground/16-preview-close-up.png` | Close-up of the preview. | As 14. |
| `playground/17-chat-and-files-close-up.png` | Close-up of the chat (You and Coder turns) and the three files. | As 14. |
| `playground/18-site-running-in-the-preview.png` | The site after two taps: the counter reads Count 2. | As 14. |
| `playground/19-second-turn-running.png` | A second message, "Make the heading say revised", in flight with Stop. | The revised reply of playground.spec.ts, held. |
| `playground/20-second-turn-changed-the-site.png` | The heading changed to "Cranial nerves, revised" and the button reset; four turns in the chat. | As 19. |
| `playground/21-second-turn-whole-page.png` | The whole screen after the second turn. | As 19. |
| `playground/30-console-errors-listed.png` | A broken site: "Console errors in the preview" lists three errors, with "The coder reads these with your next message." | The broken script of playground.spec.ts. |
| `playground/31-console-errors-close-up.png` | Close-up of the errors panel. | As 30. |
| `playground/32-errors-fixed-by-the-next-turn.png` | After "Fix the errors": the site reads fixed and the panel is gone. | The fix reply of playground.spec.ts. |
| `playground/40-flashcards-opened.png` | The Flashcards template opened as a new site, its message waiting unsent; card 1 of 51. | The Studio's own template (prompts/playground/flashcards). |
| `playground/41-flashcards-card-flipped.png` | A card flipped. | As 40. |
| `playground/42-flashcards-next-card.png` | Got it pressed: card 2 of 51, 1 known. | As 40. |
| `playground/44-quiz-show-opened.png` | The Quiz show template opened. | The Studio's own template (placeholder questions). |
| `playground/45-quiz-show-question.png` | A quiz question with its options and clock. | As 44. |
| `playground/46-quiz-show-answered.png` | A right answer: "Correct!" with the score. | As 44. |
| `playground/48-escape-room-opened.png` | The Escape room template opened. | The Studio's own template (placeholder puzzles). |
| `playground/49-escape-room-puzzle-with-hint.png` | A puzzle in the escape room with its hint. | As 48. |
| `playground/52-pft-labyrinth-opened.png` | The PFT labyrinth template opened: the 3D maze title screen. | The Studio's own template, three.js vendored. |
| `playground/53-pft-labyrinth-first-junction.png` | The labyrinth at its first junction with the question panel and options. | As 52. |
| `playground/60-three-js-site-with-a-vendored-library.png` | A site that imports three.js by name, running in the preview (three r187), with the title Labyrinth ท่อน้ำดี. | MAZE reply of playground.spec.ts. |
| `playground/61-files-with-the-vendored-library.png` | Close-up of the files with vendor/three.js tagged vendored. | As 60. |
| `playground/62-publish-dialog.png` | The Publish dialog: "published as you wrote it", "does not fact-check it", the repository name. | Fake GitHub token set by the capture. |
| `playground/63-publishing-signing-in.png` | The publish in flight: "Signing in to GitHub…". | GitHub answers are the capture's own (login demo-tutor); nothing was published. |
| `playground/64-published-link.png` | Published: the link line on the Playground. | As 63. |
| `playground/65-publish-dialog-no-token-with-zip.png` | The Publish dialog with no GitHub token and Download ZIP. | No token. |
| `playground/66-the-zip-running-from-a-static-server.png` | The downloaded ZIP's files served by a plain static server and opened in a tab. A plain page; low value for a slide. | As 60. |
| `playground/70-two-saved-sites.png` | Two saved sites: the Saved sites list beside the Quiz show template site. | Counter reply and the Quiz show template. |
| `playground/71-saved-site-waits-for-run-the-site.png` | After a reload a saved site waits behind Run the site so a site that hangs cannot lock the app. | As 70. |
| `playground/72-saved-site-running-again.png` | After Run the site: the saved Quiz show runs again. | As 70. |


### Case presentation pictures (fork of `studio`)

Folder: `docs/pitch/screens/case/`. Capture: `apps/web/pitch/case.capture.ts`. Every model reply is recorded in that file, copied from `apps/web/e2e/case-studio.spec.ts` (PLAN, FLOW, SLIDES, the web finder's note, the verifier's Verdicts, CASE_TEXT). The course PDF is laid out in the capture from those recorded strings, so the page a slide cites says what the slide says. GitHub's API is answered by the capture; nothing is published. The numbers line (`Made in under a minute · 18 claims checked · … · about $0.07`) comes from the recorded replies' fake token counts and must not be quoted.

| file | what it shows | where its content came from |
|---|---|---|
| `case/01-empty-form.png` | The Case presentation screen as a first visit shows it: title, the one-line promise, the form to fill. | No model reply; the Studio's own screen. |
| `case/02-empty-form-whole-page.png` | The same screen in full, down to the 'Made with this' examples. | No model reply; the examples are data/gallery.json. |
| `case/03-form-filled.png` | The form filled in: course 'CVS I · Case 4', the case text, one course PDF chosen, a 5 minute target. | CASE_TEXT and the course name from case-studio.spec.ts; the PDF is laid out in case.capture.ts from the recorded replies' strings (3 pages: title, 'Arterial occlusion → Tissue ischemia', take-home). |
| `case/04-reading-the-files-with-stop.png` | Reading the files: the form is locked and Stop is the only button (no Pause), scrolled so Stop is in view. The Case screen shows no step line while it reads. | No model reply. File read held by the capture. |
| `case/05-reading-the-files-whole-page.png` | The whole screen during the same read. | No model reply. |
| `case/06-reading-the-files-stopping.png` | Stop pressed: the button reads 'Stopping…' and is disabled. | No model reply. |
| `case/07-reading-the-files-stopped.png` | The read has ended: 'Stopped. No Job was made from the file being read, and nothing of it was kept.' and Build the case is ready again. | No model reply. |
| `case/10-stage-1-web-sources-running.png` | Stage 1 Web sources in flight: its name, an empty progress bar, Pause and Stop, the Stages list with Stage 1 lit. | Web finder reply ('Course files are sufficient.') of case-studio.spec.ts, held. |
| `case/11-stage-2-slide-plan-running.png` | Stage 2 Slide plan in flight: Stage 1 done ('Course files only'), bar at 20 percent. | PLAN, held. |
| `case/12-stage-2-whole-page.png` | The whole screen during Stage 2. | PLAN, held. |
| `case/13-paused-with-continue.png` | Paused: 'Paused. Continue takes it up at the Stage it was in.' and the Continue: Slide plan button. | PLAN, held then given up by Pause. |
| `case/14-stopped-with-start-again.png` | Stopped: 'Stopped by you' tag, 'Start again: Slide plan' and 'Stopped. Nothing continues it until you start it again.' | PLAN, held then given up by Stop. |
| `case/15-stage-3-mechanism-flowchart-running.png` | Stage 3 Mechanism flowchart in flight: Stage 2 done ('6 slides, 3 sections'), bar at 40 percent, the title is now the plan's. | FLOW, held; PLAN as above. |
| `case/16-stage-4-slides-running.png` | Stage 4 Slides in flight: 'Writing slide tap, 1 of 6', bar at 60 percent, the slide plan listing every slide as Pending. | SLIDES.tap, held. |
| `case/17-stage-4-whole-page.png` | The whole screen during Stage 4. | SLIDES.tap, held. |
| `case/18-stage-5-fact-check-running.png` | Stage 5 Fact-check in flight: bar at 80 percent. | The verifier reply (Gemini) of case-studio.spec.ts, held. |
| `case/19-finished.png` | Finished: all five Stages done, the numbers line, Preview student deck / Preview tutor view / Hand-in PDF / Publish / Review 1 flag, and the lock line 'Publishing stays locked until the high-severity flag is approved, edited or rejected.' NUMBERS LINE: 'Made in under a minute, 18 claims checked, 1 Flag, about $0.07' is computed from the recorded replies' fake token counts; do not quote it. | All recorded replies; the one Flag is the verifier's 'contradicted' verdict on claim q1.why.0 in the spec. |
| `case/20-finished-whole-page.png` | The whole finished screen. Same numbers-line caution. | As 19. |
| `case/21-stages-list.png` | Close-up of the Stages list, all five done: 'Course files only', '6 slides, 3 sections', '2 boxes, 1 arrows', '6 slides', '1 flag, 1 high'. | PLAN, FLOW, SLIDES, verifier. |
| `case/22-sources.png` | Close-up of the Sources list: Microcirculation.pdf, 3 pages. | The generated course PDF. |
| `case/23-slide-plan-table.png` | Close-up of the slide plan table: six slides with tag, idea, kind, time and State Written. | PLAN (ids tap, q1, f1, tr1, end, recall). |
| `case/30-review-flag-open.png` | Review: the contradicted Flag, the claim text and where it sits, the cited source (the case text), the verifier's note 'checked blind', the suggested fix and Approve fix / Edit / Reject flag. | Verifier verdict on q1.why.0 and its fix, from case-studio.spec.ts; the claim is SLIDES.q1. |
| `case/31-review-whole-page.png` | The whole Review screen. | As 30. |
| `case/32-review-flag-and-fix.png` | Close-up of the Flag, its cited source, the verifier's note and the suggested fix. | As 30. |
| `case/33-review-flag-list.png` | Close-up of the Flags list (one high Flag). | As 30. |
| `case/34-review-approved.png` | After Approve fix: the Flag reads Approved and the lede says 'Every high-severity flag has a decision, so the case can be published.' | As 30. |
| `case/35-case-after-review-gate-open.png` | Back on the case screen: Hand-in PDF and Publish are enabled, and the link now says See the Review. NUMBERS LINE as 19. | As 30. |
| `case/40-student-deck-cover.png` | The student deck, opened with Preview student deck: cover with the title, course, Interactive website link and QR. The QR and link point at a placeholder address (preview.knowsis.invalid) until the case is published. | PLAN.title/lede/cover. |
| `case/41-student-deck-tap-slide.png` | Tap slide 'Spot the findings' before any tap: the case sentence with three tappable phrases. | SLIDES.tap. |
| `case/42-student-deck-tap-slide-one-finding-tapped.png` | One finding tapped. | SLIDES.tap. |
| `case/43-student-deck-tap-slide-answered.png` | Both findings tapped: 'You found 2 of 2' and the explanation. | SLIDES.tap (why). |
| `case/44-student-deck-poll-question.png` | Poll slide: 'Which vessel problem best explains this presentation?' with two options, nothing chosen. | SLIDES.q1. |
| `case/45-student-deck-poll-answered.png` | The correct option chosen: 'Answer A · Arterial occlusion' and the explanation. | SLIDES.q1 (why). |
| `case/46-student-deck-flowchart-question.png` | Mechanism slide: the flowchart with only 'Arterial occlusion' known and the question 'What follows acute arterial occlusion?'. | SLIDES.f1 and FLOW. |
| `case/47-student-deck-flowchart-revealed.png` | The answer chosen: the flowchart reveals 'Tissue ischemia (Cold painful leg)' and the explanation shows. | SLIDES.f1, FLOW. |
| `case/48-student-deck-trace-slide.png` | Trace slide 'Trace the signs': the flowchart and the 'Cold leg' trace chip. | SLIDES.tr1, FLOW. |
| `case/49-student-deck-take-home.png` | Take-home slide with the blank 'arterial occlusion' shown. | SLIDES.end. |
| `case/50-student-deck-sources.png` | References slide listing Microcirculation.pdf, with the score 2 / 2 and More practice. | Course file name; score from the taps in this walk. |
| `case/51-tutor-view-cover.png` | The tutor view's cover (Preview tutor view): 'All answers shown', the SAY line and Follow student deck. | PLAN.cover.say. |
| `case/52-tutor-view-poll-with-answer-and-say-line.png` | Tutor view of the poll: the answer marked and explained, with the SAY line 'Ask the class for the main mechanism.' | SLIDES.q1.say. |
| `case/53-tutor-view-flowchart-slide.png` | Tutor view of the mechanism slide with its SAY line. | SLIDES.f1.say. |
| `case/54-tutor-view-trace-slide.png` | Tutor view of the trace slide with its SAY line and a Thai prompt the Engine adds. | SLIDES.tr1.say. |
| `case/60-hand-in-pdf-dialog-empty.png` | The Hand-in PDF dialog before anything is typed: three PDF-cover-only fields, Print hand-in PDF and the size check. | No model reply. |
| `case/61-hand-in-pdf-dialog-details-filled.png` | The dialog with obviously made-up details (Somchai Jaidee, 6430012021, group 7), as case-studio.spec.ts types them. | The spec's made-up details. |
| `case/62-hand-in-pdf-size-within-limit.png` | Size check with a 35-byte stand-in file and a 1 MB limit: '0.00 MB — within the 1 MB course limit.' | Spec's stand-in file. |
| `case/63-hand-in-pdf-size-over-limit.png` | A 1.5 MB stand-in file: '1.50 MB is over the 1 MB course limit. Print again at lower quality or trim slides.' | Spec's stand-in file. |
| `case/64-hand-in-pdf-cover-page.png` | The printed cover page (the hidden print frame brought on screen): title, course, the made-up presenter line, link and QR. | PLAN; made-up details. |
| `case/65-hand-in-pdf-poll-page-answer-open.png` | The printed poll page with its answer already open. | SLIDES.q1. |
| `case/66-hand-in-pdf-flowchart-page.png` | The printed mechanism page with the answer open. | SLIDES.f1, FLOW. |
| `case/67-hand-in-pdf-trace-page.png` | The printed trace page with the trace line written out. | SLIDES.tr1. |
| `case/68-hand-in-pdf-take-home-page.png` | The printed take-home page with its blank filled in. | SLIDES.end. |
| `case/70-connections-github-token-entered.png` | AI connections screen, Publishing section: a fake token typed into the GitHub field (hidden as dots). | Fake token github_pat_pitch_case_0123456789; no real key. |
| `case/71-connections-github-signed-in.png` | The GitHub token accepted: 'Signed in as demo-tutor'. | api.github.com answered by the capture (login demo-tutor, made up). |
| `case/72-publish-dialog-before-the-permission-box.png` | Publish this case dialog: repository name, what is published, the permission box unticked, Publish to GitHub Pages disabled. NUMBERS LINE shows dimmed behind. | Capture's GitHub answers. |
| `case/73-publish-dialog-after-download-zip.png` | The same dialog after Download ZIP was pressed (the ZIP holds README.md, index.html, tutor.html and no personal detail). | As 72. |
| `case/74-publish-dialog-ready.png` | Permission box ticked, Publish to GitHub Pages enabled. | As 72. |
| `case/75-publishing-signing-in-to-github.png` | Publish pressed: the button reads 'Signing in to GitHub…' and the other buttons lock. | GitHub /user call held. |
| `case/76-publishing-new-case-locked-while-it-runs.png` | Dialog closed with Escape while it runs: the header's Publish button reads 'Signing in to GitHub…' and New case is disabled. | As 75. |
| `case/77-publishing-turning-on-github-pages.png` | The next step: 'Turning on GitHub Pages…'. | GitHub /pages call held. |
| `case/78-published-link-on-the-case-screen.png` | Published: 'Published at https://demo-tutor.github.io/acute-limb-ischemia-case/ (tutor view)' on the case screen. Nothing reached GitHub; the address is made up. | Capture's GitHub answers. |
| `case/79-published-link-after-a-reload.png` | The same screen after a reload: the published link is kept. | As 78. |


### Spot test pictures (`docs/pitch/screens/spot-test/`), 48 pictures

Taken from https://knowsis.vercel.app by `apps/web/pitch/spot.capture.ts`, desktop 1280x720 at twice the pixels. Printed pages (41 to 47, 55) are A4 portrait.

Where the content comes from: every model reply is recorded in the capture and is the one `apps/web/e2e/spot-studio.spec.ts` records (the made-up key from `spotKeyPdf` in `apps/web/e2e/fixtures.ts`, with stations on pages 2, 5 and 6 and placeholder wording; the two made-up handouts "Neck vessels.pdf" and "Cranial nerves.pdf"; the writer's recorded answers, boards and lecture pages; the verifier's recorded Verdicts from `geminiRouter`). No model was called.

Notes for the slides:
- The Studio's numbers line ("Made in under a minute · 10 claims checked · N Flags · about $0.03 at list prices") is computed from the recorded replies' fake token counts. It shows on 18, 19, 22, 23, 33, 40, 48 and 54. Do not quote it.
- The Review story (22 to 33, 50 to 55) uses the spec's contradicted line, "B marks the second branch, though the contradict check disagrees.", and its fix "The corrected wording from the page.". Both are spec fixtures, not medical content.
- The sidebar tags Case presentation, Spot test and Playground "Preview" on every Studio picture here.
- The printed map (46) loads Mermaid from cdnjs.cloudflare.com and the printed pages load Google Fonts, both live from the network. Offline, the map is left out.

| File | What it shows | Where its content came from |
| --- | --- | --- |
| 01-empty-screen.png | The Spot test screen with nothing chosen: the lede and the form "Start from the key and the handouts". | The Studio's own text. |
| 02-empty-screen-whole-page.png | The same screen, whole page. | The Studio's own text. |
| 03-key-chosen-title-filled-in.png | The answer key chosen; the Title is filled in from the file name. | `spotKeyPdf` named "Mock spot 82.pdf". |
| 04-form-filled-in.png | The whole form filled in: key, Title, Course, two handouts, and the Chapters lines filled in from the handout names. | `spotKeyPdf`; the spec's HANDOUTS; course "Head and neck". |
| 05-form-filled-in-whole-page.png | The filled form, whole page. | Same. |
| 06-reading-the-files-top.png | Build pressed with the file read held: Build is greyed and Stop shows at the foot of the form; the screen shows no step line. | Same files; the read is held by the capture. |
| 07-reading-the-files-with-stop.png | The same moment scrolled to the buttons: Build the test greyed, Stop alone (no Pause). | Same. |
| 08-reading-the-files-whole-page.png | The same moment, whole page. | Same. |
| 09-reading-the-files-stopping.png | Stop pressed: the button reads "Stopping…". | Same. |
| 10-reading-the-files-stopped.png | The read has ended: "Stopped. No Job was made from the file being read, and nothing of it was kept." beside Build the test. | Same; the Studio's own line. |
| 11-stage-1-answer-pages-running-key-read.png | Stage 1 Answer pages running ("Writing station 1, 1 of 3", bar at 0), Pause and Stop, the key-read note "Read 3 stations of the key. Could not read pages 3, 4; …" and the two left-out stations. | Spec key and handouts; writer reply for station 1 held. |
| 12-stage-1-whole-page.png | The same moment, whole page. | Same. |
| 13-paused-with-continue.png | Paused: "Continue: Answer pages" and "Paused. Continue takes it up at the Stage it was in." | Same; the in-flight call is given up. |
| 14-stopped-with-start-again.png | Stopped: the tag "Stopped by you", "Start again: Answer pages" and "Stopped. Nothing continues it until you start it again." | Same. |
| 15-stage-1-writing-station-4.png | After Start again: "Writing station 4, 2 of 3", bar at 17 percent. | Writer reply for station 4 held. |
| 16-stage-1-writing-station-5.png | "Writing station 5, 3 of 3", bar at 33 percent. | Writer reply for station 5 held. |
| 17-stage-2-fact-check-running.png | Stage 2 Fact-check running, Stage 1 done ("3 of 3 stations written"), bar at 50 percent. | Verifier reply held. |
| 18-finished.png | The finished spot test: Print the PDF ready, the Stages done, the left-out list. Shows the numbers line. | Spec replies, no contradiction or doubt. |
| 19-finished-whole-page.png | The same, whole page. | Same. |
| 20-stages-list.png | Close-up of the Stages list: "3 of 3 stations written" and the Fact-check flag count. | Same. |
| 21-left-out-list.png | Close-up of "Left out, or still breaking a rule": stations 2 and 3, pages 3 and 4 of the key could not be read. | The key's two unreadable pages. |
| 22-finished-printing-locked-review-4-flags.png | A build whose writer doubts station 4's key and whose verifier contradicts one line: Print the PDF greyed, "Review 4 flags", "Printing stays locked until 2 high-severity flags are approved, edited or rejected." Shows the numbers line. | Spec's doubt reply for station 4 and its contradicted explanation. |
| 23-finished-whole-page-locked.png | The same, whole page. | Same. |
| 24-review-doubt-about-the-key.png | Review: the flag list and the first flag, a doubt about the key ("Answer uncertain", high) with the station's picture as its cited source. | Writer's recorded doubt for station 4; the key's picture. |
| 25-review-whole-page.png | Review, whole page. | Same. |
| 26-review-flag-list.png | Close-up of the four flags (two high, two medium "Layout"). | Same. |
| 27-review-doubt-and-the-keys-picture.png | Close-up of the open flag: the claim, the key's picture, the code check and the Approve as is, Edit and Reject buttons with their keys. | Same. |
| 28-review-contradicted-line-with-handout-page.png | After Approve as is: the contradicted explanation of station 1 Q1 with its cited handout page, "Neck vessels.pdf, p. 2". Lock now reads "until the high-severity flag". | Verifier's recorded contradiction; handout page 2 of "Neck vessels.pdf". |
| 29-review-contradicted-whole-page.png | The same, whole page. | Same. |
| 30-review-contradicted-line-and-verifier.png | Close-up of the contradicted flag: the claim, the handout page, the verifier's rationale and the suggested fix. | Verifier's recorded rationale and fix. |
| 31-review-gate-open-pdf-can-be-printed.png | After Approve fix: "Every high-severity flag has a decision, so the PDF can be printed." | Same. |
| 32-review-a-station-left-out.png | A medium flag for a station left out (page 3 of the key) selected. | The key's unreadable page 3. |
| 33-studio-after-review-print-enabled.png | Back on the Spot test screen: Print the PDF enabled, "Review 2 flags" for the two left-out stations. Shows the numbers line. | Same. |
| 40-finished-print-the-pdf-enabled.png | A clean build with Print the PDF enabled and "Review 2 flags". Shows the numbers line. | Spec replies, no contradiction or doubt. |
| 41-printed-cover.png | The printed PDF's cover: title, the colour legend and the chapter table. | Built from the Job's data. |
| 42-printed-specification-page.png | The table of specification (pictures and questions per chapter) and the AI note. | Built from the Job's data. |
| 43-printed-station-1-question-page.png | Station 1's question page: the key's picture with its arrow and label, questions Q1 and Q2 with their options. | The key's station 1; no answer shown. |
| 44-printed-station-1-answer-page-with-table.png | Station 1's answer page: the answers with the key's own answer, the "branches at a glance" table, and the handout page cited. | Writer's recorded answers and table; "Neck vessels.pdf" p. 2. |
| 45-printed-station-4-question-page.png | Station 4's question page. | The key's station 4. |
| 46-printed-station-4-answer-page-with-map.png | Station 4's answer page with its map (Nerve five beside Vessel), legend and the handout page cited. | Writer's recorded map; "Cranial nerves.pdf" p. 2. |
| 47-printed-station-5-answer-page.png | Station 5's answer page. | Writer's recorded answer for station 5. |
| 48-print-refused-a4-cannot-hold-page-4.png | Print refused: "A4 cannot hold page 4 (Station 1), so nothing was printed." Shows the numbers line. | The spec's 900-word explanation. |
| 50-library-row-of-the-spot-test.png | The Library with the spot test's row: "Spot test · 2 of 2 Stages done · 2 of 4 flags reviewed", Open, Export ZIP, Delete. | The reviewed build from 22 to 33. |
| 51-library-row-close-up.png | Close-up of that row. | Same. |
| 52-fresh-browser-library-empty.png | A fresh browser's Library with nothing in it. | None. |
| 53-fresh-browser-imported-the-spot-test.png | The ZIP imported: "Imported the spot test "Mock spot 82"." and the row. | The exported ZIP. |
| 54-fresh-browser-opened-print-enabled.png | The imported spot test opened with Print the PDF enabled. Shows the numbers line. | Same. |
| 55-fresh-browser-printed-station-1-question-page.png | Station 1's question page printed in the fresh browser, picture drawn from the ZIP. | Same. |

