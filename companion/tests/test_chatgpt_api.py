"""Model calls on the person's ChatGPT plan, with OpenAI faked: no test contacts auth.openai.com or api.openai.com."""

import asyncio
import contextlib
import json
import logging
import os
import re
import socket
import socketserver
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs

import anyio
import filelock
import httpx
import pytest
import test_chatgpt as signing
import uvicorn
from test_chatgpt import KNOWSIS, REDIRECT, FakeOpenAI, api, sign_in, stored

from knowsis_companion import chatgpt, chatgpt_api
from knowsis_companion.chatgpt import ChatGPT, SignInError, Unavailable
from knowsis_companion.server import answering, create_app

clock, signin, no_real_browser = signing.clock, signing.signin, signing.no_real_browser
RESPONSES, MODELS = "https://api.openai.com/v1/responses", "https://api.openai.com/v1/models"
ASK = {"model": "gpt-6.1-sol", "instructions": "Answer from the slide only.", "input": [{"role": "user", "content": "the question on slide 12"}]}
DONE = {"id": "resp_1", "status": "completed", "output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "the answer from slide 12"}]}]}
FROM = {"Origin": KNOWSIS}


def sse(*events: dict) -> bytes:
    return b"".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n".encode() for e in events)


CREATED, DELTA, COMPLETED = {"type": "response.created", "response": {"id": "resp_1"}}, {"type": "response.output_text.delta", "delta": "the answer"}, {"type": "response.completed", "response": DONE}


def cut(*chunks: bytes):
    """An answer whose connection breaks after these chunks."""
    yield from chunks
    raise httpx.ReadError("the connection broke")


class Chunks(httpx.SyncByteStream, httpx.AsyncByteStream):
    """An answer's chunks, for the model calls' async client as for a sync one."""

    def __init__(self, chunks):
        self.chunks = chunks

    def __iter__(self):
        yield from self.chunks

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk


class FakeAPI(FakeOpenAI):
    """OpenAI's Responses and models endpoints for ChatGPT plan usage, beside the sign-in's own."""

    def __init__(self):
        super().__init__()
        self.asked: list[httpx.Request] = []
        self.answers: list = []  # what the next model calls answer, in order; then the finished stream
        self.used: set[str] = set()
        self.reuse_refused = False  # as OpenAI does: a refresh token sent a second time ends the sign-in
        self.before_refresh = lambda: None

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.openai.com":
            self.asked.append(request)
            answer = self.answers.pop(0) if self.answers else sse(CREATED, DELTA, COMPLETED)
            if isinstance(answer, Exception):
                raise answer
            if isinstance(answer, tuple):
                return httpx.Response(answer[0], json=answer[1])
            if isinstance(answer, httpx.Response):
                return answer
            stream = answer if isinstance(answer, httpx.AsyncByteStream) else Chunks(iter([answer]) if isinstance(answer, bytes) else answer)
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=stream)
        if request.url == chatgpt.TOKEN and b"grant_type=refresh_token" in request.content:
            self.before_refresh()
            sent = parse_qs(request.content.decode())["refresh_token"][0]
            if self.reuse_refused and sent in self.used:
                self.calls.append((str(request.url), {"grant_type": "refresh_token", "refresh_token": sent}))
                return httpx.Response(400, json={"error": "refresh_token_reused"})
            self.used.add(sent)
        return super().__call__(request)

    def sent(self, index: int = -1) -> dict:
        return json.loads(self.asked[index].content)


@pytest.fixture
def openai():
    return FakeAPI()


@pytest.fixture
def c(signin, openai):
    sign_in(signin, openai)
    return api(signin)


def test_a_model_call_goes_to_openai_with_the_person_s_token_is_never_stored_there_and_is_always_streamed(c, openai):
    unsupported = {"background": True, "conversation": "c1", "max_output_tokens": 900, "max_tool_calls": 2, "metadata": {"job": "j1"}, "moderation": {}, "multi_agent": {}, "previous_response_id": "resp_0", "prompt": {"id": "p"}, "prompt_cache_retention": "24h", "safety_identifier": "s", "temperature": 0.2, "top_logprobs": 1, "top_p": 0.9, "truncation": "auto", "user": "ploy"}
    kept = {**ASK, "text": {"format": {"type": "json_schema", "name": "page", "schema": {}}}, "tools": [{"type": "function", "name": "open"}], "reasoning": {"effort": "low"}}
    answer = c.post("/chatgpt/v1/responses", json={**kept, **unsupported, "store": True}, headers={**FROM, "Authorization": "Bearer what-the-studio-sent"})
    assert answer.status_code == 200 and answer.json() == DONE
    assert [str(r.url) for r in openai.asked] == [RESPONSES] and openai.asked[0].method == "POST"
    # The Studio never holds the token: whatever it sent as one is dropped, and the person's own goes instead.
    assert openai.asked[0].headers["authorization"] == "Bearer access-1"
    assert openai.sent() == {**kept, "store": False, "stream": True}
    assert set(unsupported) == set(chatgpt_api.UNSUPPORTED)


def test_a_caller_that_asks_for_a_stream_gets_openai_s_events_as_they_are(c, openai):
    chunks = [sse(CREATED), sse(DELTA)[:20], sse(DELTA)[20:], sse(COMPLETED)]
    openai.answers = [iter(chunks)]
    with c.stream("POST", "/chatgpt/v1/responses", json={**ASK, "stream": True, "store": True}, headers=FROM) as answer:
        assert answer.status_code == 200 and answer.headers["content-type"].startswith("text/event-stream")
        assert answer.headers["cache-control"] == "no-store"
        assert b"".join(answer.iter_bytes()) == b"".join(chunks)
    assert openai.sent()["store"] is False and openai.sent()["stream"] is True


def test_a_stream_that_breaks_tells_the_caller_so_in_an_event(c, openai):
    openai.answers = [cut(sse(CREATED), sse(DELTA))]
    with c.stream("POST", "/chatgpt/v1/responses", json={**ASK, "stream": True}, headers=FROM) as answer:
        got = b"".join(answer.iter_bytes())
    assert got.startswith(sse(CREATED) + sse(DELTA))
    last = json.loads(got.split(b"data: ")[-1])
    assert last["type"] == "error" and last["code"] == "stream_cut" and "stopped before it was complete" in last["message"]


