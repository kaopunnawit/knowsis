"""The Companion's local API, with a stand-in transcriber so no model runs."""

import ctypes
import gc
import logging
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import weakref
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from knowsis_companion import server
from knowsis_companion.asr import AsrOptions, Segment
from knowsis_companion.server import create_app, default_transcriber
from knowsis_companion.sources import BROWSERS, NO_AUDIO, Fetched, SourceError

KNOWSIS = "https://kaopunnawit.github.io"


def fake_transcriber(source: Path, opts, progress):
    progress(0.5, "Transcribing")
    return [Segment(0.0, 4.5, "สวัสดีครับ"), Segment(905.0, 912.0, "hypercalcemia")], f"fake:{source.suffix}"


def client():
    return TestClient(create_app(fake_transcriber), base_url="http://127.0.0.1:8780")


def test_health_and_capabilities_answer():
    c = client()
    assert c.get("/health").json() == {"ok": True, "name": "knowsis-companion", "version": c.get("/health").json()["version"], "runMode": "Knowsis App"}
    caps = c.get("/capabilities").json()
    assert {"gpus", "backends", "auto", "whisperCpp", "models"} <= caps.keys()
    assert caps["cookieBrowsers"] == list(BROWSERS)


def test_runs_on_another_thread_and_stops_when_asked_which_frees_its_port(monkeypatch, tmp_path):
    # The Knowsis App on macOS keeps its window on the main thread and the server on another one.
    monkeypatch.setenv("KNOWSIS_HOME", str(tmp_path))
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    companion = server.server(port=port)
    serving = threading.Thread(target=companion.run, daemon=True)
    serving.start()
    for _ in range(200):
        if companion.started:
            break
        time.sleep(0.05)
    assert httpx.get(f"http://127.0.0.1:{port}/health", trust_env=False).json()["runMode"] == "Knowsis App"
    companion.should_exit = True
    serving.join(timeout=10)
    assert not serving.is_alive()
    with pytest.raises(httpx.ConnectError):
        httpx.get(f"http://127.0.0.1:{port}/health", trust_env=False, timeout=5)


def test_answers_knowsis_origins_and_refuses_others():
    c = client()
    ok = c.get("/health", headers={"Origin": KNOWSIS})
    assert ok.status_code == 200 and ok.headers["access-control-allow-origin"] == KNOWSIS
    assert c.get("/health", headers={"Origin": "https://knowsis.vercel.app"}).status_code == 200
    assert c.get("/health", headers={"Origin": "https://evil.example"}).status_code == 403


def test_answers_only_this_computer_s_own_names_so_a_rebound_domain_cannot_reach_it():
    c = client()
    assert c.get("/health", headers={"Host": "localhost:8780"}).status_code == 200
    assert c.get("/health", headers={"Host": "[::1]:8780"}).status_code == 200
    assert c.get("/health", headers={"Host": "rebound.example:8780"}).status_code == 400


def test_the_studio_at_the_app_s_own_address_is_knowsis_and_a_page_at_another_port_is_not():
    c = client()
    assert c.get("/health", headers={"Origin": "http://127.0.0.1:8780"}).status_code == 200
    # Not another port, and not another name for this computer: the App listens on 127.0.0.1 only, so another program
    # could be the one answering at localhost or [::1].
    for other in ("http://127.0.0.1:3000", "http://localhost:8780", "http://[::1]:8780", "http://localhost:8781", "http://127.0.0.1"):
        assert c.get("/health", headers={"Origin": other}).status_code == 403
    # The Studio sends the file itself, so it names no file on this computer either.
    assert c.post("/transcribe", data={"path": __file__}, headers={"Origin": "http://127.0.0.1:8780"}).status_code == 403


@pytest.fixture
def studio(tmp_path):
    built = tmp_path / "dist-app"
    (built / "assets").mkdir(parents=True)
    (built / "index.html").write_text("<!doctype html><title>Knowsis Studio</title>")
    (built / "assets" / "index-abc123.js").write_text("console.log('studio')")
    (tmp_path / "secret.txt").write_text("not the Studio's")
    (built / "assets" / "linked.txt").symlink_to(tmp_path / "secret.txt")
    return built


