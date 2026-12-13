# A real run on a ChatGPT plan, 13 Dec 2026

The Medicine sample handout, made for real with no API key and no local model: a ChatGPT plan, signed in through the Companion, filled every Role a handout needs. The Studio was the live site, https://knowsis.vercel.app, in a browser profile in which no other AI was connected.

It is one run. A number here is one measurement, not an average.

## What it found

| | |
| --- | --- |
| Roles, as Automatic filled them | Planner, writer, verifier and vision: GPT-6.2 Sol. Fast: GPT-6 Luna. No transcriber. Home showed the writer and the verifier at high effort. |
| From the click to the finished handout | 540.3 s, 9 minutes |
| The Studio's own line | "Made in 9 min · 107 claims checked · 3 Flags · no model cost" |
| Pages | 9: a cover, 6 topic pages and 2 summary pages. One Hook, on a topic's page. |
| Flags | 3, all medium and "Unsupported". Nothing was decided on them. |

## The Stages

The clock starts at the click on Home's link "Try the Medicine sample handout". The screen was read a few times a second, so a tenth of a second here is not exact.

| Stage | From | To | Took |
| --- | --- | --- | --- |
| Inventory and numbering | 1.1 s | 6.6 s | 5 s |
| Topic plan | 6.6 s | 23.3 s | 17 s |
| Pages, six topics | 23.3 s | 244.4 s | 3 min 41 s |
| Pages, the summary pages and hooks | 244.4 s | 318.8 s | 1 min 14 s |
| Build and check | 318.8 s | 320.3 s | 1 s |
| Fact-check, 107 claims | 320.3 s | 540.3 s | 3 min 40 s |

## Two things to say with it

- **The writer and the checker were the same model.** The Studio warns about this and says to add a second key for a stronger check.
- **It needed a fix.** Twice, through the Knowsis App 0.1.2, the run stopped at the Topic plan after about 40 seconds with "returned an answer in the wrong shape twice". With reasoning on, OpenAI ended its answer with an empty output and the Companion passed that on (#449). The run above went through the Companion from source with that fix. The fix is in the Knowsis App from 0.1.3.

## What was not measured

- A second run, so nothing here says how much the times vary.
- The same run through the Knowsis App 0.1.3 as it is downloaded. The fix is the same code.
- A lecture. A ChatGPT plan's model cannot transcribe: OpenAI does not allow audio or video input on plan usage. In this run Home said "No transcriber yet". The Knowsis App can transcribe a lecture on the computer; [local-run.md](local-run.md) has what that took on a Mac.
- "No model cost" is the Studio's line for plan usage. The plan's own limits still apply.

## The pictures and the logs

Neither is in git.

- `docs/pitch/screens/plan-real/`: the Studio's screen at each step, the finished handout, two of its pages and the Review with each Flag. They show a model's unreviewed output. The folder `before-fix` holds the two failed runs.
- The row that names the account is in no picture.
- The step log, the Job file and what the Studio asked the plan in the failed run are in `.audit/plan-run/` on the laptop that made the run.
