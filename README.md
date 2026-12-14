# Knowsis

Knowsis turns lectures, handouts and past papers into checked, interactive study material, without VS Code or Git. It is built by first-year medical students at Chulalongkorn University (MDCU) for the Visionaries Pitching 2026 *Future of Learning* track.

Status: pre-alpha. The plan is in [docs/PLAN.md](docs/PLAN.md); the pitch MVP is due 13 Dec 2026.

Knowsis Studio runs at https://knowsis.vercel.app.

## What it does

| Pillar | You give it | You get |
| --- | --- | --- |
| Lecture Digested | A YouTube, Google Drive, MP4 or MDCU E-Learning link, or a file | Captions, chapters, a summary, a quiz that jumps to the moment each idea was taught, and flagged errors |
| Peer Tutoring Studio | A tutoring recording; handouts and past papers | A fact-check with a ready YouTube description; a student deck, a tutor deck and PDFs |
| Handout ProMax | A lecture PDF and past papers | A GoodNotes-ready handout with cited bullets, tape targets, diagrams, past-paper items and a drama or real-case hook |
| Playground | An idea in plain English | A web game or study tool, published to GitHub Pages |

Every claim cites its slide, page or timestamp. A model checks every claim blind, from another family in the named Presets or when you pick the checker yourself (Automatic stays on one provider), and a person approves before anything is published.

## Two ways to power it

- **Cloud:** your own API key for Claude, Gemini, OpenAI or OpenRouter, or your ChatGPT Plus/Pro plan through OpenAI's official Sign in with ChatGPT (this needs the Knowsis App running on your computer). Claude and Gemini subscriptions cannot be used inside other apps, so their subscribers run the [Skill Pack](skills/) inside Claude Code, claude.ai, Antigravity or Gemini CLI.
- **Local:** Ollama, LM Studio, llama.cpp or vLLM on your own computer, with local Whisper speech-to-text through the Companion.

## Repository

| Folder | What lives there |
| --- | --- |
| `apps/web` | Knowsis Studio, the web app (Vue 3 + Vite) |
| `packages/core` | Domain types and schemas every pipeline shares |
| `companion` | The optional Python Companion: any-source video, local speech-to-text, PDFs, publishing |
| `prompts` | The source prompts, each with the repo and commit it came from |
| `skills` | The Skill Pack for subscription users |
| `data` | The drama list; specialty profiles later |
| `docs` | Plan, decisions (ADRs), design, handoff notes |

The `ai`, `factcheck`, `pipelines`, `engines` and `lecture-kit` packages arrive with the tickets that need them.

## Develop

You need Node 24 and pnpm 11; the Companion needs uv (it installs Python 3.12 itself).

```sh
pnpm install
pnpm check            # typecheck and tests
pnpm dev              # Knowsis Studio at http://localhost:5173/knowsis/
cd companion && uv sync --extra dev && uv run pytest
uv run knowsis-companion doctor
```

Agents and contributors: read [AGENTS.md](AGENTS.md) first.

## License

Knowsis is open source under the [MIT License](LICENSE). The drama list in [data/dramas](data/dramas) is CC BY-SA 4.0, because its summaries come from Wikipedia and Fandom wikis; see its LICENSE.md for sources. Third-party files copied into the repository (three.js, MQTT.js) keep their own licences. [NOTICE.md](NOTICE.md) lists them.