def test_serves_the_built_studio_at_its_root_beside_the_api(studio):
    c = TestClient(create_app(fake_transcriber, studio=studio), base_url="http://127.0.0.1:8780")
    page = c.get("/")
    assert page.status_code == 200 and "<title>Knowsis Studio</title>" in page.text and page.headers["content-type"].startswith("text/html")
    script = c.get("/assets/index-abc123.js")
    assert script.text == "console.log('studio')" and script.headers["cache-control"] == "no-cache"
    assert c.get("/assets/index-abc123.js", headers={"If-None-Match": script.headers["etag"]}).status_code == 304
    assert c.get("/health").json()["runMode"] == "Knowsis App"
    assert c.get("/transcribe/nothing-here").status_code == 404 and c.get("/transcribe/nothing-here").json() == {"detail": "No such transcription."}
    job = c.post("/transcribe", files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": "http://127.0.0.1:8780"})
    assert job.status_code == 200 and "id" in job.json()
    assert c.get("/missing.js").status_code == 404
    # Nothing outside the folder: not by dots, escaped or not, and not by a link inside it that leads out.
    for path in ("/../secret.txt", "/%2e%2e/secret.txt", "/assets/%2e%2e/%2e%2e/secret.txt", "/assets/linked.txt", "//etc/passwd"):
        answer = c.get(path)
        assert answer.status_code == 404 and "not the Studio's" not in answer.text and "root:" not in answer.text
    # Another website still may not use it, and a rebound domain still cannot reach it.
    assert c.get("/", headers={"Origin": "https://evil.example"}).status_code == 403
    assert c.get("/", headers={"Host": "rebound.example:8780"}).status_code == 400


def test_the_studio_the_app_serves_has_the_app_make_a_pdf_of_a_page_and_no_other_page_may(studio):
    made = []

    def pdf(page, address):
        made.append((page, address))
        if "unreadable" in page:
            raise server.PdfError("The page did not finish loading, so no PDF was made. Try again.")
        if "broken" in page:
            raise OSError("a disk full of other things")
        return b"%PDF-1.7 the page"

    c = TestClient(create_app(fake_transcriber, studio=studio, pdf=pdf), base_url="http://127.0.0.1:8780")
    own = {"Origin": "http://127.0.0.1:8780", "Content-Type": "text/html"}
    answer = c.post("/pdf", content="<!doctype html><p>ก the page", headers=own)
    assert answer.status_code == 200 and answer.content == b"%PDF-1.7 the page" and answer.headers["content-type"] == "application/pdf"
    assert made == [("<!doctype html><p>ก the page", "http://127.0.0.1:8780/")]
    # The website, another website, a page at another port and a program that names no origin may not.
    for headers in ({"Origin": "https://knowsis.vercel.app"}, {"Origin": "https://evil.example"}, {"Origin": "http://127.0.0.1:3000"}, {}):
        assert c.post("/pdf", content="<p>x", headers=headers).status_code == 403
    assert len(made) == 1
    assert c.post("/pdf", content="<p>unreadable", headers=own).json() == {"detail": "The page did not finish loading, so no PDF was made. Try again."}
    broken = c.post("/pdf", content="<p>broken", headers=own)
    assert broken.status_code == 500 and "disk" not in broken.text
    # Without a maker (Windows, or the Companion serving a browser), the Studio prints with the browser's dialog, which
    # it does on a 404 only: with the Studio mounted at / and no route, a POST would answer 405.
    for maker_less in (create_app(fake_transcriber, studio=studio), create_app(fake_transcriber)):
        assert TestClient(maker_less, base_url="http://127.0.0.1:8780").post("/pdf", content="<p>x", headers=own).status_code == 404


def test_a_pdf_being_made_counts_as_work_for_the_studio_until_it_is_made_or_refused(studio):
    # The Knowsis App updates itself only while it does no work for the Studio (knowsis_app.busy), and the Studio never
    # asks for a PDF again: an update would end the App with the PDF.
    seen = []

    def pdf(page, address):
        seen.append(len(server.answering))
        if "refused" in page:
            raise server.PdfError("The page did not finish loading, so no PDF was made. Try again.")
        return b"%PDF-1.7"

    c = TestClient(create_app(fake_transcriber, studio=studio, pdf=pdf), base_url="http://127.0.0.1:8780")
    for page in ("<p>made", "<p>refused"):
        c.post("/pdf", content=page, headers={"Origin": "http://127.0.0.1:8780", "Content-Type": "text/html"})
        assert not server.answering
    assert seen == [1, 1]


@pytest.mark.parametrize(
    "css, size",
    [
        ("@page { size: A4; margin: 0 }", (595.3, 841.9)),
        ("@page {\n  size: A4;\n  margin: 12mm 12mm 13mm;\n  @bottom-left { content: 'x' }\n}", (595.3, 841.9)),
        ("@page { size: A4 landscape; }", (841.9, 595.3)),
        ("@page { size: 1280px 720px; margin: 0; }", (960.0, 540.0)),
        ("@page { margin: 16mm }", (595.3, 841.9)),
        ("body { size: 10px 10px }", (595.3, 841.9)),
    ],
)
def test_a_pdf_has_the_paper_its_page_s_own_page_rule_names(css, size):
    from knowsis_companion.mac_pdf import page_size

    assert tuple(round(n, 1) for n in page_size(f"<style>{css}</style><p>x")) == size


def test_without_a_built_studio_the_root_answers_nothing_as_before():
    assert client().get("/").status_code == 404


def test_the_app_serves_no_page_of_its_own_beside_the_studio(studio):
    # FastAPI's /docs and /redoc load scripts from a CDN; a page at the App's address may spend the plan and read the Studio's keys.
    for c in (client(), TestClient(create_app(fake_transcriber, studio=studio), base_url="http://127.0.0.1:8780")):
        for path in ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"):
            assert c.get(path).status_code == 404


def test_takes_a_file_path_only_from_this_computer_not_from_a_web_page():
    c = client()
    assert c.post("/transcribe", data={"path": __file__}, headers={"Origin": KNOWSIS}).status_code == 403
    assert c.post("/transcribe", data={"path": __file__}).status_code == 200


def test_tells_chrome_a_public_page_may_reach_it():
    r = client().options(
        "/health",
        headers={"Origin": KNOWSIS, "Access-Control-Request-Method": "GET", "Access-Control-Request-Private-Network": "true"},
    )
    assert r.status_code == 200
    assert r.headers.get("access-control-allow-private-network") == "true"


def test_transcribes_an_upload_with_progress_into_lecture_format_segments():
    c = client()
    job = c.post("/transcribe", files={"file": ("lecture.mp4", b"not really a video", "video/mp4")}, headers={"Origin": KNOWSIS}).json()
    for _ in range(50):
        status = c.get(f"/transcribe/{job['id']}").json()
        if status["status"] != "running":
            break
        time.sleep(0.02)
    assert status["status"] == "done"
    assert status["progress"] == 1.0
    assert status["backend"] == "fake:.mp4"
    assert status["segments"] == [{"start": 0.0, "end": 4.5, "text": "สวัสดีครับ"}, {"start": 905.0, "end": 912.0, "text": "hypercalcemia"}]


def test_rejects_a_missing_path_and_an_unknown_backend():
    c = client()
    assert c.post("/transcribe", data={"path": "/no/such/file.mp4"}).status_code == 400
    assert c.post("/transcribe", data={"path": __file__, "backend": "magic"}).status_code == 400


ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456"


def lecture_client(fetcher):
    return TestClient(create_app(fake_transcriber, fetcher), base_url="http://127.0.0.1:8780")


def finished(c, job_id):
    for _ in range(100):
        status = c.get(f"/transcribe/{job_id}").json()
        if status["status"] != "running":
            return status
        time.sleep(0.02)
    raise AssertionError("the job never finished")


@pytest.mark.parametrize(
    ("link", "kind", "url", "title"),
    [
        ("https://youtu.be/dQw4w9WgXcQ", "youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "NS I"),
        (f"https://drive.google.com/file/d/{ID}/view?usp=sharing", "drive", f"https://drive.google.com/file/d/{ID}/view", "NS I"),
        ("https://x.md.chula.ac.th/aculearn-idm/v7/index.html?author=Dr+A&modulename=NS_01", "mdcu", "https://cdn.md.chula.ac.th/content/Dr%20A/NS_01/media/2.mp4", "NS_01"),
        ("https://cdn.example.org/lecture.mp4", "file", "https://cdn.example.org/lecture.mp4", "NS I"),
        ("https://cdn.example.org/live/master.m3u8", "hls", "https://cdn.example.org/live/master.m3u8", "NS I"),
    ],
)
def test_each_kind_of_link_is_fetched_then_transcribed_with_its_own_progress(link, kind, url, title):
    release, opened = threading.Event(), []

    def fetcher(source, browser, folder, progress):
        opened.append((source.kind, source.url, browser, folder))
        progress(0.5, "Downloading: 50%")
        release.wait(5)
        media = folder / "abc.m4a"
        media.write_bytes(b"audio")
        return Fetched(media, "NS I", 90.5)

    c = lecture_client(fetcher)
    job = c.post("/transcribe", data={"link": link, "browser": "firefox"}, headers={"Origin": KNOWSIS}).json()
    for _ in range(100):
        midway = c.get(f"/transcribe/{job['id']}").json()
        if midway["message"] == "Downloading: 50%":
            break
        time.sleep(0.02)
    assert midway["status"] == "running" and midway["progress"] == pytest.approx(0.1)
    release.set()
    done = finished(c, job["id"])
    assert (opened[0][:3]) == (kind, url, "firefox")
    assert done["status"] == "done" and done["progress"] == 1.0
    assert done["backend"] == "fake:.m4a"
    assert (done["title"], done["durationSec"]) == (title, 90.5)
    assert [s["text"] for s in done["segments"]] == ["สวัสดีครับ", "hypercalcemia"]
    for _ in range(50):
        if not opened[0][3].exists():
            break
        time.sleep(0.02)
    assert not opened[0][3].exists()


def test_a_lecture_from_a_link_starts_without_a_browser_and_hands_the_fetcher_none():
    seen = []

    def fetcher(source, browser, folder, progress):
        seen.append(browser)
        return Fetched(folder / "a.m4a", None, None)

    c = lecture_client(fetcher)
    done = finished(c, c.post("/transcribe", data={"link": "https://cdn.example.org/a.mp4"}).json()["id"])
    assert seen == [None] and done["status"] == "done" and done["title"] is None and done["durationSec"] is None


@pytest.mark.parametrize(
    ("data", "message"),
    [
        ({"link": "lecture.mp4"}, "Paste a link that starts with http:// or https://."),
        ({"link": "https://www.youtube.com/@channel"}, "That YouTube link is not a single video. Open the video itself and copy its link."),
        ({"link": "https://cdn.example.org/a.mp4", "browser": "netscape"}, "Unknown browser netscape."),
        ({}, "Send a file, a path or a link."),
    ],
)
def test_a_link_that_cannot_be_started_is_refused_in_plain_words(data, message):
    r = lecture_client(lambda *a: pytest.fail("nothing to fetch")).post("/transcribe", data=data)
    assert (r.status_code, r.json()["detail"]) == (400, message)


def test_a_link_the_fetcher_cannot_read_ends_the_job_with_our_words_and_none_of_the_sign_in(caplog, capsys):
    secret = "SID=s3cret-session"

    def fetcher(source, browser, folder, progress):
        raise RuntimeError(f"ERROR: [youtube] abc: Private video. Cookie: {secret} {Path(folder)}")

    caplog.set_level(logging.DEBUG)
    c = lecture_client(fetcher)
    done = finished(c, c.post("/transcribe", data={"link": "https://youtu.be/dQw4w9WgXcQ", "browser": "chrome"}).json()["id"])
    assert done["status"] == "error"
    assert done["message"] == "That video is private. If your own account can watch it, choose the browser you are signed in with and try again."
    out = capsys.readouterr()
    assert secret not in str(done) + out.out + out.err + caplog.text


def test_a_fetched_file_with_no_readable_audio_gets_a_plain_message(tmp_path):
    page = tmp_path / "lecture.mp4"
    page.write_text("<html>Sign in</html>")
    with pytest.raises(SourceError) as error:
        default_transcriber(page, AsrOptions(backend="auto", model="large-v3", language="th", prompt=""), lambda f, m: None)
    assert str(error.value) == NO_AUDIO


def stop(c, job_id):
    return c.post(f"/transcribe/{job_id}/stop", headers={"Origin": KNOWSIS})


def test_a_transcription_the_studio_stops_ends_at_its_next_step_and_says_so():
    steps, started = [], threading.Event()

    def slow(source, opts, progress):
        for second in range(250):
            progress(second / 250, f"Transcribed {second} s")
            steps.append(second)
            started.set()
            time.sleep(0.02)
        return [Segment(0.0, 1.0, "never")], "fake"

    c = TestClient(create_app(slow), base_url="http://127.0.0.1:8780")
    job = c.post("/transcribe", files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS}).json()
    assert started.wait(5)
    assert stop(c, job["id"]).status_code == 200
    done = finished(c, job["id"])
    assert (done["status"], done["message"], done["segments"]) == ("stopped", "Stopped by you.", [])
    ran = len(steps)
    time.sleep(0.1)
    assert len(steps) == ran < 250


def test_a_fetch_the_studio_stops_ends_before_any_transcription_and_leaves_no_file():
    folders, transcribed, started = [], [], threading.Event()

    def fetcher(source, browser, folder, progress):
        folders.append(folder)
        (folder / "part.m4a").write_bytes(b"audio")
        for n in range(250):
            progress(n / 250, f"Downloading: {n}%")
            started.set()
            time.sleep(0.02)
        return Fetched(folder / "part.m4a", "NS I", 90.5)

    def transcriber(source, opts, progress):
        transcribed.append(source)
        return [], "fake"

    c = TestClient(create_app(transcriber, fetcher), base_url="http://127.0.0.1:8780")
    job = c.post("/transcribe", data={"link": "https://cdn.example.org/lecture.mp4"}, headers={"Origin": KNOWSIS}).json()
    assert started.wait(5)
    assert stop(c, job["id"]).status_code == 200
    assert finished(c, job["id"])["status"] == "stopped"
    assert transcribed == []
    for _ in range(50):
        if not folders[0].exists():
            break
        time.sleep(0.02)
    assert not folders[0].exists()


def test_stopping_a_malformed_id_is_refused_and_a_transcription_that_ended_stays_as_it_ended():
    c = client()
    assert stop(c, "nope").status_code == 404
    job = c.post("/transcribe", files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS}).json()
    assert finished(c, job["id"])["status"] == "done"
    assert stop(c, job["id"]).status_code == 200
    assert c.get(f"/transcribe/{job['id']}").json()["status"] == "done"


