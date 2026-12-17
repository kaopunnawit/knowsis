"""The Companion's local API for Knowsis Studio: health, capabilities and transcription with progress.

It listens on 127.0.0.1 only and answers only Knowsis's own origins, so another website open in the same browser
cannot use it. Requests without an Origin header (curl, scripts on this computer) are allowed, and only they may name a
file on this computer. It answers only to this computer's own names, so a domain rebound to 127.0.0.1 cannot reach it.
In the Knowsis App it also serves the built Studio at its root, and that Studio, at the App's own address, is Knowsis too.
"""

from __future__ import annotations

import atexit
import contextlib
import gc
import html
import logging
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import BinaryIO, Callable

import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response, StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.staticfiles import StaticFiles

from . import __version__, chatgpt_api, hardware, knowsis_claude, sources
from .asr import BACKENDS, AsrOptions, Segment, resolve_backend, whisper_cpp_variants
from .chatgpt import ChatGPT, SignInError, Unavailable
from .mac_pdf import PdfError
from .models import DEFAULT_PROMPT
from .sources import BROWSERS, LABELS, NO_AUDIO, Fetcher, Source, SourceError

PORT = 8780
DEFAULT_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "https://knowsis.vercel.app",
    "https://kaopunnawit.github.io",
)

# (wav path, options, progress) -> (segments, backend used); replaced in tests.
Transcriber = Callable[[Path, AsrOptions, Callable[[float, str], None]], tuple[list[Segment], str]]


def default_transcriber(source: Path, opts: AsrOptions, progress: Callable[[float, str], None]) -> tuple[list[Segment], str]:
    from .asr import transcribe
    from .audio import extract_wav  # PyAV; imported here so health and capabilities work without it

    folder = folder_for(opts.stop or threading.Event(), "knowsis-companion-")
    try:
        wav = folder / "audio.wav"
        progress(0.0, "Extracting audio")
        try:
            extract_wav(source, wav)
        except ValueError as error:  # PyAV's own read errors are ValueErrors too
            raise SourceError(NO_AUDIO) from error
        return transcribe(wav, opts, progress)
    finally:
        done_with(folder)


@dataclass
class Job:
    status: str = "running"
    progress: float = 0.0
    message: str = "Waiting to start"
    segments: list[dict] = field(default_factory=list)
    backend: str = ""
    title: str | None = None  # a lecture fetched from a link: its name and length
    duration: float | None = None
    stop: threading.Event = field(default_factory=threading.Event)  # set when the Studio stops it
    early: bool = False  # a Stop for an id not started yet: the one upload that comes with that id never runs


class Stopped(Exception):
    """Raised at the next progress step of a job the Studio stopped, which ends its fetch or transcription."""


# A job's id: the Companion's own, or one the Studio chose so that its Stop reaches a job it has no answer for yet.
JOB_ID = re.compile(r"[A-Za-z0-9_-]{8,64}")
log = logging.getLogger("knowsis_companion")


def remove(folder: Path, waits: tuple[float, ...] = (0.2, 1, 3, 10)) -> None:
    """Deletes a job's folder and everything in it. yt-dlp's fragment downloader (HLS) keeps its part file open in a
    reference cycle when a download ends part-way, and Windows deletes no open file: a garbage collection closes it.
    A file something else still holds is tried again after each wait; one that stays is logged."""
    for wait in (*waits, None):
        gc.collect()
        try:
            shutil.rmtree(folder)
            return
        except FileNotFoundError:
            return
        except OSError as error:
            if wait is None:
                log.warning("The Companion could not remove %s: %s", folder, error)
                return
            time.sleep(wait)


# The folders of running transcriptions (an upload or download, and the audio taken from it), with each one's stop.
# Its end or the Companion's removes them (#436): whichever takes a folder out of here first, so either may come twice.
in_use: dict[Path, threading.Event] = {}


# The ChatGPT plan and Knowsis's Claude requests being answered for the Studio, from the request's arrival until its
# answer has been sent, and the PDFs being made. A model request can run for many minutes and the Studio never retries
# it or a PDF, so the Knowsis App updates only between them.
answering: set[object] = set()


def folder_for(stop: threading.Event, prefix: str) -> Path:
    folder = Path(tempfile.mkdtemp(prefix=prefix))
    in_use[folder] = stop
    return folder