@pytest.mark.parametrize(
    "stream, status, code, says",
    [
        (sse(CREATED, DELTA), 502, None, "stopped before it was complete"),
        (cut(sse(CREATED)), 502, None, "stopped before it was complete"),
        (sse(CREATED, {"type": "response.failed", "response": {"id": "resp_1", "status": "failed", "error": {"code": "server_error", "message": "boom at access-1"}}}, COMPLETED), 502, "server_error", "OpenAI could not finish this answer"),
        (sse(CREATED, {"type": "response.failed", "response": {"error": {"code": "subscription_sharing_usage_limit_exceeded", "message": "limit"}}}), 429, "subscription_sharing_usage_limit_exceeded", "https://chatgpt.com/settings/usage"),
        (sse({"type": "error", "code": "subscription_sharing_usage_unavailable", "message": "later"}), 503, "subscription_sharing_usage_unavailable", "Try again in a moment"),
        (b"data: not json\n\ndata: [1]\n\n: a comment\n\n", 502, None, "stopped before it was complete"),
    ],
    ids=["ends early", "breaks", "failed", "failed at the plan's limit", "an error event", "nothing readable"],
)
def test_an_answer_that_is_not_whole_is_an_error_in_plain_words_and_never_half_an_answer(c, openai, stream, status, code, says):
    openai.answers = [stream]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == status and says in answer.json()["detail"]
    # Both shapes: the Companion's own "detail", and OpenAI's "error" for the Studio's OpenAI client.
    assert answer.json()["error"] == {"message": answer.json()["detail"], "type": "chatgpt_plan", "code": code, "param": None}
    assert "access-1" not in answer.text and "the answer" not in answer.text


@pytest.mark.parametrize("reason", ["max_output_tokens", "content_filter"])
def test_an_answer_openai_ends_as_incomplete_is_answered_as_openai_s_own_api_answers_it(c, openai, reason):
    # The caller's library reads the reason: a length limit is an answer that ran out of room, a filter a refusal.
    stopped = {"id": "resp_1", "status": "incomplete", "incomplete_details": {"reason": reason}, "output": DONE["output"]}
    openai.answers = [sse(CREATED, DELTA, {"type": "response.incomplete", "response": stopped}), sse(CREATED, {"type": "response.incomplete", "response": stopped})]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 200 and answer.json() == stopped
    with c.stream("POST", "/chatgpt/v1/responses", json={**ASK, "stream": True}, headers=FROM) as streamed:
        assert b"".join(streamed.iter_bytes()) == sse(CREATED, {"type": "response.incomplete", "response": stopped})


def test_an_answer_whose_last_event_holds_no_output_is_put_together_from_the_items_openai_sent(c, openai):
    # Seen on plan usage with reasoning on, 13 Dec 2026: the items arrive one by one, and the last event's output is empty.
    thought = {"type": "reasoning", "id": "rs_1", "summary": []}
    said = DONE["output"][0]
    items = [{"type": "response.output_item.done", "output_index": 1, "item": said}, {"type": "response.output_item.done", "output_index": 0, "item": thought}]
    openai.answers = [iter([sse(CREATED, *items, {"type": "response.completed", "response": {**DONE, "output": []}})])]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 200 and answer.json() == {**DONE, "output": [thought, said]}
    # An output the last event does hold is the answer as it is, whatever items came before it.
    openai.answers = [iter([sse(CREATED, items[1], COMPLETED)])]
    assert c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).json() == DONE


def test_a_token_openai_refuses_is_renewed_once_whatever_the_clock_says_and_the_call_is_sent_once_more(c, openai, tmp_path):
    openai.answers = [(401, {"error": {"code": "invalid_token", "message": "expired"}})]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 200 and answer.json() == DONE
    assert [r.headers["authorization"] for r in openai.asked] == ["Bearer access-1", "Bearer access-2"]
    assert [form["refresh_token"] for form in openai.to(chatgpt.TOKEN) if form["grant_type"] == "refresh_token"] == ["refresh-1"]
    assert stored(tmp_path)["tokens"]["access_token"] == "access-2"


def test_a_second_refusal_asks_the_person_to_sign_in_again_and_keeps_the_sign_in(c, openai, tmp_path):
    openai.answers = [(401, {"detail": "no"}), (401, {"error": {"code": "subscription_sharing_invalid_user", "message": "no"}}), (401, {})]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 401 and "sign in with ChatGPT again" in answer.json()["detail"]
    assert answer.json()["error"]["code"] == "subscription_sharing_invalid_user"
    # One renewal and one more try, never a loop; and a 401 alone does not end the sign-in.
    assert len(openai.asked) == 2 and len([f for f in openai.to(chatgpt.TOKEN) if f["grant_type"] == "refresh_token"]) == 1
    assert stored(tmp_path)["tokens"]["access_token"] == "access-2"


def test_a_token_another_caller_already_renewed_is_not_renewed_again(signin, openai):
    sign_in(signin, openai)
    assert signin.access_token(refused="access-1") == "access-2"
    assert signin.access_token(refused="access-1") == "access-2" and signin.access_token() == "access-2"
    assert len([f for f in openai.to(chatgpt.TOKEN) if f["grant_type"] == "refresh_token"]) == 1


def test_without_a_sign_in_or_without_plan_usage_nothing_is_sent_to_openai(signin, openai):
    c = api(signin)
    for route in (lambda: c.post("/chatgpt/v1/responses", json=ASK, headers=FROM), lambda: c.get("/chatgpt/v1/models", headers=FROM)):
        answer = route()
        assert answer.status_code == 401 and answer.json()["detail"] == "Sign in with ChatGPT first." and answer.json()["error"]["message"] == "Sign in with ChatGPT first."
    openai.scope = "openid profile email offline_access"
    sign_in(signin, openai)
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 403 and "does not include ChatGPT plan usage" in answer.json()["detail"]
    assert openai.asked == []


REFUSALS = {
    "subscription_sharing_user_not_eligible": (403, "not available for this account"),
    "subscription_sharing_usage_limit_exceeded": (429, "https://chatgpt.com/settings/usage"),
    "subscription_sharing_usage_unavailable": (503, "Try again in a moment"),
    "subscription_sharing_user_unavailable": (503, "Try again in a moment"),
    "subscription_sharing_unsupported_capability": (400, "does not support something this request asks for"),
    "subscription_sharing_route_not_supported": (403, "refused ChatGPT plan usage for this app"),
    "chatpass_v2_scope_not_authorized": (403, "refused ChatGPT plan usage for this app"),
    "chatpass_v2_invalid_authorization_context": (403, "refused ChatGPT plan usage for this app"),
}