CHOSEN = "0f8e2c4a-6b1d-4e7f-9a3c-5d2b1e0f4a6c"  # as the Studio's crypto.randomUUID() names one


def test_the_studio_names_its_transcription_and_an_id_in_use_or_malformed_is_refused():
    c = client()
    started = c.post("/transcribe", data={"id": CHOSEN}, files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS})
    assert started.json() == {"id": CHOSEN}
    assert finished(c, CHOSEN)["status"] == "done"
    again = c.post("/transcribe", data={"id": CHOSEN}, files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS})
    assert again.status_code == 409
    assert c.post("/transcribe", data={"id": "a b"}, files={"file": ("lecture.mp4", b"x", "video/mp4")}).status_code == 400


def test_a_transcription_the_studio_stops_before_it_has_started_never_runs_and_leaves_no_file(monkeypatch, tmp_path):
    # The Studio's Stop can land while its upload is still on the way, before the Companion has answered with an id.
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    ran = []

    def transcriber(source, opts, progress):
        ran.append(source)
        return [Segment(0.0, 1.0, "never")], "fake"

    c = TestClient(create_app(transcriber), base_url="http://127.0.0.1:8780")
    assert stop(c, CHOSEN).json() == {"status": "stopped"}
    started = c.post("/transcribe", data={"id": CHOSEN}, files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS})
    assert started.json() == {"id": CHOSEN}
    done = finished(c, CHOSEN)
    assert (done["status"], done["message"], done["segments"]) == ("stopped", "Stopped by you.", [])
    time.sleep(0.1)
    assert ran == [] and list(tmp_path.iterdir()) == []