def done_with(folder: Path) -> None:
    if in_use.pop(folder, None) is not None:
        remove(folder)


def end_transcriptions() -> None:
    """Stops the transcriptions still running and removes their folders: their threads are daemons, which end with the
    process before they could. Each folder is taken out before its transcription stops, so that thread never starts a
    removal the process then cuts short."""
    taken = []
    for folder in list(in_use):
        if (stop := in_use.pop(folder, None)) is not None:
            stop.set()  # so it lets go of its files, which Windows deletes only once closed
            taken.append(folder)
    for folder in taken:
        remove(folder, waits=(0.2, 1))  # a person who quits is waiting, and Windows ends a closed console's process in about 5 seconds


atexit.register(end_transcriptions)  # Quit, the Mac App's close button, Ctrl+C


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    end_transcriptions()  # kill and Ctrl+Break end the process right after the server's shutdown, with no exit


def console_closed(event: int) -> bool:
    """Windows calls this on a thread of its own when the console window closes (how the Knowsis App is quit there),
    or at sign-out or shut-down, and ends the process as soon as it returns, before Python's signal handler or exit."""
    if event in (2, 5, 6):  # CTRL_CLOSE_EVENT, CTRL_LOGOFF_EVENT, CTRL_SHUTDOWN_EVENT
        end_transcriptions()
    return False  # Python's own handler, then Windows, go on as before


def save(upload: BinaryIO, to: Path) -> None:
    with to.open("wb") as out:
        shutil.copyfileobj(upload, out)


def origins() -> list[str]:
    extra = [o.strip() for o in os.environ.get("KNOWSIS_ORIGINS", "").split(",") if o.strip()]
    return [*DEFAULT_ORIGINS, *extra]


def own_origins(port: int) -> list[str]:
    """The Companion's own address: the Studio it serves sends requests from there. Only the address it listens on, by
    number; another program could listen under "localhost" or [::1] on the same port."""
    return [f"http://127.0.0.1:{port}"]


class StudioFiles(StaticFiles):
    """The built Studio. Each file is asked for again on every load (no-cache, answered 304 while unchanged), so the web
    view never keeps a page of a Studio that an update has replaced."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


# The one page the browser lands on after OpenAI's sign-in. It repeats nothing from its own address.
PAGE = '<!doctype html><meta charset="utf-8"><title>Knowsis</title><body style="font:16px/1.5 system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1>Knowsis</h1><p>{}</p>'


class HideSignInCode(logging.Filter):
    """Keeps the one-use sign-in code out of the server's access log: the callback's address is logged without its query."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) > 2 and str(args[2]).startswith("/auth/callback"):
            record.args = (*args[:2], "/auth/callback", *args[3:])
        return True


HIDE_SIGN_IN_CODE = HideSignInCode()

# A lecture from a link spends this much of its progress on the download; the rest is transcription.
FETCH_SHARE = 0.2


