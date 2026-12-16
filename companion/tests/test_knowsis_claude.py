"""Knowsis's Claude in the App: the Companion passes two routes on to knowsis.vercel.app, which is faked here."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from knowsis_companion.server import answering, create_app

APP = "http://127.0.0.1:8780"
# What the Studio's AI SDK sends, plus what any browser adds, and the cookie of a person signed in to something else.
BROWSER = {
    "Origin": APP,
    "Sec-Fetch-Site": "same-origin",
    "Cookie": "session=secret",
    "Authorization": "Bearer ghp_token",
    "X-Api-Key": "hosted",
    "Content-Type": "application/json",
    "Anthropic-Version": "2023-06-01",
    "Anthropic-Beta": "server-side-fallback-2026-07-01",
    "Anthropic-Dangerous-Direct-Browser-Access": "true",
}
ASK = {"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "Slides 1 to 3 of a lecture on heme"}]}


class Chunks(httpx.AsyncByteStream):
    def __init__(self, *chunks: bytes, on_read=None):
        self.chunks, self.on_read = chunks, on_read

    async def __aiter__(self):
        for chunk in self.chunks:
            if self.on_read:
                self.on_read()
            yield chunk


def app_with(site, **kwargs):
    client = httpx.AsyncClient(base_url="https://knowsis.vercel.app", transport=httpx.MockTransport(site))
    return TestClient(create_app(site=client, **kwargs), base_url=APP)


def test_asks_the_website_whether_claude_runs_and_gives_its_answer_with_its_status():
    seen = []

    def site(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"provider": "anthropic"})

    answer = app_with(site).get("/api/hosted", headers={"Sec-Fetch-Site": "same-origin"})
    assert answer.status_code == 200 and answer.json() == {"provider": "anthropic"}
    assert [(r.method, str(r.url)) for r in seen] == [("GET", "https://knowsis.vercel.app/api/hosted")]

    def not_set_up(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "Knowsis’s Claude is not set up on this site yet."})

    off = app_with(not_set_up).get("/api/hosted", headers={"Sec-Fetch-Site": "same-origin"})
    assert off.status_code == 503 and "not set up" in off.json()["error"]


def test_sends_a_new_request_with_only_the_headers_the_function_needs_and_the_body_as_it_came():
    seen = []

    def site(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": "msg_1"})

    answer = app_with(site).post("/api/anthropic/messages", content=json.dumps(ASK), headers=BROWSER)
    assert answer.status_code == 200 and answer.json() == {"id": "msg_1"}
    [sent] = seen
    assert (sent.method, str(sent.url)) == ("POST", "https://knowsis.vercel.app/api/anthropic/messages")
    assert json.loads(sent.content) == ASK
    assert sent.headers["content-type"] == "application/json"
    assert sent.headers["anthropic-version"] == "2023-06-01"
    assert sent.headers["anthropic-beta"] == "server-side-fallback-2026-07-01"
    for kept_back in ("origin", "cookie", "authorization", "x-api-key", "anthropic-dangerous-direct-browser-access", "sec-fetch-site", "referer"):
        assert kept_back not in sent.headers, kept_back


def test_streams_the_reply_back_with_its_status_content_type_and_retry_after_and_nothing_else_of_its_headers():
    def site(request: httpx.Request) -> httpx.Response:
        events = [b"event: message_start\ndata: {}\n\n", b'event: message_stop\ndata: {"type":"message_stop"}\n\n']
        headers = {"content-type": "text/event-stream", "retry-after": "7", "set-cookie": "upstream=1", "x-vercel-id": "fra1::x"}
        return httpx.Response(529, headers=headers, stream=Chunks(*events))

    answer = app_with(site).post("/api/anthropic/messages", content=json.dumps(ASK), headers=BROWSER)
    assert answer.status_code == 529
    assert answer.headers["content-type"] == "text/event-stream" and answer.headers["retry-after"] == "7"
    assert "set-cookie" not in answer.headers and "x-vercel-id" not in answer.headers
    assert answer.text == 'event: message_start\ndata: {}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'


def test_an_unreachable_website_answers_502_with_a_sentence_the_studio_shows_and_is_not_busy_after():
    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route")

    c = app_with(down)
    for answer in (c.get("/api/hosted", headers=BROWSER), c.post("/api/anthropic/messages", content=json.dumps(ASK), headers=BROWSER)):
        assert answer.status_code == 502
        assert answer.json() == {"error": {"message": "Knowsis could not reach knowsis.vercel.app. Check the connection, then try again."}}
    assert not answering


def test_the_app_is_working_for_the_studio_while_the_reply_is_on_its_way_so_it_does_not_update_then():
    busy = []

    def site(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, stream=Chunks(b"a", b"b", on_read=lambda: busy.append(len(answering))))

    app_with(site).post("/api/anthropic/messages", content=json.dumps(ASK), headers=BROWSER)
    assert busy == [1, 1]
    assert not answering


@pytest.mark.parametrize("method, path", [("GET", "/api/hosted"), ("POST", "/api/anthropic/messages")])
def test_answers_only_a_page_of_knowsis_and_sends_nothing_on_for_any_other(method, path):
    seen = []

    def site(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"provider": "anthropic"})

    c = app_with(site)
    ask = lambda headers: c.request(method, path, content=json.dumps(ASK), headers=headers)  # noqa: E731
    # Another website, a program with no origin, and an image or form on any page: refused before anything goes out.
    assert ask({"Origin": "https://evil.example"}).status_code == 403
    assert ask({}).status_code == 403
    assert ask({"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert seen == []
    # Knowsis's own pages: the Studio at this address, and the website's own origin.
    assert ask({"Origin": APP}).status_code == 200
    assert ask({"Origin": "https://knowsis.vercel.app"}).status_code == 200
    assert ask({"Sec-Fetch-Site": "same-origin"}).status_code == 200
    assert len(seen) == 3
    # And a rebound domain still cannot reach it.
    assert ask({"Host": "rebound.example:8780", "Origin": APP}).status_code == 400


def test_answers_beside_the_studio_which_is_mounted_after_it(tmp_path):
    built = tmp_path / "dist-app"
    built.mkdir()
    (built / "index.html").write_text("<!doctype html><title>Knowsis Studio</title>")
    c = app_with(lambda request: httpx.Response(200, json={"provider": "anthropic"}), studio=built)
    assert c.get("/api/hosted", headers={"Sec-Fetch-Site": "same-origin"}).json() == {"provider": "anthropic"}
    assert "Knowsis Studio" in c.get("/").text
    # Other paths under /api stay the Studio's own 404: only the two routes pass through.
    assert c.get("/api/anthropic/other", headers={"Sec-Fetch-Site": "same-origin"}).status_code == 404
    assert c.get("/api/session", headers={"Sec-Fetch-Site": "same-origin"}).status_code == 404


def test_goes_to_knowsis_dot_vercel_dot_app_when_nothing_stands_in_for_it(monkeypatch):
    seen = []

    async def handle(self, request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, json={"provider": "anthropic"})

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
    answer = TestClient(create_app(), base_url=APP).get("/api/hosted", headers={"Sec-Fetch-Site": "same-origin"})
    assert answer.status_code == 200
    assert seen == ["https://knowsis.vercel.app/api/hosted"]
