"""A stand-in for the repository's releases page on GitHub, for the tests and for the workflow's checks of the built
Knowsis App. /latest redirects to /tag/<tag>, as GitHub does, and any other path answers 200. Each path asked for is
kept in `asked`.

As a script it serves until it is stopped, and logs each request: python tests/releases_stand_in.py <port> <tag>
"""

import http.server
import sys
import threading


def serve(tag: str, port: int = 0) -> http.server.ThreadingHTTPServer:
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            server.asked.append(self.path)
            if self.path == "/latest":
                self.send_response(302)
                self.send_header("Location", f"/tag/{tag}")
            else:
                self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.asked = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    serve(sys.argv[2], int(sys.argv[1]))
    threading.Event().wait()