@pytest.mark.parametrize("code", REFUSALS)
def test_each_refusal_openai_names_is_said_in_plain_words_with_its_status_kept(c, openai, code, tmp_path):
    status, says = REFUSALS[code]
    openai.answers = [(status, {"error": {"code": code, "message": "theirs", "param": "tools[0]"}})]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == status and says in answer.json()["detail"] and "theirs" not in answer.text
    assert answer.json()["error"] == {"message": answer.json()["detail"], "type": "chatgpt_plan", "code": code, "param": "tools[0]"}
    assert len(openai.asked) == 1 and stored(tmp_path)["tokens"]["access_token"] == "access-1"


@pytest.mark.parametrize(
    "upstream, status, says, hides",
    [
        (httpx.ConnectError("offline"), 502, "OpenAI could not be reached", "offline"),
        ((403, {"detail": "region"}), 403, "refused ChatGPT plan usage for this request", "region"),
        ((503, {"detail": "routing"}), 503, "Try again in a moment", "routing"),
        ((400, {"error": {"code": "model_not_found", "message": "The model gpt-9 does not exist."}}), 400, "(400). It said: The model gpt-9 does not exist.", "\x00"),
        ((400, {"error": {"code": "odd", "message": "bad header Bearer access-1"}}), 400, "OpenAI did not take this request (400).", "access-1"),
        ((500, {"error": {"message": "x" * 301}}), 500, "OpenAI did not take this request (500).", "xxx"),
        (httpx.Response(302, headers={"location": "https://elsewhere.example/v1/responses"}), 502, "OpenAI did not take this request (302).", "elsewhere"),
        (httpx.Response(500, content=b"<html>oops"), 500, "OpenAI did not take this request (500).", "oops"),
    ],
    ids=["unreachable", "403 with a detail", "503 with a detail", "a code not known here", "a message with the token in it", "a long message", "a redirect", "not JSON"],
)
def test_other_failures_keep_their_status_and_never_repeat_a_token(c, openai, upstream, status, says, hides):
    openai.answers = [upstream]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == status and says in answer.json()["detail"] and hides not in answer.text
    # A redirect is never followed: the person's token goes to api.openai.com and nowhere else.
    assert len(openai.asked) == 1


def test_a_renewal_openai_cannot_do_for_now_is_a_503_and_keeps_the_sign_in(c, openai, clock, tmp_path):
    clock.t += 3600
    openai.refresh = (503, {"detail": "busy"})
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 503 and "Try again in a moment" in answer.json()["error"]["message"]
    assert openai.asked == [] and stored(tmp_path)["tokens"]["refresh_token"] == "refresh-1"


@pytest.mark.parametrize(
    "body, says",
    [
        (b"not json", "JSON object"),
        (b"[1]", "JSON object"),
        (json.dumps({"model": "m", "input": "a plain string"}).encode(), "JSON object"),
        (json.dumps({"model": "m"}).encode(), "JSON object"),
        (json.dumps({"model": "m", "input": [{"role": "system", "content": "be brief"}, {"role": "user", "content": "hi"}]}).encode(), "instructions"),
        (json.dumps({"model": "m", "input": [{"type": "message", "role": "system", "content": []}]}).encode(), "instructions"),
    ],
    ids=["not JSON", "a list", "input as text", "no input", "a system item", "a system message item"],
)
def test_a_request_openai_would_refuse_on_plan_usage_is_refused_here_and_never_rewritten(c, openai, body, says):
    answer = c.post("/chatgpt/v1/responses", content=body, headers={**FROM, "Content-Type": "application/json"})
    assert answer.status_code == 400 and says in answer.json()["detail"] and openai.asked == []


def test_only_a_page_of_knowsis_may_spend_the_person_s_plan(c, openai):
    calls = (lambda h: c.post("/chatgpt/v1/responses", json=ASK, headers=h), lambda h: c.get("/chatgpt/v1/models", headers=h))
    # A program on this computer, or an image tag or a link on any page, names no origin. Unlike the rest of the
    # Companion, these two routes refuse it: they spend the person's plan.
    for headers in ({}, {"Origin": "https://evil.example"}, {"Origin": "null"}, {"Origin": ""}, {"Origin": "https://knowsis.vercel.app.evil.example"}, {"Referer": KNOWSIS + "/"}):
        for call in calls:
            answer = call(headers)
            assert answer.status_code == 403 and "the answer" not in answer.text and "gpt-6" not in answer.text
    # What a page elsewhere can send without asking first: a form or a no-cors POST with a plain-text body.
    assert c.post("/chatgpt/v1/responses", content=json.dumps(ASK), headers={"Origin": "https://evil.example", "Content-Type": "text/plain"}).status_code == 403
    assert c.post("/chatgpt/v1/responses", data={"model": "m"}, headers={"Origin": "https://evil.example"}).status_code == 403
    # Its preflight is refused too, so the browser never sends a JSON request for it.
    asks = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"}
    refused = c.options("/chatgpt/v1/responses", headers={"Origin": "https://evil.example", **asks})
    assert refused.status_code == 403 and "access-control-allow-origin" not in refused.headers
    assert openai.asked == []
    allowed = c.options("/chatgpt/v1/responses", headers={**FROM, **asks})
    assert allowed.status_code == 200 and allowed.headers["access-control-allow-origin"] == KNOWSIS
    assert c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).headers["access-control-allow-origin"] == KNOWSIS
    assert c.get("/chatgpt/v1/responses", headers=FROM).status_code == 405 and c.post("/chatgpt/v1/models", headers=FROM).status_code == 405
    assert len(openai.asked) == 1


def test_the_studio_the_app_serves_may_spend_the_plan_from_its_own_address_and_no_other_page_may(c, openai):
    # The Studio at the App's own address names no origin on a GET there, but the browser says the request comes from
    # that same address (Sec-Fetch-Site, which no page can set); its POST names the App's own origin.
    openai.answers = [(200, {"models": [{"slug": "gpt-6.1-sol", "visibility": "list"}]})]
    assert c.get("/chatgpt/v1/models", headers={"Sec-Fetch-Site": "same-origin"}).status_code == 200
    own = {"Origin": "http://127.0.0.1:8780", "Sec-Fetch-Site": "same-origin"}
    assert c.post("/chatgpt/v1/responses", json=ASK, headers=own).status_code == 200
    asked = len(openai.asked)
    # A page at another port of this computer is same-site, not same-origin; another website is cross-site; a page that
    # names an origin is judged by it whatever else it sends; a rebound domain is refused by its Host.
    for headers in (
        {"Sec-Fetch-Site": "same-site"},
        {"Sec-Fetch-Site": "cross-site"},
        {"Sec-Fetch-Site": "none"},
        {"Origin": "http://127.0.0.1:3000", "Sec-Fetch-Site": "same-site"},
        {"Origin": "https://evil.example", "Sec-Fetch-Site": "same-origin"},
        {"Origin": "null", "Sec-Fetch-Site": "same-origin"},
    ):
        assert c.get("/chatgpt/v1/models", headers=headers).status_code == 403
        assert c.post("/chatgpt/v1/responses", json=ASK, headers=headers).status_code == 403
    assert c.get("/chatgpt/v1/models", headers={"Sec-Fetch-Site": "same-origin", "Host": "rebound.example:8780"}).status_code == 400
    assert len(openai.asked) == asked


