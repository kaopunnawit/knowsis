# Knowsis — Full-Scale Implementation Plan

Plan as of 4 Dec 2026. Living copy: the team plan doc (private). This file is the copy agents read.

Build Knowsis as one open-source, local-first web app that runs your proven prompts as checked, step-by-step pipelines, with any AI model swappable behind it. A pitch MVP lands by 13 Dec and the four pillars reach parity by 31 Jan. The four decisions below were accepted on 4 Dec 2026.

## Decisions needed

Four decisions change what I build first, and each row carries my recommendation. You accepted all four on 4 Dec 2026, so they are now the plan.

| # | Decision | My recommendation | Alternatives | Why |
| --- | --- | --- | --- | --- |
| 1 | How Knowsis is built and delivered | Local-first web app: one TypeScript app served free from Vercel at knowsis.vercel.app (paste your own key, no install), plus the same app on your computer with a small Python Companion for any-source video, local Whisper, local models and ChatGPT sign-in | A local Python app only, built on your detector; or a hosted service with accounts | No server to pay for or maintain, zero install for judges and classmates, and the heavy work stays local |
| 2 | How subscriptions work | API keys and local models; ChatGPT Plus/Pro through OpenAI's official Sign in with ChatGPT in the Knowsis App; Claude and Gemini plans through a Knowsis Skill Pack run inside Claude Code, claude.ai, Antigravity or Gemini CLI | API keys and local models only; or skip ChatGPT sign-in until it leaves preview | Anthropic and Google ban subscription logins in third-party apps; the Skill Pack keeps those users within the rules |
| 3 | What the pitch demo shows | Three live slices: Handout ProMax with a second-model fact-check and review; Lecture AI from a YouTube link; switching from a cloud model to a local model on your PC | Handout ProMax only; or all four pillars at a basic level | Shows the key pillar, the fact-check story and model freedom within 7 minutes and 8 build days |
| 4 | Repo name, visibility, license | KAOPUNnawit/knowsis, public, MIT for code; your private prompts move in and become public; the drama list stays CC BY-SA with attribution | Private until the pitch; or public code with your prompts kept in their private repos | Judges can read real code; OpenAI's sign-in program targets open-source apps; Fandom and Wikipedia text requires CC BY-SA |

Defaults I'll use unless you object:

- UI in Vue 3 + Vite + TypeScript, the stack you use on Providence and smcu-admin; Lit web components for the developer kit.
- One AGENTS.md at the repo root, which Claude Code and Antigravity both read.
- GitHub Issues on the new repo as the tracker, with Matt Pocock's default triage labels, one GLOSSARY.md and docs/adr/.
- The bootstrap commit goes to main because a new repo needs one; every later change goes through a branch, a PR and CI.
- Publishing needs every high-severity flag resolved by a person; personal exports only warn.
- English content with Thai explanations, as your prompts do now, set per specialty profile.
- Best-quality preset: Claude Opus 5.5 at high effort writes, and a Gemini 4 model verifies.

## What we start from

Most of Knowsis's "brain" already exists in your repos: the prompts, engines and checks below. The work is giving it a body that anyone can use. Each asset below is ported, not rewritten.