def create_app(
    transcriber: Transcriber = default_transcriber,
    fetcher: Fetcher = sources.fetch,
    chatgpt: ChatGPT | None = None,
    port: int = PORT,
    studio: Path | None = None,
    pdf: Callable[[str, str], bytes] | None = None,
    site: httpx.AsyncClient | None = None,
) -> FastAPI:
    """`studio`: a built Studio's folder (pnpm build:app), served at the root; without one the root answers 404.
    `pdf(page, address)`: the PDF of a laid-out page, which the App's window on a Mac makes (mac_pdf.py); without it
    POST /pdf answers 404, and the Studio prints with the browser's own dialog.
    `site`: the client for knowsis.vercel.app, where Knowsis's Claude runs (knowsis_claude.py); replaced in tests."""
    # No /docs, /redoc or /openapi.json: FastAPI's own pages load scripts from a CDN, and a page at this address is trusted.
    app = FastAPI(title="Knowsis Companion", version=__version__, lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    # OpenAI sends the browser back to 127.0.0.1 by number, never to "localhost".
    signin = chatgpt or ChatGPT(f"http://127.0.0.1:{port}/auth/callback")
    logging.getLogger("uvicorn.access").addFilter(HIDE_SIGN_IN_CODE)
    allowed = [*origins(), *own_origins(port)]
    jobs: dict[str, Job] = {}
    # Starlette runs the middleware added last first, so this origin check wraps the CORS layer and also sees preflights.
    # Chrome asks before a public page (GitHub Pages, Vercel) reaches a server on this computer.
    app.add_middleware(CORSMiddleware, allow_origins=allowed, allow_methods=["GET", "POST"], allow_headers=["*"], allow_private_network=True)

    @app.middleware("http")
    async def only_knowsis(request: Request, call_next):
        origin = request.headers.get("origin")
        # The browser comes back from OpenAI's page to /auth/callback and may name that page's origin. The state of
        # the sign-in in flight guards the callback, so it answers whatever the origin.
        if origin and origin not in allowed and request.url.path != "/auth/callback":
            return JSONResponse({"detail": f"Origin {origin} may not use the Companion."}, status_code=403)
        return await call_next(request)

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]"])

    @app.get("/health")
    def health() -> dict:
        return {"ok": True, "name": "knowsis-companion", "version": __version__, "runMode": "Knowsis App"}

    @app.get("/capabilities")
    def capabilities() -> dict:
        ok, why = hardware.cuda_status()
        return {
            "gpus": list(hardware.gpu_names()),
            "cuda": {"ok": ok, "detail": why},
            "whisperCpp": whisper_cpp_variants(),
            "backends": list(BACKENDS),
            "auto": resolve_backend("auto"),
            "models": ["large-v3", "large-v3-turbo", "large-v3-q5_0", "medium"],
            "cookieBrowsers": list(BROWSERS),
        }

    def run(job: Job, source: Path | Source, opts: AsrOptions, cleanup: Path | None, browser: str | None = None) -> None:
        def progress(fraction: float, message: str, start: float = 0.0, share: float = 1.0) -> None:
            if job.stop.is_set():
                raise Stopped
            job.progress, job.message = max(0.0, min(1.0, start + fraction * share)), message

        try:
            if job.stop.is_set():  # stopped while its upload was copied: it never runs
                raise Stopped
            start, share = 0.0, 1.0
            if isinstance(source, Source):
                progress(0.0, f"Opening {LABELS[source.kind]}")
                try:
                    got = fetcher(source, browser, cleanup, lambda f, m: progress(f, m, 0.0, FETCH_SHARE))
                except Exception as error:  # yt-dlp's words and the person's sign-in stay inside; the screen gets ours
                    raise SourceError(sources.explain(error, browser)) from None
                job.title, job.duration = source.title or got.title, got.duration
                source, start, share = got.path, FETCH_SHARE, 1 - FETCH_SHARE
            segments, backend = transcriber(source, opts, lambda f, m: progress(f, m, start, share))
            if job.stop.is_set():
                raise Stopped
            job.segments = [{"start": s.start, "end": s.end, "text": s.text} for s in segments]
            job.backend, job.progress, ended = backend, 1.0, ("done", "Done")
        except Exception as error:  # reported to the screen, never raised into the server; after a Stop, any end is the stop's
            ended = ("stopped", "Stopped by you.") if job.stop.is_set() else ("error", str(error) or error.__class__.__name__)
        # Here, once no traceback holds the downloader's files, and before the job says it ended, so an end leaves nothing.
        if cleanup:
            done_with(cleanup)
        job.status, job.message = ended

    @app.post("/transcribe")
    async def start(
        request: Request,
        file: UploadFile | None = File(None),
        path: str | None = Form(None),
        link: str | None = Form(None),
        browser: str | None = Form(None),
        backend: str = Form("auto"),
        model: str = Form("large-v3"),
        language: str = Form("th"),
        prompt: str = Form(DEFAULT_PROMPT),
        id: str | None = Form(None),
    ) -> dict:
        if id is not None and not JOB_ID.fullmatch(id):
            raise HTTPException(400, "A transcription id is 8 to 64 letters, digits, - or _.")
        if backend not in BACKENDS:
            raise HTTPException(400, f"Unknown backend {backend}.")
        if browser and browser not in BROWSERS:
            raise HTTPException(400, f"Unknown browser {browser}.")
        job, cleanup = Job(), None
        if file is not None:
            cleanup = folder_for(job.stop, "knowsis-upload-")
            source = cleanup / Path(file.filename or "lecture").name
        elif path:
            if request.headers.get("origin"):
                raise HTTPException(403, "A web page may not name a file on this computer. Send the file itself.")
            source = Path(path).expanduser()
            if not source.is_file():
                raise HTTPException(400, f"No file at {source}.")
        elif link and link.strip():
            try:
                source = sources.classify(link)
            except SourceError as error:
                raise HTTPException(400, str(error)) from None
            cleanup = folder_for(job.stop, "knowsis-link-")
        else:
            raise HTTPException(400, "Send a file, a path or a link.")
        job_id = id or uuid.uuid4().hex[:12]
        if (known := jobs.setdefault(job_id, job)) is not job:
            if cleanup:
                done_with(cleanup)
            if known.early:  # the Studio stopped it before it came, so it never runs, and its id is now taken
                known.early = False
                return {"id": job_id}
            raise HTTPException(409, "That transcription id is already in use.")
        if file is not None:
            try:  # in a thread, so a Stop that comes while the upload is copied is answered, and the job then never runs
                await run_in_threadpool(save, file.file, source)
            except BaseException:
                del jobs[job_id]
                done_with(cleanup)
                raise
        opts = AsrOptions(backend=backend, model=model, language=language, prompt=prompt, stop=job.stop)
        threading.Thread(target=run, args=(job, source, opts, cleanup, browser), daemon=True).start()
        return {"id": job_id}

    @app.get("/transcribe/{job_id}")
    def status(job_id: str) -> dict:
        job = jobs.get(job_id)
        if not job:
            raise HTTPException(404, "No such transcription.")
        return {"status": job.status, "progress": job.progress, "message": job.message, "backend": job.backend, "segments": job.segments, "title": job.title, "durationSec": job.duration}

    @app.post("/transcribe/{job_id}/stop")
    def stop(job_id: str) -> dict:
        """Stops a fetch or transcription at its next step. One that already ended stays as it ended. A stop for an id
        not started yet is kept, so a transcription stopped while its upload was on the way never runs."""
        if not JOB_ID.fullmatch(job_id):
            raise HTTPException(404, "No such transcription.")
        job = jobs.setdefault(job_id, Job(status="stopped", message="Stopped by you.", early=True))
        job.stop.set()
        return {"status": job.status}

    @app.get("/chatgpt")
    def chatgpt_status() -> dict:
        return signin.status()

    @app.exception_handler(Unavailable)
    async def for_now(request: Request, error: Unavailable) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=503)

    @app.post("/chatgpt/sign-in")
    def chatgpt_sign_in() -> dict:
        # The Companion opens OpenAI's page itself. The page's address is never answered: a website or program that
        # read it could finish the sign-in with an account of its own.
        try:
            if signin.begin():
                return {"started": True}
        except SignInError as error:  # one is already open in the browser
            return {"started": False, "detail": str(error)}
        return {"started": False, "detail": "The Companion could not open a browser on this computer."}

    @app.get("/auth/callback")
    def chatgpt_callback(request: Request) -> HTMLResponse:
        # A website can send the browser here, so nothing happens without the state of a sign-in started from Knowsis.
        try:
            who = signin.finish(request.query_params)
            plan = "" if who["planUsage"] else " This sign-in does not include ChatGPT plan usage, so Knowsis cannot use it for AI yet."
            status, said = 200, f"Signed in as {html.escape(who['email'] or 'your ChatGPT account')}.{plan} You can close this tab and go back to Knowsis."
        except (SignInError, Unavailable) as error:
            status, said = (400 if isinstance(error, SignInError) else 502), html.escape(str(error))
        return HTMLResponse(PAGE.format(said), status, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})

    @app.post("/chatgpt/sign-out")
    def chatgpt_sign_out() -> dict:
        return {"signedIn": False, "revoked": signin.sign_out()}

    async def from_knowsis(request: Request) -> None:
        # The routes below spend a ChatGPT plan or Knowsis's Claude, so they answer only a page of Knowsis. A request that
        # names no origin (a program on this computer, or an image or a link on any page) is refused here, unlike on
        # the rest of the Companion, unless the browser says it comes from a page at this same address: a browser
        # names no origin on a GET to a page's own address, and Sec-Fetch-Site is a header no page can set. The Host
        # check above keeps a rebound domain's pages out. This check and these routes are async: they never wait in
        # the thread pool that /health and the other routes need.
        origin = request.headers.get("origin")
        same_page = origin is None and request.headers.get("sec-fetch-site") == "same-origin"
        if origin not in allowed and not same_page:
            raise chatgpt_api.Refused(403, "Only Knowsis Studio may use the Companion for AI.")

    @app.exception_handler(chatgpt_api.Refused)
    async def refused(request: Request, error: chatgpt_api.Refused) -> JSONResponse:
        return JSONResponse(error.body(), status_code=error.status)

    @app.post("/chatgpt/v1/responses", dependencies=[Depends(from_knowsis)])
    async def chatgpt_responses(request: Request):
        this = object()
        answering.add(this)
        try:
            answer = await chatgpt_api.responses(signin, request)
        except BaseException:
            answering.discard(this)
            raise
        if isinstance(answer, dict):
            answering.discard(this)
            return answer

        async def sent():
            try:
                async for chunk in answer:
                    yield chunk
            finally:
                answering.discard(this)

        return StreamingResponse(sent(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    @app.get("/chatgpt/v1/models", dependencies=[Depends(from_knowsis)])
    async def chatgpt_models(request: Request) -> dict:
        return await chatgpt_api.models(signin, request)

    claude = site or httpx.AsyncClient(base_url=knowsis_claude.SITE, timeout=knowsis_claude.WAIT)

    @app.get("/api/hosted", dependencies=[Depends(from_knowsis)])
    async def hosted(request: Request):
        return await knowsis_claude.pass_on(claude, request, "/api/hosted", answering)

    @app.post("/api/anthropic/messages", dependencies=[Depends(from_knowsis)])
    async def claude_messages(request: Request):
        return await knowsis_claude.pass_on(claude, request, "/api/anthropic/messages", answering)

    @app.post("/pdf")
    async def page_pdf(request: Request) -> Response:
        # Only the Studio this App serves: the App loads the page in a web view of its own (scripts off, storage its
        # own), and a page elsewhere has no reason to have it do that.
        if request.headers.get("origin") not in own_origins(port):
            raise HTTPException(403, "Only the Knowsis Studio that this App serves may make a PDF here.")
        if pdf is None:  # registered all the same: the Studio mounted at / would answer a POST with 405
            raise HTTPException(404, "This Knowsis App makes no PDF: the browser's print dialog does.")
        page, this = (await request.body()).decode("utf-8", "replace"), object()
        answering.add(this)
        try:
            made = await run_in_threadpool(pdf, page, f"http://127.0.0.1:{port}/")
        except Exception as error:  # the maker's own sentence, or one for what it did not expect
            log.warning("No PDF was made: %r", error)
            raise HTTPException(500, str(error) if isinstance(error, PdfError) else "The Knowsis App could not make the PDF. Try again.") from None
        finally:
            answering.discard(this)
        return Response(made, media_type="application/pdf", headers={"Cache-Control": "no-store"})

    if studio is not None:
        # Last, so every route above answers first. StaticFiles answers no path that leads out of the folder.
        app.mount("/", StudioFiles(directory=studio, html=True), name="studio")
    return app


CONSOLE_HANDLER = None


def end_with_the_console() -> None:
    """On Windows: closing the console window, signing out or shutting down end the transcriptions first. Once: the
    App's window and the browser fallback after it both ask, and a second callback would free the first while Windows
    still holds it."""
    global CONSOLE_HANDLER  # kept for as long as the process lives, since Windows may call it until the end
    if sys.platform == "win32" and CONSOLE_HANDLER is None:
        import ctypes
        from ctypes import wintypes

        CONSOLE_HANDLER = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.DWORD)(console_closed)
        ctypes.windll.kernel32.SetConsoleCtrlHandler(CONSOLE_HANDLER, True)


def server(port: int = PORT, studio: Path | None = None, pdf: Callable[[str, str], bytes] | None = None):
    """What `serve` runs, as a uvicorn Server: the Knowsis App runs it on a thread beside its window, and setting its
    `should_exit` stops it. uvicorn listens for signals only on the main thread, so it leaves them alone. On Windows a
    console the App started from, or one left open, still ends the transcriptions when it closes."""
    import uvicorn

    end_with_the_console()
    app = create_app(port=port, studio=studio, pdf=pdf)
    return uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="info"))


def serve(host: str = "127.0.0.1", port: int = PORT, studio: Path | None = None) -> None:
    import uvicorn

    if host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("The Companion only listens on this computer (127.0.0.1).")
    end_with_the_console()
    uvicorn.run(create_app(port=port, studio=studio), host=host, port=port, log_level="info")