def test_the_models_are_the_ones_openai_lists_for_this_account(c, openai, clock):
    listed = [{"slug": "gpt-6.1-sol", "display_name": "GPT-6.1 Sol", "visibility": "list"}, {"slug": "internal", "visibility": "hide"}, {"slug": "no-visibility"}, "odd", {"slug": "gpt-6.2-sol", "display_name": "GPT-6.2 Sol", "visibility": "list"}]
    openai.answers = [(401, {}), (200, {"models": listed})]
    answer = c.get("/chatgpt/v1/models", headers={**FROM, "Authorization": "Bearer what-the-studio-sent"})
    assert answer.status_code == 200 and answer.json() == {"models": [listed[0], listed[4]]}
    assert [(r.method, str(r.url), r.headers["authorization"]) for r in openai.asked] == [("GET", MODELS, "Bearer access-1"), ("GET", MODELS, "Bearer access-2")]
    clock.t += chatgpt_api.KEEP_MODELS  # past the time the list is kept, so each answer below is OpenAI's
    for unreadable in ((200, {"data": []}), (200, ["gpt"]), httpx.Response(200, content=b"<html>")):
        openai.answers = [unreadable]
        answer = c.get("/chatgpt/v1/models", headers=FROM)
        assert answer.status_code == 502 and "list of models could not be read" in answer.json()["detail"]
    openai.answers = [(429, {"error": {"code": "subscription_sharing_usage_limit_exceeded"}})]
    assert c.get("/chatgpt/v1/models", headers=FROM).status_code == 429


SOL, LUNA = {"slug": "gpt-6.1-sol", "visibility": "list"}, {"slug": "gpt-6-luna", "visibility": "list"}


def listed(c) -> object:
    answer = c.get("/chatgpt/v1/models", headers=FROM)
    return answer.json()["models"] if answer.status_code == 200 else answer.status_code


def test_the_companion_answers_the_list_of_models_from_the_one_openai_gave_in_the_last_ten_minutes(c, openai, clock):
    openai.answers = [(200, {"models": [SOL]}), (200, {"models": [LUNA]})]
    assert listed(c) == [SOL]
    clock.t += 599
    assert listed(c) == [SOL] and len(openai.asked) == 1
    clock.t += 1
    assert listed(c) == [LUNA] and len(openai.asked) == 2


def test_an_answer_that_is_not_a_list_is_never_kept(c, openai):
    openai.answers = [(429, {"error": {"code": "subscription_sharing_usage_limit_exceeded"}}), (200, {"data": []}), (200, {"models": [SOL]})]
    assert [listed(c), listed(c), listed(c), listed(c)] == [429, 502, [SOL], [SOL]]
    assert len(openai.asked) == 3


def test_the_kept_list_is_dropped_on_sign_out_and_on_a_sign_in(c, signin, openai):
    # The clock stands still, so the sign-in after each is made at the very same moment as the one before.
    openai.answers = [(200, {"models": [SOL]}), (200, {"models": [LUNA]}), (200, {"models": [SOL]})]
    assert listed(c) == [SOL]
    assert c.post("/chatgpt/sign-out", headers=FROM).json()["signedIn"] is False
    assert listed(c) == 401
    sign_in(signin, openai)
    assert listed(c) == [LUNA]
    sign_in(signin, openai)
    assert listed(c) == [SOL] and len(openai.asked) == 3


@pytest.mark.parametrize("then", ["signs in as another account", "signs out and in again", "renews the sign-in", "signs out"])
def test_the_kept_list_is_never_served_after_another_companion_changed_the_sign_in(c, signin, openai, clock, then):
    openai.answers = [(200, {"models": [SOL]}), (200, {"models": [LUNA]})]
    assert listed(c) == [SOL]
    other = second(signin, clock)
    other.opened, other.browser = [], lambda url: other.opened.append(url) or True
    clock.t += 60
    if then == "renews the sign-in":
        assert other.access_token(refused="access-1") == "access-2"
    else:
        assert other.sign_out() is True
    if then == "signs in as another account":
        openai.id_token = {"sub": "user-other", "email": "other@example.com"}
    if then.startswith("signs in") or then == "signs out and in again":
        sign_in(other, openai)
    assert listed(c) == (401 if then == "signs out" else [LUNA])
    assert len(openai.asked) == (1 if then == "signs out" else 2)


def test_a_list_kept_is_the_one_the_caller_was_given_and_an_empty_one_is_not_kept(c, openai):
    hidden = {"slug": "gpt-6-inner", "visibility": "hide"}
    openai.answers = [(200, {"models": []}), (200, {"models": [hidden]}), (200, {"models": [SOL, hidden]})]
    # A list with nothing to show may be OpenAI's passing mistake, so the next call asks again.
    assert [listed(c), listed(c), listed(c), listed(c)] == [[], [], [SOL], [SOL]]
    assert len(openai.asked) == 3


def test_a_list_that_arrives_after_the_sign_in_changed_is_not_kept(c, signin, openai, clock):
    other = second(signin, clock)
    other.opened, other.browser = [], lambda url: other.opened.append(url) or True
    first = openai.id_token

    def while_openai_answers():
        # Another Companion signs this account out and another account in before the list is back.
        assert other.sign_out() is True
        openai.id_token = {"sub": "user-other", "email": "other@example.com"}
        sign_in(other, openai)
        yield json.dumps({"models": [SOL]}).encode()

    openai.answers = [httpx.Response(200, headers={"content-type": "application/json"}, stream=Chunks(while_openai_answers())), (200, {"models": [LUNA]})]
    assert listed(c) == [SOL]
    # The first account comes back at the very same moment (the clock stands still): nothing was kept under its name.
    assert other.sign_out() is True
    openai.id_token = first
    sign_in(other, openai)
    assert listed(c) == [LUNA] and len(openai.asked) == 2