| Asset | What it does today | Becomes in Knowsis |
| --- | --- | --- |
| [handout-promax-prompt](https://github.com/KAOPUNnawit/handout-promax-prompt) (private, formerly lecture-handout-prompt) | Five-stage prompt: topic plan, past-paper pool, pages with tape targets, Mermaid, AC items and a drama line; 429-episode drama list; index of 1,068 AC files; study.js reveal layer | Handout ProMax pipeline, handout engine and drama data |
| [gi-1-handouts](https://github.com/KAOPUNnawit/gi-1-handouts), [ns-1-handouts](https://github.com/KAOPUNnawit/ns-1-handouts) | Published interactive handouts (19 GI lectures) | Engine reference and test fixtures |
| [peer-tutoring-prompt](https://github.com/KAOPUNnawit/peer-tutoring-prompt) (private) with [ns-peer-tutoring](https://github.com/KAOPUNnawit/ns-peer-tutoring), [rs-peer-tutoring](https://github.com/KAOPUNnawit/rs-peer-tutoring), [cvs-peer-tutoring](https://github.com/KAOPUNnawit/cvs-peer-tutoring) | Student deck, tutor deck, AC-based learning PDF, tutor PDF, anatomy spot trainer | Peer Tutoring Studio deck pipeline; ns-peer-tutoring becomes the deck engine |
| [video-transcription-misconcept-detector](https://github.com/KAOPUNnawit/video-transcription-misconcept-detector) | Python and Gradio: PyAV audio, faster-whisper or whisper.cpp (Vulkan, ROCm), Thai loop repair, Claude JSON for topics, issues and the YouTube description | Knowsis Companion (media and speech-to-text) plus the Lecture and video fact-check pipelines |
| [FlickMan](https://github.com/docchula/FlickMan) and [FlickPlayer](https://github.com/docchula/FlickPlayer) | Production transcription with Gemini (Vertex batch) and Claude batch articles; the AI panel PR #81 was closed on 2 Dec | Integration target for the Lecture Kit, through small PRs |
| [el-player](https://github.com/docchula/el-player) | video.js player for MDCU E-Learning, Google Drive and YouTube links | Any-source link resolver and player |
| [Interactive-Case-Presentation-Prompt](https://github.com/KAOPUNnawit/Interactive-Case-Presentation-Prompt) with [acute-limb-ischemia](https://github.com/KAOPUNnawit/acute-limb-ischemia) | Case site with a QR per slide, live answers, tutor view and hand-in PDF | Case pipeline (premade) and case engine |
| [anatomy-spot-trainer-prompt](https://github.com/KAOPUNnawit/anatomy-spot-trainer-prompt) (private) | Spot trainer from a gross-lab checklist and a photographic atlas | Spot trainer pipeline (Phase 3) |
| [demo-spot-qa-prompt](https://github.com/KAOPUNnawit/demo-spot-qa-prompt) (private) | Spot-test question and answer-key PDF builder | Spot Q&A pipeline (premade) |
| [Anki-AI-Prompt-Med-School](https://github.com/KAOPUNnawit/Anki-AI-Prompt-Med-School) | Cloze cards with USMLE and drama lines, AnkiConnect import | Anki pipeline with .apkg export |
| [pft-labyrinth-escape](https://github.com/KAOPUNnawit/pft-labyrinth-escape) | three.js 3D maze; all stage data in one file | Game shell for the Playground |
| [roblox-peer-support](https://github.com/PanuwitPuk/roblox-peer-support) | Roblox anatomy zombie quiz that loads questions from a Google Sheet | Question-bank export in that sheet's format |
| [synapse-pitch](https://github.com/KAOPUNnawit/synapse-pitch) (private) | 13-slide pitch site with five demos | UI reference for the real screens |
| [Academic MDCU82](https://www.youtube.com/@AcademicMDCU82) (CVS EP.1 has 7 confirmed corrections) | Real tutoring videos | Ground truth for the fact-check evaluation |

One shared question-bank format (stem, options, answer, explanation, sources, years) can feed the decks, handouts, Anki, the maze and the Roblox sheet.

## Facts that shape the design

Two facts drive the biggest choices: Claude and Gemini subscriptions cannot be used inside a third-party app, and frontier models now read PDFs and YouTube links natively. Checked on 4 Dec 2026.

- **Claude Pro/Max:** since 20 Feb 2026, using their login tokens "in any other product, tool, or service", including the Agent SDK, breaks Anthropic's consumer terms ([The Register](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access)).
- **Google AI Pro/Ultra:** Google disables accounts that use Gemini CLI or Antigravity logins in third-party tools and points developers to API keys ([Google AI forum](https://discuss.ai.google.dev/t/urgent-mass-403-tos-bans-on-gemini-api-antigravity-for-open-source-cli-users-paid-tier/124508)).
- **ChatGPT Plus/Pro:** OpenAI's Sign in with ChatGPT lets open-source, locally hosted apps use a user's plan for Responses API calls; hosted or paid apps apply through a form. It is in preview ([OpenAI](https://developers.openai.com/siwc/token-sharing-open-source)).
- **Agent Skills:** the SKILL.md format is an open standard, now at the Agentic AI Foundation, and Claude Code, claude.ai, Codex, ChatGPT, Gemini CLI and Antigravity read it ([Anthropic](https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation)).
- **Local servers:** Ollama's Anthropic-style endpoint supports tools, vision and thinking but not PDFs, caching or citations ([Ollama](https://docs.ollama.com/api/anthropic-compatibility)); llama.cpp speaks it too ([Hugging Face](https://huggingface.co/blog/ggml-org/anthropic-messages-api-in-llamacpp)). So local models get slide text and page images instead of the PDF.
- **One library for every provider:** AI SDK 7 drives Claude 5.5 effort and adaptive thinking, Gemini, OpenAI and OpenAI-compatible servers, in the browser or Node ([AI SDK](https://ai-sdk.dev/docs/guides/anthropic), [AI SDK 7](https://vercel.com/blog/ai-sdk-7)).
- **Gemini and YouTube:** the API reads public YouTube links directly, up to 8 hours a day on the free tier and about 3 hours per request; unlisted and private videos are refused, and the feature is in preview ([Gemini docs](https://aistudio.google.com/docs/video-understanding)). Free requests on Flash fell to about 20 a day in Dec 2025 ([Technobezz](https://www.technobezz.com/news/google-slashes-free-gemini-api-requests-to-20-per-day-2025-12-20-gl06)).
- **yt-dlp:** YouTube downloads need a JavaScript runtime (Deno) since Nov 2025 and can still hit bot checks ([Gigazine](https://www.gigazine.net/gsc_news/en/20251113-yt-dlp-required-deno-javascript-runtime)).
- **RX 9070 XT:** PyTorch on Windows 11 supports it through ROCm 7.2.1 (PyTorch 2.9, Python 3.12), though not the full ROCm stack ([AMD](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)). No Whisper fine-tuning guide exists for this card yet, so the first PC task is a short test run.
- **16 GB local models:** mid-2026 guides favour gpt-oss-20b, Gemma 4 (12B, 26B-A4B), Qwen 3.6 35B-A3B with offload, and Nemotron 3 Nano ([glukhov.org](https://www.glukhov.org/post/2026/01/choosing-best-llm-for-ollama-on-16gb-vram-gpu/)).
- **Thai speech-to-text:** Pathumma-Whisper large-v3 is the offline baseline and Typhoon ASR Real-time (Jan 2026) matches it at far lower compute; no public Thai–English code-switched benchmark exists ([arXiv](https://arxiv.org/abs/2601.13044v1)).
- **Medical refusals:** Claude Opus 5.5 filters biology more broadly, so toxin or pathogen lectures can be refused; every pipeline needs a fallback model.
- **This Mac:** Apple M2, 16 GB RAM, 17 GB free disk. Large local models and video datasets go to the PC.

## Architecture

_Diagram: Knowsis architecture · app, gateway, fact-check, review, local Companion (drawn in the [plan doc](https://claude.ai/artifact/Rii5tWG9mrD9yDz3CxLrcB))._

Files enter the app, the pipeline runner calls models through one gateway, checks run before the templates render, and a person approves before anything is published.

## Two ways to power it

Every pipeline asks for a role (writer, verifier, transcriber), never a specific model, so any connection below can fill any role. Cloud and local connections can be mixed in one run, for example a local writer with a cloud verifier.

| Connection | Where it works | Rules and notes |
| --- | --- | --- |
| Anthropic API key | Knowsis Web and the Knowsis App | Pay as you go; PDF page citations, prompt caching, batches at half price |
| OpenAI API key | Knowsis Web and the Knowsis App | Pay as you go; Responses API, structured outputs |
| Gemini API key | Knowsis Web and the Knowsis App | Small free tier; reads public YouTube links directly |
| OpenRouter key | Knowsis Web and the Knowsis App | One key for many models, some free |
| ChatGPT Plus/Pro plan | The Knowsis App | Official Sign in with ChatGPT (preview); open-source, locally hosted apps only. The Companion signs in and holds the tokens; the Studio sends a Role's requests through it and OpenAI stores none |
| Claude Pro/Max plan | Skill Pack inside Claude Code or claude.ai | Not allowed inside Knowsis itself |
| Google AI Pro/Ultra plan | Skill Pack inside Antigravity or Gemini CLI | Not allowed inside Knowsis itself; account suspensions reported |
| Ollama, LM Studio, llama.cpp, vLLM | The Knowsis App | Free; OpenAI-style API, and Ollama and llama.cpp also Anthropic-style |

Three ways to run the same pipelines:

- **Knowsis Web:** the app on Vercel (knowsis.vercel.app). Keys stay in your browser. Handouts, decks, Anki, Playground and public YouTube lectures work with no install.
- **Knowsis™ App:** one installer puts the same app on localhost with the Companion. It adds any-source video, local Whisper, local models, ChatGPT sign-in, folder access for large past-paper drives, and batch runs.
- **Skill Pack:** the pipelines as SKILL.md files for agents people already pay for. Output matches the app because both use the same prompts, schemas and engines.

## Model gateway

Quality survives a model switch because three parts stay fixed: your prompt rules, the output engines and the checks. Only the model behind a role changes, and the gateway uses each provider's own strongest features instead of a lowest common denominator.

- **Roles:** planner (reads the whole deck, plans topics), writer (cited content), verifier (checks claims; a different model family in the named Presets and when you pick one by hand, the writer's provider in Automatic), transcriber (speech to text), vision (slide numbers, figure crops), coder (Playground), fast (titles, formatting).
- **Registry:** a data file plus live model lists from the Anthropic Models API and OpenRouter. Each model records context size, inputs (PDF, image, audio, video, YouTube), structured output, thinking control and price. A brand-new model id works on the day it ships; a short probe fills in its capabilities.
- **Native features:** Claude gets PDFs with page citations, prompt caching, batches and effort levels. Gemini gets native PDF, audio, video and YouTube input with its thinking level. OpenAI gets the Responses API, structured outputs and reasoning effort.
- **Capability fallbacks:** a model without PDF input receives slide text plus page images; a small context window gets the work split by topic.
- **Refusals:** a refused request retries on the fallback model and shows a flag, so a toxin lecture never fails silently.
- **Cost meter:** every job shows an estimate before it runs and the actual tokens and cost after.

| Preset | Writer | Verifier | Transcriber | Use it for |
| --- | --- | --- | --- | --- |
| Best quality | Claude Opus 5.5, high effort | Gemini 4 (largest available) | Gemini Flash audio | Handouts and decks you publish |
| Balanced | Claude Sonnet 5.5 | Gemini Flash (latest) | Gemini Flash audio | Everyday study material |
| Budget | Claude Haiku 5.5 or Gemini Flash-Lite, with extra checks | A small model from the other family | Gemini Flash-Lite | Drafts and large batches |
| ChatGPT plan | GPT through Sign in with ChatGPT | Gemini Flash or a local model | Local Whisper | ChatGPT subscribers |
| Fully local | gpt-oss-20b or Qwen 3.6 on the PC | Gemma 4 on the PC | Whisper large-v3 or Pathumma on the PC | Private or offline work |

The evaluation numbers (see Quality evaluation) set these defaults, and I rerun them when a major model ships.

## Fact-check protocol

This answers your request for a second AI agent that checks the first, and adds code checks before it and a person after it. Medicine is the stress test: a wrong fact learned today can become a wrong decision for a patient later.

_Diagram: fact-check protocol · 5 layers, a fix loop, a flags list (drawn in the [plan doc](https://claude.ai/artifact/Rii5tWG9mrD9yDz3CxLrcB))._

Code catches broken rules first and sends them back to the writer. The verifier sees only each claim and its evidence. Every flag waits for a person, and nothing ships while a high-severity flag is open.

## Pillar 1: Lecture Digested

Paste any lecture link or file and get captions, chapters, a summary, a quiz that jumps to the moment each idea was taught, and flagged errors to review. It is your detector's pipeline with any source and any model.

1. **Source:** a public YouTube link goes straight to Gemini with no download. Unlisted YouTube uses the Companion (yt-dlp with Deno and your browser cookies). Google Drive, MP4, HLS and MDCU E-Learning links go through el-player's resolver, and a local file or an existing SRT or VTT also works.
2. **Transcribe:** Gemini audio is the cloud default, as in Flick. OpenAI transcription and local Whisper large-v3, Pathumma or Typhoon on the Companion are the alternatives, with your detector's loop repair. Key terms from the lecture's handout become the spelling hint, so English terms come out right.
3. **Analyze:** topics and chapters, a summary, quiz items anchored to timestamps, a glossary, and issues typed as factual\_error, misspoken, unclear, oversimplified, inconsistent or possible\_asr\_error, using your detector's schema.
4. **Review and export:** a synced player (video.js with the YouTube tech, as in el-player), a click-to-seek transcript, captions as VTT or SRT, notes as Markdown or PDF, and the full JSON.

**Developer kit** (the "Build this into your player" tab):

- **Knowsis Lecture Format v1:** one JSON file per lecture holding transcript segments, chapters, summary, quiz items with timestamp anchors, flags with review status, glossary and provenance (models used, reviewer).
- **@knowsis/lecture-kit on npm:** web components (knowsis-transcript, knowsis-chapters, knowsis-quiz, knowsis-summary) that work in Angular, Vue, React or plain HTML. A three-method player adapter (current time, seek, time updates) ships for HTML5 video, video.js and the YouTube IFrame API.
- **CLI and server recipe:** one command turns a link or file into the JSON; a batch recipe runs Gemini or Claude batches the way FlickMan does.
- **Starter repo and examples:** plain HTML, Angular in FlickPlayer's style, Vue in el-player's style, and Laravel storage in FlickMan's style.
- **For Flick:** small separate PRs, captions from the JSON first, rather than one large PR like #81. That matches the reviewers' standard.

## Pillar 2: Peer Tutoring Studio

Two tools: a fact-check for recorded tutoring videos, and a deck builder that produces the student deck, tutor deck and PDFs you now build in Claude Code. Results match the Academic MDCU82 workflow without VS Code or Git.

- **Video fact-check:** the Lecture pipeline plus a tutor review screen. Each issue shows the quote, the timestamp, the handout page and the suggested fix. Approve and pin writes a corrections block into the YouTube description, which keeps YouTube's rules as your detector does: chapters from 0:00, at least 3, 10 seconds apart, no < or >, under 5,000 characters.
- **Deck builder:** from peer-tutoring-prompt, with ns-peer-tutoring as the engine. A section plan leads to concept cards with cloze blanks, flowcharts, anatomy maps, deduplicated multi-year AC questions, Thai layers and the tutor's script and notes. It outputs the student deck, the tutor deck with Follow student sync, the AC-based learning PDF and the tutor PDF, then publishes to GitHub Pages.
- **Recording loop:** the tutor deck runs on a second screen while recording; after upload, the video fact-check runs on the recording.
- **Later:** Anatomy 101 and the spot trainer arrive in Phase 3, because they need atlas image processing.

## Pillar 3: Handout ProMax

Upload a lecture PDF and your past papers, and get a GoodNotes-ready handout plus an interactive study page. Every fact cites its slide, a second model checks it, and a person signs off. Your PROMPT.md's rules become code checks, so a weaker model cannot quietly skip them.

1. **Inventory and numbering:** list every file, and read printed slide numbers from page images (corner crops on a contact sheet), never guessed.
2. **Topic plan:** runs of consecutive slides, plus a skip list with reasons.
3. **Past-paper pool:** keep the items on this lecture and merge repeats across years (AC70 · AC74 · AC81). Answers follow your order of authority: official key, then handout, then textbook marked "not in the handout", else "answer uncertain". Topics with no AC item get Check items.
4. **Pages:** the lecture's pages shown whole, cited bullets, tape targets, ⟨enzyme⟩ and {process} marks, Mermaid only where it clarifies, m.) x.) and \[USMLE\] lines, AC items with the upside-down key, and a hook.
5. **Build and check:** render, page fit, Mermaid and MathJax errors, page count, QR codes.
6. **Fact-check and review:** the five layers below, then a person approves.
7. **Export and publish:** PDF, an interactive study page (reveal next, saved progress), and optional Drive and GitHub Pages.

**Hooks that make it feel related:** the drama list (429 episodes, each checked against its source) plus real-case snippets cited to trusted sources such as PubMed and the NCBI Bookshelf. Hooks are always labelled and never come from model memory; anyone can add a row with a source link.

**Active recall:** tape targets, cloze blanks, AC items with their years, Check items, the reveal-next study page and Anki export.

**Specialty profiles:** one data file per field sets subject colours, exam labels (AC, USMLE, national licensing), language layers, hook sources and citation rules. MDCU medicine is the first profile; dentistry, pharmacy, nursing or engineering need a new file, not new code.

**Batch:** a whole block of 10–20 lectures runs in the Knowsis App, one PDF per lecture.

## Pillar 4: Playground and premade prompts

Describe a game or study tool in plain English, watch it appear in a live preview, fix it by chatting, and publish it to GitHub Pages without touching Git. It is the one pillar where the AI writes the app itself; everywhere else it writes data for a fixed engine.

1. **Idea:** type it, or start from a template.
2. **Build:** a coder model writes a static site (HTML, CSS, JavaScript, plus vendored libraries such as three.js) into a sandboxed workspace.
3. **Preview:** the site runs in a sandboxed frame, and its console errors go back to the model automatically.
4. **Iterate:** chat changes until it works.
5. **Publish:** sign in to GitHub (the Knowsis App) or paste a fine-grained token, name the repo, and the app creates it and turns on Pages. A ZIP download with step-by-step Pages instructions is the fallback.

**Premade gallery**, each built from your prompt plus its engine: a PFT-style 3D maze, Interactive Case Presentation, Demo Spot Q&A PDF, Anki deck, a Roblox question bank (the sheet the Anatomy Zombie Quiz loads), a quiz show, flashcards and an escape room. Anatomy Spot Trainer joins in Phase 3.

**Safety:** generated code runs only in a sandboxed frame with no access to your keys, files or storage.

## Repository layout and tech stack

One monorepo: TypeScript for everything that runs in a browser, Python only where the speech and video tools live. Each folder is a module with a small interface, so agents and teammates can work on one without reading the rest.

```text
knowsis/
  apps/web             Knowsis Studio UI (Vue 3 + Vite), built as a static site
  packages/core        domain types (Zod), pipeline runner, project storage
  packages/ai          model gateway: providers, registry, roles, presets, cost, refusals
  packages/factcheck   validators, claim extraction, cross-model verifier, review queue
  packages/pipelines   handout, lecture, video-factcheck, deck, playground, anki, case, spot
  packages/engines     output templates: handout pages, decks, quiz, case, game shells
  packages/lecture-kit developer kit: lecture format, web components, player adapters, CLI
  companion/           Python Companion (FastAPI): media fetch, speech-to-text, PDF, print, publish
  skills/              Agent Skills pack built from the same prompts
  prompts/             your prompts, versioned, with the source repo and commit noted
  data/                drama list, specialty profiles
  evals/               golden sets, seeded-error tests, model scorecard
  training/            PC only: Thai-English medical speech benchmark, Whisper LoRA
  docs/                plan, ADRs, glossary, guides, handoff
```

- **TypeScript side:** pnpm workspaces, Vue 3 + Vite, Lit for the kit's web components, Zod schemas, AI SDK 7, Vitest, Playwright for browser checks, GitHub Actions (typecheck, test, build, deploy the web app to Pages).
- **Python side:** Python 3.12 with uv, FastAPI, PyAV, yt-dlp with Deno, faster-whisper and whisper.cpp, PyMuPDF, Playwright, ruff and pytest.
- **Storage:** IndexedDB in the browser and a projects folder in the Knowsis App; any project exports and imports as a ZIP.
- **Keys:** browser storage in Knowsis Web and the OS keychain through the Companion in the Knowsis App. Keys go only to the provider, because Knowsis has no server of its own.

## Roadmap

Phase 1 has 8 build days, so it carries only the three slices in decision 3; everything else moves to Phase 2.

_Diagram: roadmap · 5 phases and 4 gates, 4 Dec 2026 to Apr 2027 (drawn in the [plan doc](https://claude.ai/artifact/Rii5tWG9mrD9yDz3CxLrcB))._

Bands are equal widths, not to scale. Each diamond is a gate that must pass before the next phase starts.

## PC handover and training plan

The PC with the RX 9070 XT (16 GB) takes everything that needs a GPU: local models, local speech-to-text, training and large evaluation runs. The Mac pushes a repo that the PC can clone and continue from with no conversation history.

**What the Mac pushes for the PC:**

- A handoff file listing the state, the next tickets and how to verify each one.
- A setup script (winget installs: Git, gh, Node 24, pnpm, Python 3.12, uv, Deno, Ollama, the whisper.cpp Vulkan build) and a key wizard that writes .env and GitHub secrets.
- Issues labelled pc-only, with acceptance checks, plus the .audit todo and trail files your rules require.

**First runs on the PC:**

1. **Doctor:** confirm the jobs run on the 9070 XT and not an integrated GPU; compare whisper.cpp Vulkan against ROCm on a 10-minute clip, because your detector's README says neither is tested on this card.
2. **Local models:** pull gpt-oss-20b, Gemma 4, a Qwen 3.6 MoE and a Thai model (Typhoon) into Ollama, and run the fact-check evaluation on each.
3. **Speech benchmark:** 2–5 hours of tutoring audio with corrected transcripts, used with the tutors' consent. Score word error rate, character error rate and a medical-term error rate for Gemini, Whisper large-v3, Pathumma and Typhoon. No public Thai–English medical benchmark exists, so this is a contribution in itself.
4. **Fine-tune test:** a 10-step LoRA run on Whisper large-v3-turbo under ROCm 7.2.1 on Windows, or under Ubuntu or WSL2 if the Windows wheels fail (QLoRA needs Linux). If it runs, train a full LoRA on the corrected transcripts with handout term lists, then export it to whisper.cpp for the Companion.

**One rule:** don't train on Claude, OpenAI or Gemini outputs until we have checked their terms, which restrict using outputs to build competing models. Open-model outputs and our own human-corrected transcripts are fine.

## Quality evaluation

"No AI slop" becomes a measured claim: fixed test sets with known answers, scored for every model preset. The same numbers set the default presets and go on a pitch slide.

| Test | Ground truth | Measure | Target |
| --- | --- | --- | --- |
| Real tutoring video | CVS EP.1 (1 h 38 min) and its 7 confirmed corrections | How many of the 7 the video fact-check finds; how many extra flags a tutor rejects | All 7 found |
| Seeded errors | 20 known mistakes planted in a real handout: reversed arrows, wrong side, swapped enzymes, wrong numbers | Recall and precision per verifier model; one model alone versus a second model family | Cross-family beats one model alone |
| Slide fidelity | The lecture PDF | Share of bullets that trace to their cited slide | 100% |
| Past-paper integrity | The uploaded AC files | Share of AC items that match the source word for word | 100% |
| Hooks | The drama list | Share of hooks that come from the list | 100% |
| Speech-to-text | The PC benchmark | Word, character and medical-term error rates | Beat stock Whisper on medical terms |

Unit tests cover the validators and schemas, and pipeline tests replay recorded model responses at no cost. Live evaluations cost money, so they run only when started by hand. The app shows each job's own numbers too: flags found, claims verified, flags still open.

## Workflow

Matt Pocock's skills (v1.3.1) are already installed, and the build follows his main flow from idea to shipped code. Every decision and ticket lives in the repo and its issues, so either machine, and Claude Code or Antigravity, can pick up where the other stopped.

1. **Setup:** GitHub Issues on the new repo, the default triage labels, one GLOSSARY.md and docs/adr/ (setup-matt-pocock-skills).
2. **Grill with docs (now):** this decision round. Terms go into GLOSSARY.md and hard-to-reverse choices become ADRs as they settle.
3. **Spec:** /to-spec writes the Phase 1 spec as an issue.
4. **Tickets:** /to-tickets splits it into tracer-bullet tickets with native blocking links, each labelled mac-ok or pc-only.
5. **Build:** /implement per ticket, test-first with /tdd, closed by /code-review.
6. **Handoff:** /handoff writes the Mac-to-PC file; /wizard builds the PC's key and secrets script.
7. **Retro:** /retro after the pitch turns what went wrong into checks.

The foggy Phase 2–3 work (training, team review, other faculties) becomes a /wayfinder map of decision tickets. Your standing rules still apply: no AI attribution, files staged by path, the .audit trail, one issue per PR.

## Risks and fallbacks

The biggest risk is time: 8 build days before the pitch. Every other risk below has a fallback that is already part of the design.

| Risk | Fallback |
| --- | --- |
| 8 build days before the pitch | A strict slice order, jobs pre-run before going on stage, and a backup screen recording |
| A model refuses medical content | Retry on the fallback model or the other family, with a flag shown in the app |
| YouTube blocks downloads | Gemini reads public links directly; browser cookies for unlisted videos; file upload as the last resort |
| The Gemini free tier is too small | The Budget preset, the Knowsis App, and the batch API for large jobs |
| ROCm breaks on Windows | The whisper.cpp and llama.cpp Vulkan builds; Ubuntu or WSL2 for training |
| Faculty slides published publicly | Private repos by default, a warning in the publish step, and faculty sign-off before anything goes public |
| Scope creep across four pillars, a kit and training | One pillar at a time, engines reused, and the Build-less rung named in every PR |
| Exams take your time | Issues, ADRs and the handoff file keep the state on disk, so agents or teammates can continue |

## Cost per run

A published-quality handout should cost a few dollars per lecture in the cloud, and nothing on the PC. These are estimates from list prices; the first real runs replace them with measured numbers.

| Job | Best quality | Balanced | Budget | Fully local |
| --- | --- | --- | --- | --- |
| Handout, 100 slides with past papers | about $4–8 | about $2–4 | under $0.50 | $0 |
| Lecture, 1.5 hours (transcribe and analyse) | about $0.60–1 | about $0.40 | under $0.10 | $0 |
| Playground app, per iteration | about $0.30–1 | about $0.15–0.40 | under $0.05 | $0 |

Assumed prices per million tokens (input/output): Claude Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50; Gemini prices are approximate and should be checked in AI Studio. Prompt caching and the batch API (half price) lower the cloud numbers for repeated or non-urgent jobs.

## Sources

Opened and read on 4 Dec 2026:

- [The Register: Anthropic clarifies ban on third-party Claude access](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access)
- [OpenAI: Sign in with ChatGPT](https://developers.openai.com/siwc) and [its open-source and local apps page](https://developers.openai.com/siwc/token-sharing-open-source)
- [Ollama: Anthropic compatibility](https://docs.ollama.com/api/anthropic-compatibility)
- [Google: Gemini video understanding](https://aistudio.google.com/docs/video-understanding)
- [AMD: ROCm Windows support matrix](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)
- Your repos and docchula's FlickMan, FlickPlayer and el-player, read through GitHub

From search results, not opened (secondary):

- [Google AI Developers Forum: 403 ToS bans](https://discuss.ai.google.dev/t/urgent-mass-403-tos-bans-on-gemini-api-antigravity-for-open-source-cli-users-paid-tier/124508)
- [Anthropic: Agent Skills donated to the Agentic AI Foundation](https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation)
- [Hugging Face: Anthropic Messages API in llama.cpp](https://huggingface.co/blog/ggml-org/anthropic-messages-api-in-llamacpp)
- [AI SDK: Anthropic guide](https://ai-sdk.dev/docs/guides/anthropic) and [Vercel: AI SDK 7](https://vercel.com/blog/ai-sdk-7)
- [Technobezz: Gemini free tier cut](https://www.technobezz.com/news/google-slashes-free-gemini-api-requests-to-20-per-day-2025-12-20-gl06)
- [Gigazine: yt-dlp requires Deno](https://www.gigazine.net/gsc_news/en/20251113-yt-dlp-required-deno-javascript-runtime)
- [glukhov.org: LLMs on a 16 GB GPU](https://www.glukhov.org/post/2026/01/choosing-best-llm-for-ollama-on-16gb-vram-gpu/)
- [arXiv: Typhoon ASR Real-time](https://arxiv.org/abs/2601.13044v1)
