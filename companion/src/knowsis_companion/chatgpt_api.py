"""Model calls on the person's ChatGPT plan, through the sign-in the Companion keeps (chatgpt.py).

Knowsis Studio sends OpenAI's Responses request here and the Companion sends it on with the person's token, which
never reaches the Studio. Every call is streamed from OpenAI and nothing is stored there (`store: false`), as OpenAI
asks of apps on a person's computer. No request, answer or token is logged.

The calls to OpenAI are async and hold no thread, so a silent model never keeps the Companion's other routes waiting,
and a caller that leaves closes the call to OpenAI at once, with a stream or without.
"""

from __future__ import annotations

import asyncio
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from typing import AsyncIterator, Awaitable

import anyio
import httpx
from starlette.requests import Request

from .chatgpt import NO_PLAN, ChatGPT, SignInError, Unavailable

API = "https://api.openai.com/v1"
# Body fields OpenAI refuses on ChatGPT plan usage (its Sign in with ChatGPT preview page, read 10 Dec 2026). They are
# left out, so a caller that sets a temperature still gets an answer.
UNSUPPORTED = ("background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation", "multi_agent", "previous_response_id", "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs", "top_p", "truncation", "user")
WAIT = httpx.Timeout(30, read=600)  # a model may think for minutes between two events
DEADLINE = 1800  # seconds one model call may take in all: the wait above is per read, and a trickle never trips it
BODY_LIMIT = 64 * 2**20  # bytes of one request from the Studio
EVENT_LIMIT = 32 * 2**20  # bytes of one of OpenAI's events, for a caller that asked for no stream
KEEP_MODELS = 600  # seconds the list of models OpenAI gave last answers for the same sign-in
# Threads for the sign-in's file and its renewals, apart from the pool that the Companion's other routes run in.
SIGN_IN_THREADS = ThreadPoolExecutor(4, thread_name_prefix="chatgpt-sign-in")

AGAIN = "OpenAI did not accept the ChatGPT sign-in. Sign out in Knowsis, then sign in with ChatGPT again."
LATER = "ChatGPT plan usage is not available for now. Try again in a moment."
CLOSED = "OpenAI refused ChatGPT plan usage for this app. Sign out and sign in with ChatGPT again; if it stays, use an API key."
CUT = "OpenAI's answer stopped before it was complete. Try again."
LONG = f"OpenAI's answer took more than {DEADLINE // 60} minutes, so the Companion stopped it. Try again."
SHAPE = 'Send a JSON object whose "input" is a list of items.'
FINITE = "Every number in the request must be finite: JSON has no NaN or Infinity, and OpenAI refuses them."
GONE = "The caller left before OpenAI answered."  # status 499: nobody reads it
# OpenAI's codes for plan usage, with the status it answers them with, in Knowsis's words.
BY_CODE = {
    "subscription_sharing_user_not_eligible": (403, "ChatGPT plan usage is not available for this account or workspace. Use an API key or another Connection."),
    "subscription_sharing_usage_limit_exceeded": (429, "This ChatGPT plan has reached a usage limit for now. See https://chatgpt.com/settings/usage, or use another Connection meanwhile."),
    "subscription_sharing_usage_unavailable": (503, LATER),
    "subscription_sharing_user_unavailable": (503, LATER),
    "subscription_sharing_unsupported_capability": (400, "ChatGPT plan usage does not support something this request asks for: a model, a tool or a kind of input. Choose another model or Connection."),
    "subscription_sharing_route_not_supported": (403, CLOSED),
    "chatpass_v2_scope_not_authorized": (403, CLOSED),
    "chatpass_v2_invalid_authorization_context": (403, CLOSED),
    "subscription_sharing_invalid_user": (401, AGAIN),
}
BY_STATUS = {401: AGAIN, 403: "OpenAI refused ChatGPT plan usage for this request. Use an API key or another Connection.", 503: LATER}


class Refused(Exception):
    """A model call that got no answer: the status to answer with, and a sentence for the person."""

    def __init__(self, status: int, said: str, code: str | None = None, param: str | None = None):
        super().__init__(said)
        self.status, self.code, self.param = status, code, param

    def body(self) -> dict:
        # Both shapes: the Companion's own "detail", and OpenAI's "error", which the Studio's OpenAI client reads.
        return {"detail": str(self), "error": {"message": str(self), "type": "chatgpt_plan", "code": self.code, "param": self.param}}