def test_no_log_line_holds_a_token_a_request_or_an_answer(c, openai, caplog):
    caplog.set_level(logging.DEBUG)
    openai.answers = [(401, {"detail": "no"}), sse(CREATED, DELTA, COMPLETED), (400, {"error": {"code": "odd", "message": "their words"}}), cut(sse(CREATED))]
    whole = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    refused = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    cut_short = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert (whole.status_code, refused.status_code, cut_short.status_code) == (200, 400, 502)
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "api.openai.com/v1/responses" in logged  # the client's own line: the address and the status, nothing more
    for secret in ("access-1", "access-2", "refresh-1", "refresh-2", "slide 12", "Answer from the slide", "the answer", "their words", "Bearer"):
        assert secret not in logged
    assert "access-" not in whole.text + refused.text + cut_short.text


def second(signin: ChatGPT, clock) -> ChatGPT:
    """Another Companion on the same folder: its own process's lock, the same file."""
    return ChatGPT(REDIRECT, home=signin.path.parent, http=signin.http, now=clock)


def test_two_companions_on_one_folder_never_send_the_same_refresh_token(signin, openai, clock, tmp_path):
    sign_in(signin, openai)
    other = second(signin, clock)
    openai.reuse_refused, openai.slow = True, 0.3
    clock.t += 3600
    got: dict[str, object] = {}

    def call(name: str, companion: ChatGPT) -> None:
        try:
            got[name] = companion.access_token()
        except (SignInError, Unavailable) as error:
            got[name] = error

    first = threading.Thread(target=call, args=("first", signin))
    first.start()
    time.sleep(0.05)
    later = threading.Thread(target=call, args=("second", other))
    later.start()
    first.join()
    later.join()
    # The second waits for the first, then reads the token the first one just got.
    assert got == {"first": "access-2", "second": "access-2"}
    assert [form["refresh_token"] for form in openai.to(chatgpt.TOKEN) if form["grant_type"] == "refresh_token"] == ["refresh-1"]
    assert stored(tmp_path)["tokens"]["refresh_token"] == "refresh-2" and other.status()["signedIn"] is True


def test_a_refresh_token_another_companion_already_replaced_does_not_end_the_sign_in(signin, openai, clock, tmp_path):
    sign_in(signin, openai)
    clock.t += 3600
    openai.reuse_refused = True
    openai.used.add("refresh-1")  # a Companion without the lock across processes sent it first...

    def the_other_writes() -> None:  # ...and saved what it got while this one's request was on its way
        state = stored(tmp_path)
        state["tokens"] = {**state["tokens"], "access_token": "access-theirs", "refresh_token": "refresh-theirs", "expires_at": clock.t + 3600}
        (tmp_path / "chatgpt.json").write_text(json.dumps(state), encoding="utf-8")

    openai.before_refresh = the_other_writes
    assert signin.access_token() == "access-theirs"
    assert stored(tmp_path)["tokens"]["refresh_token"] == "refresh-theirs"
    # The same answer with the file unchanged still ends the sign-in, as before.
    openai.before_refresh = lambda: None
    openai.used.add("refresh-theirs")
    clock.t += 3600
    with pytest.raises(SignInError, match="has ended"):
        signin.access_token()
    assert "tokens" not in stored(tmp_path)


def test_a_companion_that_holds_the_file_too_long_is_not_waited_for_for_ever(signin, openai, clock, tmp_path, monkeypatch):
    sign_in(signin, openai)
    monkeypatch.setattr(chatgpt, "LOCK_WAIT", 0.2)
    monkeypatch.setattr(chatgpt, "SHORT_WAIT", 0.2)
    waiting = second(signin, clock)
    with filelock.FileLock(tmp_path / "chatgpt.lock"):
        with pytest.raises(Unavailable, match="in use by another Knowsis App"):
            waiting.access_token()
        with pytest.raises(Unavailable, match="in use by another Knowsis App"):
            waiting.sign_out()
        assert waiting.status()["signedIn"] is True  # reading who is signed in waits for nobody
    assert waiting.access_token() == "access-1" and stored(tmp_path)["tokens"]["refresh_token"] == "refresh-1"


def test_the_file_is_on_the_disk_before_it_replaces_the_one_before(signin, openai, monkeypatch):
    order: list[str] = []
    fsync, replace = os.fsync, os.replace
    monkeypatch.setattr(os, "fsync", lambda fd: order.append("fsync") or fsync(fd))
    monkeypatch.setattr(os, "replace", lambda a, b: order.append("replace") or replace(a, b))
    sign_in(signin, openai)
    assert order[-2:] == ["fsync", "replace"] and order.count("fsync") == order.count("replace")


# After the review of #376.


def test_openai_s_code_and_param_are_left_out_when_they_hold_the_token(c, openai):
    openai.answers = [(400, {"error": {"code": "bad_access-1", "param": "header access-1", "message": "m"}})]
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 400 and "access-1" not in answer.text
    assert answer.json()["error"]["code"] is None and answer.json()["error"]["param"] is None


def test_only_a_stream_of_true_is_a_stream(c, openai):
    answer = c.post("/chatgpt/v1/responses", json={**ASK, "stream": 1}, headers=FROM)
    assert answer.headers["content-type"] == "application/json" and answer.json() == DONE


def refreshes(openai) -> int:
    return len([form for form in openai.to(chatgpt.TOKEN) if form["grant_type"] == "refresh_token"])


def test_while_openai_refuses_every_token_the_sign_in_is_renewed_once_a_minute_and_not_once_a_call(c, openai, clock):
    openai.answers = [(401, {"error": {"code": "invalid_token", "message": "no"}})] * 40
    assert [c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).status_code for _ in range(30)] == [401] * 30
    # The first call renews and tries once more; the others meet a token renewed less than a minute ago, so they are
    # answered with OpenAI's 401 at once, after one call each.
    assert refreshes(openai) == 1 and len(openai.asked) == 31
    clock.t += chatgpt.RENEWED_LATELY + 1
    assert c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).status_code == 401
    assert refreshes(openai) == 2 and len(openai.asked) == 33


def test_twenty_calls_at_once_all_answer_and_renew_the_sign_in_once(c, openai, clock):
    clock.t += 3600
    openai.slow = 0.2
    got: list[int] = []
    calls = [threading.Thread(target=lambda: got.append(c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).status_code), daemon=True) for _ in range(20)]
    for one in calls:
        one.start()
    for one in calls:
        one.join(20)
    assert got == [200] * 20 and refreshes(openai) == 1


def sse_events(stream: bytes) -> list[str]:
    """The data of each event, as a browser's SSE parser reads it."""
    events, data = [], []
    for line in re.split(r"\r\n|\r|\n", stream.decode()):
        if not line:
            if data:
                events.append("\n".join(data))
            data = []
        elif line.startswith("data:"):
            data.append(line[6:] if line.startswith("data: ") else line[5:])
    return events


