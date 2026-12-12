# The pitch, 15 to 18 Dec 2026

What the pitch needs besides the live Studio (issue #13): the script, the slides, pictures of every feature, and a backup recording.

| What | Where |
| --- | --- |
| The 7-minute script, for the Studio as it is served today | [script.md](script.md) |
| The slide draft, 17 slides and a 10-slide appendix, with the script in its speaker notes | https://claude.ai/artifact/1qCxmsjxzaJeToYfSCqzgY (private to the owner until shared; it downloads as PowerPoint or PDF) |
| Pictures of every feature, 573 of them, one folder for each part of Knowsis | `docs/pitch/screens/`, listed in [screens.md](screens.md) |
| The backup recording of the three demo slices, 2 min 54 s, no sound | `docs/pitch/recording/`, with its timeline in [recording.md](recording.md) |
| The eval numbers for the evidence slide | `evals/results/`, once a set has been run ([evals/README.md](../../evals/README.md)) |

`screens/` and `recording/` are not in git. The pictures are about 130 MB, and the command below draws them again from the live site in about ten minutes.

## Nothing here is a model's answer

Every picture and the recording were taken from https://knowsis.vercel.app with each model call answered by a recorded reply from the repo's own screen tests and fixtures. A run costs nothing and sends nothing: `apps/web/pitch/shots.ts` refuses any request to a model host, or to the Studio's own `/api` for models, that a capture did not answer itself, and fails the run.

So a time, a cost, a count of claims, a transcript, a Flag or a download size on a picture is sample data. The wrong claims on the Review pictures are planted in the sample on purpose. Do not present any of it as a measured result.

## Retake the pictures

```sh
cd apps/web
pnpm exec playwright test -c pitch/playwright.config.ts --project desktop   # every *.capture.ts
pnpm exec playwright test -c pitch/playwright.config.ts --project phone     # every *.phone.capture.ts
```

- `PITCH_URL` is the Studio to photograph; the default is the live site.
- `PITCH_CHROME` is the path of a Chrome to use where Playwright's own Chromium is not installed.
- `PITCH_RESULTS` is where traces of a failed capture go; the default is `.audit/pitch-results` at the repo root.
- One file at a time: add its path, for example `pitch/handout.capture.ts`. `home/06`, `home/15` and `home/16` are written by `connections.capture.ts`.
- A capture reads the live site's words. When a screen's wording changes, the capture that waits for the old words fails, which is how a stale picture is noticed.

A picture is `screens/<folder>/<nn>-<what-it-shows>.png`, 1280 px wide at twice the pixels, numbered in the order a person meets the screens. Phone pictures are under `screens/phone/`.

## Still the owner's, before the pitch

- The two rehearsals on the pitch laptop, and the pre-run Jobs in that laptop's browser ([script.md](script.md), "Before going on").
- The brackets in the slides: your own example on the problem slide, the ask, and the three next steps.
- The evidence slide. It shows empty boxes until a scorecard exists; it must not be presented with them.
- A look at the Lecture pictures: the player shows the thumbnail of the owner's own public lecture, a Zoom screen with the presenter's name on it.