def test_an_id_the_companion_has_is_refused_unless_only_its_stop_came_before_it():
    started = threading.Event()

    def slow(source, opts, progress):
        for second in range(250):
            progress(second / 250, f"Transcribed {second} s")
            started.set()
            time.sleep(0.02)
        return [], "fake"

    c = TestClient(create_app(slow), base_url="http://127.0.0.1:8780")
    upload = {"files": {"file": ("lecture.mp4", b"x", "video/mp4")}, "headers": {"Origin": KNOWSIS}}
    assert c.post("/transcribe", data={"id": CHOSEN}, **upload).json() == {"id": CHOSEN}
    assert started.wait(5)
    stop(c, CHOSEN)
    assert finished(c, CHOSEN)["status"] == "stopped"
    # A transcription that ran and was stopped keeps its id: the same id again is refused, not taken as one never run.
    assert c.post("/transcribe", data={"id": CHOSEN}, **upload).status_code == 409

    # A Stop that came before its upload takes that one upload, which never runs; any upload after it is refused.
    early = "early-0f8e2c4a-6b1d-4e7f"
    stop(c, early)
    assert c.post("/transcribe", data={"id": early}, **upload).json() == {"id": early}
    assert c.post("/transcribe", data={"id": early}, **upload).status_code == 409