def test_a_stream_cut_in_the_middle_of_a_line_still_ends_in_an_error_event_a_parser_reads(c, openai):
    openai.answers = [cut(sse(CREATED) + b'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","del')]
    with c.stream("POST", "/chatgpt/v1/responses", json={**ASK, "stream": True}, headers=FROM) as answer:
        got = b"".join(answer.iter_bytes())
    assert json.loads(sse_events(got)[-1]) == {"type": "error", "code": "stream_cut", "message": chatgpt_api.CUT}


@pytest.mark.parametrize(
    "body, says",
    [
        (b'{"input": [], "x": NaN}', "must be finite"),
        (b'{"input": [], "x": Infinity}', "must be finite"),
        (b'{"input": [], "x": -Infinity}', "must be finite"),
        (b'{"input": [], "x": 1e999}', "must be finite"),
        (b'{"input": [], "x": ' + b"[" * 100_000 + b"]" * 100_000 + b"}", chatgpt_api.SHAPE),
    ],
    ids=["NaN", "Infinity", "-Infinity", "a number too large", "nested 100 000 deep"],
)
def test_a_body_that_cannot_be_sent_on_as_json_is_a_400_before_any_token_is_taken(c, openai, clock, body, says):
    clock.t += 3600  # a token taken now would be renewed first
    answer = c.post("/chatgpt/v1/responses", content=body, headers={**FROM, "Content-Type": "application/json"})
    assert answer.status_code == 400 and says in answer.json()["detail"]
    assert answer.json()["error"] == {"message": answer.json()["detail"], "type": "chatgpt_plan", "code": None, "param": None}
    assert answer.headers["access-control-allow-origin"] == KNOWSIS
    assert openai.asked == [] and refreshes(openai) == 0


def test_a_request_larger_than_the_companion_sends_on_is_a_413_before_any_token_is_taken(c, openai, clock, monkeypatch):
    monkeypatch.setattr(chatgpt_api, "BODY_LIMIT", 1000)
    clock.t += 3600
    answer = c.post("/chatgpt/v1/responses", json={**ASK, "input": [{"role": "user", "content": "a" * 1000}]}, headers=FROM)
    assert answer.status_code == 413 and answer.json()["error"]["message"] == answer.json()["detail"]
    assert openai.asked == [] and refreshes(openai) == 0
    assert c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).status_code == 200


def test_a_request_of_exactly_the_limit_is_sent_and_one_byte_more_is_not(c, openai, monkeypatch):
    body = json.dumps(ASK).encode()
    send = lambda: c.post("/chatgpt/v1/responses", content=body, headers={**FROM, "Content-Type": "application/json"})  # noqa: E731
    monkeypatch.setattr(chatgpt_api, "BODY_LIMIT", len(body))
    assert send().status_code == 200
    monkeypatch.setattr(chatgpt_api, "BODY_LIMIT", len(body) - 1)
    assert send().status_code == 413 and len(openai.asked) == 1


def test_the_data_of_each_event_is_read_by_the_sse_rules():
    stream = b'event: response.completed\ndata: {"type":\ndata:  "response.completed",\r\ndata:"n": 1}\n: a comment\n\ndata: [2]\n\n'

    async def read(chunks: list[bytes]) -> list[bytes]:
        async def given():
            for chunk in chunks:
                yield chunk

        return [data async for data in chatgpt_api._data(given())]

    for chunks in ([stream], [stream[i : i + 1] for i in range(len(stream))]):
        # One space after "data:" is dropped and no more; the lines of one event are joined by a newline.
        got = anyio.run(read, chunks)
        assert got == [b'{"type":\n "response.completed",\n"n": 1}', b"[2]"]
        assert json.loads(got[0]) == {"type": "response.completed", "n": 1}


class Closed(Chunks):
    """An answer that records whether the Companion closed it."""

    closed = False

    async def aclose(self) -> None:
        self.closed = True


def test_the_call_to_openai_is_closed_however_its_answer_ends(c, openai):
    # A stream that breaks, an answer with more after the completed event, and a list of models that breaks: none is
    # read to its end, so only the Companion's own close ends each one.
    answers = [Closed(cut(sse(CREATED))), Closed(iter([sse(CREATED, COMPLETED), sse(DELTA)])), Closed(cut(b'{"models": ['))]
    openai.answers = list(answers)
    with c.stream("POST", "/chatgpt/v1/responses", json={**ASK, "stream": True}, headers=FROM) as answer:
        assert b"stream_cut" in b"".join(answer.iter_bytes())
    assert c.post("/chatgpt/v1/responses", json=ASK, headers=FROM).json() == DONE
    assert c.get("/chatgpt/v1/models", headers=FROM).status_code == 502
    assert [answer.closed for answer in answers] == [True, True, True]


def test_a_model_call_gets_its_token_while_the_default_thread_pool_is_busy(signin, openai):
    sign_in(signin, openai)
    free = threading.Event()

    def fill_the_default_pool() -> None:
        loop = asyncio.get_running_loop()
        loop.set_default_executor(ThreadPoolExecutor(1))
        loop.run_in_executor(None, free.wait)

    with api(signin) as c:
        c.portal.call(fill_the_default_pool)
        try:
            answer = within(5, lambda: c.post("/chatgpt/v1/responses", json=ASK, headers=FROM))
        finally:
            free.set()
    assert answer != "still waiting" and answer.status_code == 200


SPREAD = sse(CREATED) + b"event: response.completed\n" + b"".join(b"data: " + line.encode() + b"\n" for line in json.dumps(COMPLETED, indent=1).split("\n")) + b"\n"


@pytest.mark.parametrize("line_end", [b"\n", b"\r\n", b"\r"], ids=["LF", "CRLF", "CR"])
def test_data_spread_over_several_lines_is_one_event_whatever_the_line_ends_and_the_chunks(c, openai, line_end):
    stream = SPREAD.replace(b"\n", line_end)
    openai.answers = [iter([stream]), iter([stream[i : i + 1] for i in range(len(stream))])]
    for _ in range(2):
        answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
        assert answer.status_code == 200 and answer.json() == DONE


def test_an_event_too_large_to_hold_is_a_502_and_not_held(c, openai, monkeypatch):
    monkeypatch.setattr(chatgpt_api, "EVENT_LIMIT", 1000)
    for stream in (sse(CREATED, {"type": "response.output_text.delta", "delta": "x" * 2000}, COMPLETED), iter([b"data: " + b"z" * 600, b"z" * 600, b"\n\n" + sse(COMPLETED)])):
        openai.answers = [stream]
        answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
        assert answer.status_code == 502 and "too large" in answer.json()["detail"]


