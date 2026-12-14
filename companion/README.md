# Knowsis Companion

The optional local helper for the Knowsis App: audio from any video, local speech-to-text for Thai lectures with English terms (faster-whisper on NVIDIA or CPU, whisper.cpp Vulkan or ROCm on AMD such as the RX 9070 XT), and the YouTube description rules. Ported from video-transcription-misconcept-detector; see ../prompts/PROVENANCE.md.

```sh
uv sync --extra dev                 # light install: audio and tests
uv sync --extra asr --extra dev     # adds faster-whisper, and huggingface_hub, which whisper.cpp needs too
uv run python scripts/setup_whisper_cpp.py --variant rocm-gfx120X --model large-v3   # AMD, see below; --model needs the asr extra
uv run knowsis-companion doctor
uv run knowsis-companion transcribe lecture.mp4 --prompt "CVS physiology: excitability, threshold, hyperkalemia"
```

## Speech-to-text on AMD

With the asr extra installed, `auto` on an AMD card runs the whisper.cpp ROCm build when one is installed, and the Vulkan build otherwise. Install the ROCm build for your card: `rocm-gfx120X` for RDNA4 (RX 9070 XT, 9070, 9060 XT) or `rocm-gfx110X` for RDNA3 (RX 7000). The lemonade-sdk release notes say each build bundles its ROCm runtime, so you do not need to install ROCm; only the RDNA4 build has been run here, on an RX 9070 XT. For any other GPU, use `--variant vulkan`.

