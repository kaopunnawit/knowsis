"""A stand-in for the repository's releases page on GitHub, for the tests and for the workflow's checks of the built
Knowsis App. /latest redirects to /tag/<tag>, as GitHub does. /download/<tag>/<name> sends the file of that name from
`files` (with its length), or answers 200 with nothing when there is none (also for any other tag); any other path
answers 200. With `short`, a file is sent half-way after its whole length, as a download that breaks does. Each path
asked for is kept in `asked`.

As a script it serves until it is stopped, and logs each request:
python tests/releases_stand_in.py <port> <tag> [<folder of the files to serve> [short]]
"""

import http.server
import sys
import threading
from pathlib import Path


def serve(
    tag: str, port: int = 0, files: dict[str, bytes] | None = None, short: bool = False
) -> http.server.ThreadingHTTPServer:
    download = f"/download/{tag}/"

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            server.asked.append(self.path)
            body = b""
            if self.path == "/latest":
                self.send_response(302)
                self.send_header("Location", f"/tag/{tag}")
            else:
                self.send_response(200)
                body = (files or {}).get(self.path.removeprefix(download), b"") if self.path.startswith(download) else b""
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body[: len(body) // 2] if short else body)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.asked = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    folder = Path(sys.argv[3]) if len(sys.argv) > 3 else None
    serve(
        sys.argv[2],
        int(sys.argv[1]),
        {p.name: p.read_bytes() for p in folder.iterdir()} if folder else None,
        short=sys.argv[4:] == ["short"],
    )
    threading.Event().wait()