class Trickle(httpx.AsyncByteStream):
    """An answer that sends a little now and then, so no single read waits long, and ends after five seconds."""

    async def __aiter__(self):
        for _ in range(50):
            await anyio.sleep(0.1)
            yield b": still thinking\n\n"
        yield sse(COMPLETED)


def test_a_call_that_runs_past_its_deadline_is_stopped_even_when_openai_keeps_sending(c, openai, monkeypatch):
    monkeypatch.setattr(chatgpt_api, "DEADLINE", 0.5)
    openai.answers = [Trickle(), Trickle()]
    started = time.monotonic()
    answer = c.post("/chatgpt/v1/responses", json=ASK, headers=FROM)
    assert answer.status_code == 504 and answer.json()["detail"] == chatgpt_api.LONG
    with c.stream("POST", "/chatgpt/v1/responses", json={**ASK, "stream": True}, headers=FROM) as answer:
        got = b"".join(answer.iter_bytes())
    assert json.loads(sse_events(got)[-1]) == {"type": "error", "code": "stream_cut", "message": chatgpt_api.LONG}
    assert time.monotonic() - started < 3


def within(seconds: float, act):
    """What act answers or raises, or "still waiting" when it has done neither after this many seconds."""
    got: list = []

    def run() -> None:
        try:
            got.append(act())
        except Exception as error:  # noqa: BLE001
            got.append(error)

    threading.Thread(target=run, daemon=True).start()
    deadline = time.monotonic() + seconds
    while not got and time.monotonic() < deadline:
        time.sleep(0.01)
    return got[0] if got else "still waiting"


def test_while_another_companion_holds_the_file_the_status_answers_at_once_and_sign_out_says_why_soon(signin, openai, clock, tmp_path):
    sign_in(signin, openai)
    waiting = second(signin, clock)
    with filelock.FileLock(tmp_path / "chatgpt.lock"):
        renewal = threading.Thread(target=within, args=(chatgpt.SHORT_WAIT + 1, waiting.access_token), daemon=True)
        renewal.start()  # waits for the file, then says it is in use
        time.sleep(0.2)
        assert within(1, waiting.status) == {"signedIn": True, "email": "ploy@example.com", "planUsage": True}
        out = within(chatgpt.SHORT_WAIT + 1, waiting.sign_out)
        assert isinstance(out, Unavailable) and str(out) == chatgpt.BUSY and "in use by another Knowsis App" in chatgpt.BUSY
    renewal.join(5)
    assert not renewal.is_alive() and stored(tmp_path)["tokens"]["refresh_token"] == "refresh-1"


def test_while_another_companion_holds_the_file_a_model_call_waits_seconds_and_a_callback_longer(c, signin, openai, clock, tmp_path, monkeypatch):
    monkeypatch.setattr(chatgpt, "LOCK_WAIT", 3)
    monkeypatch.setattr(chatgpt, "SHORT_WAIT", 0.3)
    with filelock.FileLock(tmp_path / "chatgpt.lock"):
        for route in (lambda: c.post("/chatgpt/v1/responses", json=ASK, headers=FROM), lambda: c.get("/chatgpt/v1/models", headers=FROM)):
            answer = within(1.5, route)
            assert answer != "still waiting" and answer.status_code == 503 and answer.json()["detail"] == chatgpt.BUSY
        # A person in the middle of a sign-in is worth the longer wait.
        assert within(1, lambda: second(signin, clock).finish({"state": "x"})) == "still waiting"
    assert openai.asked == []


@pytest.mark.parametrize("then", ["signs out", "signs in as another account"])
def test_a_renewal_the_file_could_not_take_never_comes_back_over_what_another_companion_did_since(signin, openai, clock, tmp_path, then):
    sign_in(signin, openai)
    other = second(signin, clock)
    other.opened, other.browser = [], lambda url: other.opened.append(url) or True
    clock.t += 3600
    with pytest.MonkeyPatch.context() as failing:
        signing.held(failing, float("inf"))
        with contextlib.suppress(Unavailable):  # OpenAI rotated the refresh token and the file could not take it
            signin.access_token()
    assert other.sign_out() is True
    if then == "signs in as another account":
        openai.id_token = {"sub": "user-other", "email": "other@example.com"}
        sign_in(other, openai)
    left = (tmp_path / "chatgpt.json").read_bytes()
    if then == "signs out":
        with pytest.raises(SignInError, match="Sign in with ChatGPT first"):
            signin.access_token()
    else:
        assert signin.access_token() == "access-3" and signin.status()["email"] == "other@example.com"
    assert (tmp_path / "chatgpt.json").read_bytes() == left


# A served Companion whose calls to api.openai.com go to a server on this computer that answers, then says nothing.


class Silent(socketserver.ThreadingTCPServer):
    daemon_threads = allow_reuse_address = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), SilentAnswer)
        self.opened, self.closed, self.sockets = 0, [], []
        self.lists = True  # the list of models is answered at once; False: nothing is


class SilentAnswer(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        server, peer = self.server, self.request
        server.sockets.append(peer)
        data = b""
        while b"\r\n\r\n" not in data:
            data += peer.recv(65536)
        head, _, body = data.partition(b"\r\n\r\n")
        if head.startswith(b"GET /v1/models") and server.lists:
            listed = json.dumps({"models": [{"slug": "gpt-6.1-sol", "visibility": "list"}]}).encode()
            peer.sendall(b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: %d\r\n\r\n%s" % (len(listed), listed))
            return
        while len(body) < int((re.search(rb"(?i)content-length: *(\d+)", head) or [b"", b"0"])[1]):
            body += peer.recv(65536)
        server.opened += 1
        if body and json.loads(body)["model"] == "speaks-first":
            event = sse(CREATED)
            peer.sendall(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n%x\r\n%s\r\n" % (len(event), event))
        try:
            peer.recv(1)  # nothing more is sent, so this returns when the Companion closes the connection
        except OSError:
            pass
        server.closed.append(time.monotonic())


class ToSilent(httpx.BaseTransport, httpx.AsyncBaseTransport):
    """Sends what was meant for api.openai.com to the silent server; the sign-in's own calls stay with the fake."""

    def __init__(self, port: int, fake: httpx.MockTransport, limits: httpx.Limits = httpx.Limits()):
        self.port, self.fake, self.real, self.areal = port, fake, httpx.HTTPTransport(), httpx.AsyncHTTPTransport(limits=limits)

    def _here(self, request: httpx.Request) -> bool:
        if request.url.host == "api.openai.com":
            request.url = request.url.copy_with(scheme="http", host="127.0.0.1", port=self.port)
            return True
        return False

    def handle_request(self, request):
        return self.real.handle_request(request) if self._here(request) else self.fake.handle_request(request)

    async def handle_async_request(self, request):
        assert self._here(request)
        return await self.areal.handle_async_request(request)


@pytest.fixture
def served(signin, openai):
    sign_in(signin, openai)
    upstream = Silent()
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    route = ToSilent(upstream.server_address[1], httpx.MockTransport(openai))
    signin.http, signin.api = httpx.Client(transport=route), httpx.AsyncClient(transport=route)
    listening = socket.socket()
    listening.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(create_app(chatgpt=signin), log_level="warning", lifespan="off", timeout_graceful_shutdown=1))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [listening]}, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.01)
    yield listening.getsockname()[1], upstream
    server.should_exit = True
    for peer in upstream.sockets:
        with contextlib.suppress(OSError):
            peer.shutdown(socket.SHUT_RDWR)
    upstream.shutdown()
    upstream.server_close()
    thread.join(10)