def _refused(status: int | None, problem: object, token: str, otherwise: str) -> Refused:
    """OpenAI's refusal in Knowsis's words. Its own message is repeated only for a code not known here. Its message,
    code and param are kept only when short and free of the token. `status` is OpenAI's, or None inside a stream."""
    problem = problem if isinstance(problem, dict) else {}
    error = problem["error"] if isinstance(problem.get("error"), dict) else problem
    code, param, message = (error.get(key) if isinstance(error.get(key), str) and len(error[key]) <= 300 and token not in error[key] else None for key in ("code", "param", "message"))
    known = BY_CODE.get(code)
    said = known[1] if known else BY_STATUS.get(status) or otherwise + (f" It said: {message}" if message else "")
    return Refused(status if status and status >= 400 else known[0] if known else 502, said, code, param)


async def _close(answer: httpx.Response) -> None:
    with anyio.CancelScope(shield=True):  # closed even when the caller that left cancelled this call
        await answer.aclose()


async def _json(answer: httpx.Response) -> object:
    """An answer's whole body as JSON, or None when it is something else. The answer is closed either way."""
    try:
        return json.loads(await answer.aread())
    except ValueError:
        return None
    finally:
        await _close(answer)


async def _unless_gone(request: Request, work: Awaitable) -> object:
    """What work answers, unless the caller leaves first: then work is cancelled, and the call to OpenAI with it, as
    Starlette does for a stream once it has begun."""
    failed = None
    async with anyio.create_task_group() as group:
        group.start_soon(_left, request, group.cancel_scope)
        try:
            return await work
        except Exception as error:  # raised after the group, so that it does not come wrapped in an exception group
            failed = error
        finally:
            group.cancel_scope.cancel()
    raise failed or Refused(499, GONE)


async def _left(request: Request, then: anyio.CancelScope) -> None:
    while (await request.receive())["type"] != "http.disconnect":
        pass
    then.cancel()


async def _open(signin: ChatGPT, request: Request, method: str, url: str, body: dict | None = None) -> tuple[httpx.Response, str]:
    """Sends one call with the person's token and answers OpenAI's open 200. A 401 renews the token once, whatever
    this computer's clock says of it, and the call is sent once more; a redirect is never followed. A 401 to a token
    this Companion got in the last minute is answered as it is, so a page that tries again and again does not renew."""
    refused = None
    while True:
        try:
            token = await asyncio.get_running_loop().run_in_executor(SIGN_IN_THREADS, signin.access_token, refused)
        except SignInError as error:
            raise Refused(403 if str(error) == NO_PLAN else 401, str(error)) from None
        except Unavailable as error:
            raise Refused(503, str(error)) from None
        if await request.is_disconnected():  # nothing is sent for a caller who has gone
            raise Refused(499, GONE)
        try:
            answer = await signin.api.send(signin.api.build_request(method, url, json=body, headers={"Authorization": f"Bearer {token}"}, timeout=WAIT), stream=True)
            if answer.status_code == 200:
                return answer, token
            problem = await _json(answer)
        except httpx.HTTPError:
            raise Refused(502, "OpenAI could not be reached. Check the connection, then try again.") from None
        if answer.status_code != 401 or refused or signin.renewed_lately(token):
            raise _refused(answer.status_code, problem, token, f"OpenAI did not take this request ({answer.status_code}).")
        refused = token


async def _chunks(answer: httpx.Response, until: float) -> AsyncIterator[bytes]:
    """The answer's bytes as they arrive; TimeoutError once the call has run past its deadline."""
    chunks = answer.aiter_bytes()
    while True:
        with anyio.fail_after(max(until - anyio.current_time(), 0)):
            chunk = await anext(chunks, None)
        if chunk is None:
            return
        yield chunk


async def _events(answer: httpx.Response, until: float) -> AsyncIterator[bytes]:
    """OpenAI's events as they arrive. A connection that breaks or a call past its deadline ends in an error event,
    after a blank line so that a break in the middle of a line cannot hide it. A caller that leaves closes the call."""
    try:
        async for chunk in _chunks(answer, until):
            yield chunk
    except (httpx.HTTPError, TimeoutError) as error:
        said = LONG if isinstance(error, TimeoutError) else CUT
        yield f"\n\nevent: error\ndata: {json.dumps({'type': 'error', 'code': 'stream_cut', 'message': said})}\n\n".encode()
    finally:
        await _close(answer)


async def _data(chunks: AsyncIterator[bytes]) -> AsyncIterator[bytes]:
    """The data of each event by the SSE rules: its `data:` lines joined by newlines, given at the blank line that
    ends the event. An event of more than EVENT_LIMIT bytes is refused, not held."""
    buffer, data, after_cr = bytearray(), [], False
    async for chunk in chunks:
        chunk, after_cr = chunk[1:] if after_cr and chunk[:1] == b"\n" else chunk, False  # a \r\n split in two
        buffer += chunk
        if len(buffer) + sum(map(len, data)) > EVENT_LIMIT:
            raise Refused(502, "OpenAI's answer was too large for the Companion to read. Try again, or ask for a stream.")
        if b"\n" not in chunk and b"\r" not in chunk:
            continue
        *lines, rest = re.split(rb"\r\n|\r|\n", buffer)
        buffer, after_cr = bytearray(rest), buffer.endswith(b"\r")
        for line in lines:
            if not line and data:
                yield b"\n".join(data)
                data = []
            elif line.startswith(b"data:"):
                data.append(line[6 if line.startswith(b"data: ") else 5 :])


