"""Knowsis's Claude in the Knowsis App (ADR 0006, ADR 0007).

The Studio this App serves has no `/api` of its own, so the Companion passes the website's two routes for Knowsis's
Claude on to knowsis.vercel.app, which adds Knowsis's key there: `GET /api/hosted`, which says whether it runs, and
`POST /api/anthropic/messages`, Claude's Messages API. Each goes out as a new request from this computer, so the
browser's Origin, cookies and placeholder key stay behind. The Companion holds no key and stores and logs no body,
which holds the person's lecture.
"""

from __future__ import annotations

import anyio
import httpx
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse

SITE = "https://knowsis.vercel.app"
WAIT = httpx.Timeout(10, read=600)  # Claude may think for minutes between two events
SENT = ("content-type", "anthropic-version", "anthropic-beta")  # the only headers the site's function uses
RETURNED = ("content-type", "retry-after")
UNREACHABLE = "Knowsis could not reach knowsis.vercel.app. Check the connection, then try again."


async def pass_on(site: httpx.AsyncClient, request: Request, path: str, busy: set[object]) -> Response:
    """The site's answer to `path` for this request's method and body, streamed back with its status. `busy` holds an
    entry until the answer has been sent, so the App does not update in the middle of it (server.answering)."""
    headers = {name: value for name in SENT if (value := request.headers.get(name))}
    busy.add(this := object())
    try:
        sent = site.build_request(request.method, path, headers=headers, content=await request.body() or None)
        reply = await site.send(sent, stream=True)
    except BaseException as error:
        busy.discard(this)
        if isinstance(error, httpx.HTTPError):
            return JSONResponse({"error": {"message": UNREACHABLE}}, status_code=502)
        raise

    async def chunks():
        try:
            async for chunk in reply.aiter_bytes():
                yield chunk
        finally:
            busy.discard(this)
            with anyio.CancelScope(shield=True):  # closed even when the caller that left cancelled this stream
                await reply.aclose()

    return StreamingResponse(chunks(), status_code=reply.status_code, headers={name: value for name in RETURNED if (value := reply.headers.get(name))})