def test_a_stop_that_comes_while_the_companion_copies_the_upload_is_answered_and_the_transcription_never_runs(monkeypatch, tmp_path):
    # The end of an upload: the Companion has the whole file and copies it out of the request when the Stop comes.
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    ran, answered, in_time = [], [], []

    def transcriber(source, opts, progress):
        ran.append(source)
        return [Segment(0.0, 1.0, "never")], "fake"

    with TestClient(create_app(transcriber), base_url="http://127.0.0.1:8780") as c:
        copy = server.shutil.copyfileobj
        # The Stop is sent from another thread mid-copy, to the same server: it must be answered before the copy ends.
        sent = threading.Thread(target=lambda: answered.append(stop(c, CHOSEN).status_code), daemon=True)

        def copying(source, out, *args):
            sent.start()
            sent.join(2)
            in_time.append(not sent.is_alive())
            copy(source, out, *args)

        monkeypatch.setattr(server.shutil, "copyfileobj", copying)
        upload = c.post("/transcribe", data={"id": CHOSEN}, files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS})
        sent.join(5)
        assert upload.json() == {"id": CHOSEN}
        assert (in_time, answered) == ([True], [200])
        done = finished(c, CHOSEN)
        assert (done["status"], done["message"], done["segments"]) == ("stopped", "Stopped by you.", [])
        time.sleep(0.1)
        assert ran == [] and list(tmp_path.iterdir()) == []