def call(port: int, model: str, stream: bool) -> socket.socket:
    """A model call on a socket of its own, so the test can leave it the way a closed tab does."""
    caller = socket.create_connection(("127.0.0.1", port))
    if model == "the models":
        caller.sendall(b"GET /chatgpt/v1/models HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: %s\r\n\r\n" % KNOWSIS.encode())
        return caller
    body = json.dumps({"model": model, "input": [], "stream": stream}).encode()
    caller.sendall(b"POST /chatgpt/v1/responses HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s" % (KNOWSIS.encode(), len(body), body))
    return caller


def until(seconds: float, done) -> None:
    deadline = time.monotonic() + seconds
    while not done() and time.monotonic() < deadline:
        time.sleep(0.02)


def test_a_caller_that_leaves_a_stream_closes_the_call_to_openai_at_once(served):
    port, upstream = served
    caller = call(port, "speaks-first", True)
    assert caller.recv(4096).startswith(b"HTTP/1.1 200")
    caller.close()
    left = time.monotonic()
    until(3, lambda: upstream.closed)
    assert upstream.closed and upstream.closed[0] - left < 1


def test_silent_model_calls_keep_no_other_route_waiting(served):
    port, upstream = served
    # More calls than the threads of the pool that the Companion's other routes run in (40): fifty without a stream,
    # whose answer never starts, and ten streams that never go on.
    callers = [call(port, "speaks-first", True) if n % 6 == 0 else call(port, "silent", False) for n in range(60)]
    until(10, lambda: upstream.opened == 60)
    assert upstream.opened == 60
    for path in ("/health", "/chatgpt"):
        started = time.monotonic()
        assert httpx.get(f"http://127.0.0.1:{port}{path}", timeout=5).status_code == 200 and time.monotonic() - started < 1
    for caller in callers:
        caller.close()
    until(3, lambda: len(upstream.closed) >= 10)  # the ten streams the callers left
    assert len(upstream.closed) >= 10


@pytest.mark.parametrize(
    "model, stream",
    [("silent", False), ("speaks-first", False), ("silent", True), ("the models", False)],
    ids=["no stream, no answer yet", "no stream, an event so far", "a stream before its first byte", "the list of models"],
)
def test_a_caller_that_leaves_before_openai_s_answer_closes_the_call_to_openai_at_once(served, model, stream):
    port, upstream = served
    upstream.lists = False
    caller = call(port, model, stream)
    until(3, lambda: upstream.opened)
    caller.close()
    left = time.monotonic()
    until(3, lambda: upstream.closed)
    assert upstream.closed and upstream.closed[0] - left < 1


def test_a_caller_that_leaves_while_the_token_is_on_its_way_is_never_sent_to_openai(served, tmp_path):
    port, upstream = served
    with filelock.FileLock(tmp_path / "chatgpt.lock"):  # another Companion holds the sign-in's file
        caller = call(port, "silent", True)
        time.sleep(0.3)
        caller.close()
        time.sleep(0.3)
    time.sleep(1)  # the token comes now, and the caller is gone
    assert upstream.opened == 0


def test_calls_their_callers_left_leave_no_connection_to_openai_open(served, signin, openai):
    port, upstream = served
    # A pool of twenty connections, the size of the calls: before, the list of models waited for a free one.
    signin.api = httpx.AsyncClient(transport=ToSilent(upstream.server_address[1], httpx.MockTransport(openai), httpx.Limits(max_connections=20)))
    callers = [call(port, "silent", False) for _ in range(20)]
    until(5, lambda: upstream.opened == 20)
    for caller in callers:
        caller.close()
    until(3, lambda: len(upstream.closed) == 20)
    assert len(upstream.closed) == 20
    started = time.monotonic()
    listed = httpx.get(f"http://127.0.0.1:{port}/chatgpt/v1/models", headers=FROM, timeout=5)
    assert listed.status_code == 200 and listed.json()["models"][0]["slug"] == "gpt-6.1-sol" and time.monotonic() - started < 1


class Gone:
    """A caller that has left, before the watch for its leaving has read that it did."""

    async def is_disconnected(self) -> bool:
        return True

    async def receive(self) -> dict:
        await anyio.sleep_forever()


def test_nothing_is_sent_to_openai_for_a_caller_already_gone(signin, openai):
    sign_in(signin, openai)
    with pytest.raises(chatgpt_api.Refused):
        anyio.run(chatgpt_api.models, signin, Gone())
    assert openai.asked == []


def watched(seen, *chunks):
    """An answer that notes, as OpenAI sends it, how many plan requests the Companion counts as being answered."""
    seen.append(len(answering))
    yield from chunks


@pytest.mark.parametrize("stream", [False, True], ids=["whole", "stream"])
def test_a_plan_request_counts_as_being_answered_until_its_answer_has_gone_and_never_after(c, openai, stream):
    # The Knowsis App updates itself only between plan requests: one can run for minutes and the Studio never retries it.
    seen = []
    openai.answers = [watched(seen, sse(CREATED, DELTA, COMPLETED)), cut(sse(CREATED)), (500, {"detail": "no"})]
    for _ in range(3):
        c.post("/chatgpt/v1/responses", json={**ASK, "stream": stream}, headers=FROM)
        assert not answering
    c.post("/chatgpt/v1/responses", json={"input": "not a list"}, headers=FROM)  # refused before OpenAI is asked
    assert seen == [1] and not answering
