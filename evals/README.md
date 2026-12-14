# Evals

Evals measure how well Knowsis finds mistakes, on sets with known answers. A run calls real models and costs money, so a person starts it by hand and CI never runs it. The scoring code and its tests cost nothing and run in CI with `pnpm check`.

## Sets

| Set | Ground truth | Measures |
| --- | --- | --- |
| `cvs-ep1` | The 7 corrections the tutor pinned under CVS EP.1 (1 h 38 min, public on YouTube) | How many of the 7 the Lecture Pipeline's misconception check finds, and how many extra Flags it raises |
| `handout-seeded.example` | None: an example to copy. The team writes the real set of 20 | The verifier's recall and precision, with the Preset's cross-family verifier and with the writer checking alone |

## Run a set

1. Put the keys in `.env` at the repo root. `bash scripts/wizard-keys.sh` writes it. The lecture set needs `GEMINI_API_KEY`: only a Gemini model transcribes a Lecture link. A named Preset also needs the key for its writer.
2. Run `SET=cvs-ep1 PRESET=balanced pnpm --filter @knowsis/evals eval`. `PRESET` is one of `best`, `balanced`, `budget`, `openai` or `local`.
   - With one key only, the run still works where it can. When `.env` lacks a key the Preset needs, Automatic fills the Roles from one provider among the keys that are there, as the Studio does, and the run names the models before it starts. They can cost more than the Preset's own. `PRESET=automatic` asks for that outright. The scorecard is then named `automatic` and lists the models that answered.
   - A Gemini key alone runs the lecture set: Gemini transcribes, writes and flags.
   - Without a Gemini key, for example with a Claude key alone, the lecture set cannot run. The run stops before any model is called and names the key to add.
   - The seeded-errors set needs a verifier from another model family than the writer. A named Preset gives that when `.env` holds all its keys: `best`, `balanced` and `budget` need Anthropic and Google Gemini, `openai` needs OpenAI and Google Gemini, and `local` needs no key. Automatic runs on one provider, so it gives that only with an OpenRouter key and no other key: OpenRouter reaches several families, but a Claude, OpenAI or Gemini key beside it is the main provider, and the check then shares the writer's family. With Claude and OpenAI keys it cannot run this set either. When the run stops for this, its error lists each Preset and its keys.
3. Read the scorecard in `evals/results/<date>-<set>-<preset>.md`. Commit it when its numbers go on a pitch slide.

A lecture run saves after each 15-minute window in `evals/.runs/`. If a run stops, the next run resumes there and does not pay for the same transcript twice. Delete the file to start again.

## Write the seeded-errors set

1. In Knowsis Studio, take a real lecture PDF through Handout ProMax to the Review screen and press **Job file**. Save the file as `evals/jobs/<name>.job.json`. A Job file holds the lecture's pages, so `evals/jobs/` stays out of git.
2. Run `JOB=jobs/<name>.job.json pnpm --filter @knowsis/evals claims`. It writes `evals/jobs/<name>.claims.md`, which lists each Claim the fact-check reads, with its id and text. No model is called.
3. Copy `sets/handout-seeded.example.json` to `sets/<name>.json` and set `jobFile`. For each of the 20 errors, give the Claim id, the Claim's whole text with one mistake in it (a reversed arrow, the wrong side, a swapped enzyme, a wrong number) and what is wrong.
4. A person checks each error against the lecture's own pages and writes their name in `checkedBy`.
5. Run `SET=<name> PRESET=best pnpm --filter @knowsis/evals eval`. The handout is fact-checked twice, with the Preset's verifier and with the Preset's writer as the verifier, and the scorecard shows both runs side by side.

Before it calls any model, the run refuses a seeded error with no `checkedBy`, a Claim id the handout does not have, two errors on one Claim, or text that is the same as the handout's.

## How a scorecard counts

- **Lecture:** a known correction is found when a Flag starts within `toleranceSec` (45 seconds) of one of its times. Each Flag finds at most one correction. Read each found row, because its Flag must name the same mistake.
- **Seeded errors:** an error is found when the verifier raises a Flag on the Claim it was planted in. Rule Flags do not count, nor the Flag of a Claim no model judged. Precision is the share of the verifier's Flags that sit on a planted Claim. An extra Flag can be a real problem in the handout, so a person reads them.

Each scorecard records the models that answered and the tokens each run used.