def test_a_transcriber_whose_program_the_stop_ended_says_stopped_not_failed():
    seen = []

    def whisper_cpp(source, opts, progress):
        progress(0.1, "whisper.cpp 10%")
        seen.append(opts.stop)
        assert opts.stop.wait(5)  # the program is killed when the Stop arrives, so its run fails
        raise RuntimeError("whisper.cpp failed:\n")

    c = TestClient(create_app(whisper_cpp), base_url="http://127.0.0.1:8780")
    job = c.post("/transcribe", files={"file": ("lecture.mp4", b"x", "video/mp4")}, headers={"Origin": KNOWSIS}).json()
    for _ in range(100):
        if seen:
            break
        time.sleep(0.02)
    assert stop(c, job["id"]).status_code == 200
    done = finished(c, job["id"])
    assert (done["status"], done["message"]) == ("stopped", "Stopped by you.")


@pytest.fixture
def no_automatic_collection():
    # Objects that live through a long download are collected rarely in an idle Companion: minutes, not milliseconds.
    gc.disable()
    yield
    gc.enable()


def test_a_download_stopped_part_way_leaves_no_file_on_disk_and_none_held_open(no_automatic_collection):
    # As yt-dlp's fragment downloader (HLS) does: its context holds the open part file and a hook that holds the context,
    # so the file stays open after the download ends part-way, until a garbage collection, and Windows deletes no open file.
    folders, files, started = [], [], threading.Event()

    def fetcher(source, browser, folder, progress):
        folders.append(folder)
        ctx = {"dest_stream": (folder / "lecture.mp4.part").open("wb")}
        ctx["hooks"] = [lambda: ctx]
        files.append(weakref.ref(ctx["dest_stream"]))
        for n in range(250):
            ctx["dest_stream"].write(b"\x47" * 1024)
            progress(n / 250, f"Downloading from the stream: {n}%")
            started.set()
            time.sleep(0.02)
        return Fetched(folder / "lecture.mp4", "NS I", 90.5)

    c = TestClient(create_app(fake_transcriber, fetcher), base_url="http://127.0.0.1:8780")
    job = c.post("/transcribe", data={"link": "https://cdn.example.org/live/lecture.m3u8"}, headers={"Origin": KNOWSIS}).json()
    assert started.wait(5)
    assert stop(c, job["id"]).status_code == 200
    assert finished(c, job["id"])["status"] == "stopped"
    # Once the job says it stopped, its file is closed and its folder is gone.
    assert files[0]() is None
    assert not folders[0].exists()