On an RX 9070 XT, the ROCm build transcribed 10 minutes of a Thai lecture with large-v3 in about 170 s, and the Vulkan build in about 425 s (issue #9).

The FastAPI server that Knowsis Studio calls arrives with its ticket.

## Serve the Knowsis App

```sh
uv run knowsis-companion serve          # http://127.0.0.1:8780
```

Knowsis Studio finds the Companion on its own and switches to the Knowsis App: lecture files are transcribed on this computer and never uploaded. The API listens on 127.0.0.1 only and answers only Knowsis's origins (`http://localhost:5173`, `https://knowsis.vercel.app`, `https://kaopunnawit.github.io`; add more with `KNOWSIS_ORIGINS`). Endpoints: `GET /health`, `GET /capabilities`, `POST /transcribe` (a file upload or a `path`), `GET /transcribe/{id}` for progress and the segments, `POST /transcribe/{id}/stop` to end one (from 0.1.2; 0.1.1 answers it 404). The Studio names each transcription itself (an `id` field), so its Stop reaches one whose upload has not been answered yet. A Stop that reaches the Companion while it still takes in the upload (reading or copying the file) keeps that transcription from running. A later one ends it at the end of its current step: the audio extraction, a downloaded chunk or a faster-whisper step; whisper.cpp's program is ended at once. An id the Companion already has gives 409, except for the one upload that follows a Stop for its id. On a Mac, the Studio reaches it from Chrome, Edge or Firefox, not from Safari yet: Safari blocks the Studio's https page from `http://127.0.0.1` as mixed content (#435).

## The download

For a person with no Python, the Knowsis App is one download on the repository's [releases](https://github.com/kaopunnawit/knowsis/releases/latest): `KnowsisApp.exe` for Windows (64-bit), and `KnowsisApp-mac.dmg` for Macs with Apple silicon (macOS 14 or newer), which holds `Knowsis App.app`. Its icon is the Knowsis mark, from the Studio's home-screen picture. Opened with no arguments it serves as above and opens Knowsis Studio: on Windows in the default browser, and on a Mac in Chrome, Edge or Firefox (the default browser first, if it is one of them) and never in Safari, which cannot reach it yet (#435). With none of the three on the Mac, it opens nothing and its window says so. When it starts, and every 24 hours while it stays open, it looks for a newer release (from where GitHub sends `releases/latest`) and asks in a pop-up whether to download it: a message box on Windows, Tk's own on a Mac, and on a Mac that cannot draw its window a line with the link in the log. Yes opens the download in the browser; when it has finished, close this Knowsis App and open the new one, which cannot start while this one holds its port. No does nothing until the next look. On a Mac the pop-up is a Tk sheet on the window, so while it is open the window's close button and Quit wait for the answer. The Companion from source never looks, because it updates with git. `KNOWSIS_APP_RELEASES` sets another releases page, as the workflow's checks do. Chrome may ask to let the Studio look for and connect to devices on the local network (its Local network access permission); allowing it lets the Studio reach the App. On Windows its console window says it is running, and closing that window stops it; on macOS a small window (Python's own Tk) says the same, and closing it or Quit stops the server and the App. With arguments it is `knowsis-companion`: `KnowsisApp.exe doctor`, or in a Mac's Terminal `"/Applications/Knowsis App.app/Contents/MacOS/Knowsis App" doctor`. It holds the speech-to-text extra and runs it on the processor: the NVIDIA libraries and the whisper.cpp builds are not inside it.

`.github/workflows/app.yml` builds both with PyInstaller from `scripts/knowsis_app.py` on every pull request that touches the Companion: the `.exe` on Windows, and the `.app` on GitHub's Apple silicon runner, packed with `hdiutil` into the `.dmg` beside a link to Applications. It checks that each serves and transcribes, and on macOS that the window is there with only the app menu, that the App opens the Studio in Chrome and not in Safari (the runner's default), that with no Chrome, Edge or Firefox it opens nothing and says why, that About shows the Companion's version, that its close button and Quit each stop the App and free the port, and, against a stand-in for the releases page with a newer release, that each asks to download it and that Yes opens the download. A pull request's run keeps the `.dmg` for a person with a Mac to try. To build the Mac App on a Mac, run the macOS job's `pyinstaller` line in this folder with `UV_PYTHON_PREFERENCE=only-managed`, so that uv's own Python, which has Tk, builds it; it makes `dist/Knowsis App.app`. Then its `plutil` and `codesign` lines give the App the Companion's version.

To publish a version, set it in `pyproject.toml` and `src/knowsis_companion/__init__.py`, merge, then push a tag of that name. The tag builds both downloads and makes one release with both files:

```sh
git tag app-v0.1.0 origin/main && git push origin app-v0.1.0
```

The release's text is `release-notes.md`, with each system's first-run steps. Neither download is signed with a paid certificate, so Windows and macOS each ask before it runs the first time. PyInstaller signs the Mac App ad hoc, without which Apple silicon would not run it at all, but notarizing it needs an Apple Developer ID (paid, the owner's account).

There is no Intel Mac download. GitHub has Intel macOS runners, but the locked onnxruntime 1.32 (faster-whisper's voice detector) and cryptography 51 (the ChatGPT sign-in's check) publish Mac builds for Apple silicon only, and onnxruntime has no source to build from. So neither the download nor the speech-to-text extra installs on an Intel Mac today. On Apple silicon, the locked onnxruntime and PyAV need macOS 14 or newer.

## Lecture from a link

`POST /transcribe` also takes a `link` (instead of `file` or `path`): an unlisted or public YouTube video, a Google Drive file, a direct media file, an HLS `.m3u8` stream or an MDCU E-Learning page. The Companion fetches the audio with [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense), then transcribes it like any file; `GET /transcribe/{id}` reports the download and the transcription as one progress bar, and answers `title` and `durationSec` once the link is read.

For a video that needs a sign-in, send `browser` (one of `cookieBrowsers` in `GET /capabilities`). yt-dlp reads that browser's own cookies inside the Companion. The Companion never sends them to the page, saves them or logs them, and every error shown to the person is the Companion's own sentence, never yt-dlp's text. MDCU E-Learning and Google Drive links resolve the way [docchula/el-player](https://github.com/docchula/el-player) (GPL-3.0) does.

## Sign in with ChatGPT

The Companion can sign a person in to their own ChatGPT account with OpenAI's flow for apps that run on a person's computer. `POST /chatgpt/sign-in` makes the Companion open OpenAI's page in the person's browser and answers `{"started": true}`, or `{"started": false}` with the reason when no browser opened or when a sign-in started in the last half minute is still open in the browser. The person agrees on OpenAI's page, and OpenAI sends the browser back to `http://127.0.0.1:8780/auth/callback` with a one-use code that the Companion exchanges (PKCE, no client secret and no API key). `GET /chatgpt` says whether someone is signed in, with which email and whether the sign-in includes ChatGPT plan usage, and `POST /chatgpt/sign-out` ends it. No endpoint answers a token or the address of OpenAI's page: that address carries the secret of the sign-in in flight, so only the browser gets it. This part only signs in and out; using the sign-in for AI arrives with the second part of issue #61.

The sign-in is kept in one file, `chatgpt.json`, in `~/.knowsis` (or the folder named by `KNOWSIS_HOME`). It holds this computer's id for OpenAI, the client id OpenAI issued, the account's email and the tokens. Tokens are never logged, never put in an address and never sent to Knowsis Studio.

- On macOS and Linux the file is readable by its owner only (`0600`).
- On Windows there are no such file modes. The file is protected by the access rules of the person's own profile folder and nothing else, so a `KNOWSIS_HOME` outside the profile (another drive, a shared folder) may be readable by other people who use the computer. Leave `KNOWSIS_HOME` unset unless you know who can read the folder.
- A file the Companion cannot read as its own (cut short, edited by hand) is not written over. It is renamed to `chatgpt.broken-<time>-<random>.json` beside it and the Companion starts signed out; that copy may still hold tokens, so delete it once you have signed in again.

To sign out, call `POST /chatgpt/sign-out` (`curl -X POST http://127.0.0.1:8780/chatgpt/sign-out`). The Companion removes the tokens from the file first, then asks OpenAI to revoke the sign-in, up to three times when OpenAI cannot be reached or answers a server error; `"revoked": false` in the answer means the tokens are gone from this computer but OpenAI did not confirm. When another Knowsis App holds the sign-in's file, sign-out waits up to 5 seconds (`SHORT_WAIT`), then answers 503 "in use by another Knowsis App" and changes nothing. To use another ChatGPT account, sign out first. Deleting `chatgpt.json` also signs this computer out, without telling OpenAI.

### AI on the person's ChatGPT plan

Two routes let Knowsis Studio use the sign-in for AI. The token stays in the Companion; the Studio never holds it.

- `POST /chatgpt/v1/responses` takes a request in OpenAI's Responses form and sends it to `https://api.openai.com/v1/responses` with the person's token. It always sends `store: false`, so nothing is kept at OpenAI, and it always asks OpenAI for a stream. A caller that sent `stream: true` gets OpenAI's events as they arrive; any other caller gets the finished response as JSON, or an error when the answer failed or was cut. An answer OpenAI ends as incomplete is a response too, as from OpenAI's API without a stream: `status` is `incomplete` and `incomplete_details.reason` says why (a length limit, a content filter). Fields OpenAI refuses on plan usage (`temperature`, `max_output_tokens`, `metadata`, `user` and the others in `chatgpt_api.UNSUPPORTED`) are left out. `input` must be a list, and system text goes in `instructions`; a request that breaks either, or that holds NaN, Infinity or a number too large for JSON (numbers must be finite), is refused with a 400, never rewritten. `tools` and the rest are passed on as sent, `programmatic_tool_calling` among them: OpenAI's pages say plan usage refuses it in the top-level `tools`, and its own error then comes back. A request over 64 MB (`BODY_LIMIT`) is a 413.
- A call may take 30 minutes in all (`DEADLINE`), and ten between two events. Past that, a caller without a stream gets a 504, and a stream ends in an `error` event with the code `stream_cut`, as when the connection to OpenAI breaks; a blank line comes before that event, so a parser sees it even after half a line. A caller that leaves closes the call to OpenAI at once, with a stream or without, and a call whose caller left before its token came is never sent. A caller without a stream waits for one event of at most 32 MB (`EVENT_LIMIT`); a larger one is a 502.
- `GET /chatgpt/v1/models` answers `{"models": [...]}`, the models OpenAI lists for the signed-in account. Knowsis Studio asks for it on each page load, so the Companion answers from the list OpenAI gave last for 10 minutes (`KEEP_MODELS`), in memory only. The kept list belongs to the account and to its sign-in's current token, named by the account's id and the time that token ends, never by a token. A sign-in, a sign-out or a renewal, by this Companion or another one on the same file, changes that, and the kept list is not used again. Sign-in and sign-out in this Companion also drop the kept list at once. An error is never kept. Nor is an empty list, nor a list that came back after the sign-in had changed.

When OpenAI answers 401, the Companion renews the token once and sends the call once more; a 401 to a token it renewed in the last minute is answered as it is. Errors come back with OpenAI's status and a plain sentence, as `{"detail": ..., "error": {"message", "type", "code", "param"}}`. Requests, answers and tokens are never logged.

Only a page of Knowsis may call these two routes: the request must name one of the Companion's allowed origins. A request that names no origin is refused here, unlike on the rest of the Companion, because these routes spend the person's plan. So a script on this computer, `pnpm lecture` among them, cannot use the ChatGPT sign-in yet. This rule stops other websites; it does not stop a program that runs as the same person, which could read `chatgpt.json` itself.

Two Companions that share the folder take turns on the file (`chatgpt.lock` beside it), so they never send the same refresh token twice. A model call waits up to 5 seconds for the other one, then answers 503 "in use by another Knowsis App". A renewal the file cannot take after its tries is lost, and the next renewal ends the sign-in: kept in memory, it would come back over another Companion's sign-out or sign-in.

The Companion uses OpenAI's official flow only, under Knowsis's own name. It never reads Codex's files or another app's sign-in ([ADR 0002](../docs/adr/0002-subscriptions-through-official-routes-only.md)).