async def _whole(answer: httpx.Response, token: str, until: float) -> dict:
    """The finished response, for a caller that asked for no stream. An incomplete one is an answer too, as from
    OpenAI's API without a stream: the caller reads why it stopped (a length limit, a content filter).

    On plan usage OpenAI may end with an empty `output`, having sent each item in an event of its own (seen with
    reasoning on, 13 Dec 2026). The response then gets those items, in OpenAI's order."""
    items: dict[int, object] = {}
    try:
        async for data in _data(_chunks(answer, until)):
            try:
                event = json.loads(data)
            except ValueError:
                continue
            kind = event.get("type") if isinstance(event, dict) else None
            if kind == "response.output_item.done" and isinstance(event.get("output_index"), int) and isinstance(event.get("item"), dict):
                items[event["output_index"]] = event["item"]
            if kind in ("response.completed", "response.incomplete") and isinstance(event.get("response"), dict):
                response = event["response"]
                return response if response.get("output") or not items else {**response, "output": [items[at] for at in sorted(items)]}
            if kind in ("response.failed", "error"):
                raise _refused(None, event.get("response") if kind != "error" else event, token, "OpenAI could not finish this answer.")
    except httpx.HTTPError:
        pass
    except TimeoutError:
        raise Refused(504, LONG) from None
    finally:
        await _close(answer)
    raise Refused(502, CUT)


def _finite(number: str) -> float:
    if not math.isfinite(value := float(number)):  # NaN, Infinity and 1e999: OpenAI's JSON has none of them
        raise Refused(400, FINITE)
    return value


async def responses(signin: ChatGPT, request: Request) -> dict | AsyncIterator[bytes]:
    """One Responses call on the person's plan: OpenAI's events when the caller asked for a stream, else the response.
    The request is read and checked before any token is taken."""
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > BODY_LIMIT:
            raise Refused(413, f"This request is larger than {BODY_LIMIT // 2**20} MB, the most the Companion sends to OpenAI.")
    try:
        body = json.loads(raw, parse_constant=_finite, parse_float=_finite)
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict) or not isinstance(body.get("input"), list):
        raise Refused(400, SHAPE)
    if any(isinstance(item, dict) and item.get("role") == "system" for item in body["input"]):
        raise Refused(400, 'Put system text in "instructions": OpenAI refuses an input item whose role is "system" on ChatGPT plan usage.')
    until = anyio.current_time() + DEADLINE
    sent = {key: value for key, value in body.items() if key not in UNSUPPORTED} | {"store": False, "stream": True}
    stream = body.get("stream") is True

    async def call() -> object:
        answer, token = await _open(signin, request, "POST", f"{API}/responses", sent)
        return answer if stream else await _whole(answer, token, until)

    answer = await _unless_gone(request, call())
    return _events(answer, until) if stream else answer


async def models(signin: ChatGPT, request: Request) -> dict:
    """The models OpenAI lists for the signed-in account. Each page load of Knowsis asks for them, so the list OpenAI
    gave last answers for KEEP_MODELS seconds, while the account and its sign-in are the ones it came with."""
    async def owner() -> tuple[str, float] | None:
        try:
            return await asyncio.get_running_loop().run_in_executor(SIGN_IN_THREADS, signin.list_owner)
        except Unavailable:
            return None  # the call below says why

    whose = await owner()
    kept = signin.listed
    if whose and kept and kept[0] == whose and signin.now() < kept[1]:
        return kept[2]

    async def call() -> object:
        return await _json((await _open(signin, request, "GET", f"{API}/models"))[0])

    try:
        listed = await _unless_gone(request, call())
    except httpx.HTTPError:
        listed = None
    if not isinstance(listed, dict) or not isinstance(listed.get("models"), list):
        raise Refused(502, "OpenAI's list of models could not be read. Try again in a moment.")
    answer = {"models": [model for model in listed["models"] if isinstance(model, dict) and model.get("visibility") == "list"]}
    # Kept only when there is something to show, and when the sign-in is still the one the call began with: the token
    # is read after the owner, so a sign-in that changed meanwhile would file this list under the wrong one.
    if whose and answer["models"] and await owner() == whose:
        signin.listed = (whose, signin.now() + KEEP_MODELS, answer)
    return answer