def test_a_folder_still_held_is_tried_again_and_one_that_stays_is_logged_not_swallowed(monkeypatch, tmp_path, caplog):
    tries = []

    def held(path):
        tries.append(path)
        raise PermissionError(32, "The process cannot access the file because it is being used by another process")

    monkeypatch.setattr(server.shutil, "rmtree", held)
    server.remove(tmp_path / "knowsis-link-x", waits=(0, 0))
    assert len(tries) == 3
    assert "knowsis-link-x" in caplog.text and "being used by another process" in caplog.text

    tries.clear()
    caplog.clear()
    monkeypatch.setattr(server.shutil, "rmtree", lambda path: tries.append(path) if len(tries) else held(path))
    server.remove(tmp_path / "knowsis-link-y", waits=(0, 0))
    assert len(tries) == 2 and caplog.text == ""


# A Companion in another process with two transcriptions under way: an upload whose audio it has taken out and is
# transcribing, and a link it is downloading. It prints the kinds of folder they use, then ends as its argument says.
MID_TRANSCRIPTION = """
import io, os, sys, tempfile, threading, time, wave
from pathlib import Path
from fastapi.testclient import TestClient
from knowsis_companion import asr, server

def transcribing(wav, opts, progress):
    while True:
        progress(0.5, "Transcribing")
        time.sleep(0.02)

def downloading(source, browser, folder, progress):
    (folder / "lecture.mp4.part").write_bytes(b"part")
    while True:
        progress(0.5, "Downloading")
        time.sleep(0.02)

asr.transcribe = transcribing
lecture = io.BytesIO()
with wave.open(lecture, "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(bytes(32000))
end = sys.argv[1]
c = TestClient(server.create_app(fetcher=downloading), base_url="http://127.0.0.1:8780")
if end == "shutdown":
    c.__enter__()
ids = [c.post("/transcribe", files={"file": ("lecture.wav", lecture.getvalue(), "audio/wav")}).json()["id"],
       c.post("/transcribe", data={"link": "https://cdn.example.org/lecture.mp4"}).json()["id"]]
while {c.get(f"/transcribe/{i}").json()["message"] for i in ids} != {"Transcribing", "Downloading"}:
    time.sleep(0.02)
print(*sorted(p.name.rsplit("-", 1)[0] for p in Path(tempfile.gettempdir()).iterdir() if p.name.startswith("knowsis-")), flush=True)
if end == "shutdown":  # uvicorn shuts the server down, then raises the signal again, which ends the process at once
    c.__exit__(None, None, None)
    os._exit(0)
if end == "console":  # Windows calls the handler on a thread of its own and ends the process once it returns
    closed = threading.Thread(target=server.console_closed, args=(2,))
    closed.start()
    closed.join()
    os._exit(0)
"""


@pytest.mark.parametrize(
    "end",
    [
        "exit",  # Quit, the Mac App's close button or Ctrl+C: the process exits while the transcriptions' threads run
        "shutdown",  # kill (SIGTERM), or Ctrl+Break on Windows: the server shuts down, with no exit after it
        "console",  # the Windows console closed: the Knowsis App's Quit there
    ],
)
def test_a_companion_that_ends_mid_transcription_leaves_none_of_its_folders(tmp_path, end):
    ran = subprocess.run(
        [sys.executable, "-c", MID_TRANSCRIPTION, end],
        env={**os.environ, "TMPDIR": str(tmp_path)}, capture_output=True, text=True, timeout=60,
    )
    assert ran.stdout.split() == ["knowsis-companion", "knowsis-link", "knowsis-upload"], ran.stderr
    assert [p.name for p in tmp_path.iterdir() if p.name.startswith("knowsis-")] == []


def test_ending_the_companion_does_not_wait_long_for_a_folder_it_cannot_remove(monkeypatch, tmp_path, caplog):
    # A person who quits is waiting, and Windows ends the process about 5 seconds after its console closes: two folders
    # that stay held must both be tried and given up inside that.
    def held(path):
        raise PermissionError("in use")

    monkeypatch.setattr(server.shutil, "rmtree", held)
    monkeypatch.setitem(server.in_use, tmp_path / "knowsis-upload-x", threading.Event())
    monkeypatch.setitem(server.in_use, tmp_path / "knowsis-companion-x", threading.Event())
    began = time.monotonic()
    with caplog.at_level(logging.WARNING):
        server.end_transcriptions()
    assert time.monotonic() - began < 4
    assert caplog.text.count("knowsis-upload-x") == 1 and caplog.text.count("knowsis-companion-x") == 1


@pytest.mark.parametrize("serves", ["window", "console"])
def test_on_windows_closing_the_console_ends_the_transcriptions_of_the_app_s_window_too(monkeypatch, serves):
    """The App's window runs `server` on a thread, its fallback `serve`: a console left open, or the one a person
    started the App from, closes either the same way, and Windows ends the process once its handler returns."""
    import uvicorn.server  # noqa: F401  (before sys.platform names Windows, whose signals this Mac has not)

    handlers, ended = [], []
    monkeypatch.setattr(server, "CONSOLE_HANDLER", None, raising=False)  # as in a new process
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(ctypes, "WINFUNCTYPE", lambda *types: lambda handler: handler, raising=False)
    monkeypatch.setattr(ctypes, "windll", SimpleNamespace(kernel32=SimpleNamespace(SetConsoleCtrlHandler=lambda handler, add: handlers.append(handler))), raising=False)
    monkeypatch.setattr(server, "end_transcriptions", lambda: ended.append(True))
    if serves == "window":
        server.server(port=8891)
    else:
        monkeypatch.setattr("uvicorn.run", lambda *a, **k: None)
        server.serve(port=8891)
    handler, = handlers
    assert handler(2) is False and ended == [True]


def test_on_windows_the_window_and_the_browser_fallback_after_it_register_one_console_handler(monkeypatch):
    """The window's `server` and then the fallback's `serve` both end with the console. Each handler is a ctypes
    callback that Windows holds: a second one, set in the global of the first, frees it while it is still registered."""
    import uvicorn.server  # noqa: F401  (before sys.platform names Windows, whose signals this Mac has not)

    handlers = []
    monkeypatch.setattr(server, "CONSOLE_HANDLER", None, raising=False)
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(ctypes, "WINFUNCTYPE", lambda *types: lambda handler: object(), raising=False)
    monkeypatch.setattr(ctypes, "windll", SimpleNamespace(kernel32=SimpleNamespace(SetConsoleCtrlHandler=lambda handler, add: handlers.append(handler))), raising=False)
    monkeypatch.setattr("uvicorn.run", lambda *a, **k: None)
    server.server(port=8891)
    held = server.CONSOLE_HANDLER
    server.serve(port=8891)
    assert handlers == [held] and server.CONSOLE_HANDLER is held
