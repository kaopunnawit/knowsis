# The Knowsis App serves the Studio and shows it in its own window

Status: accepted on 15 Dec 2026. It amends ADR 0001.

The Knowsis App serves the built Knowsis Studio at its own address, `http://127.0.0.1:8780/`, and shows it in a window of its own on the system's web view: WKWebView on macOS and WebView2 on Windows, through pywebview. A person opens the App and uses the Studio there, as in any desktop app. Before this, the App was a helper beside a browser: the Studio at `knowsis.vercel.app` reached it across origins, Chrome asked permission to reach "apps on this device", and Safari could not reach it at all. The owner found that confusing, above all for signing in with ChatGPT. Knowsis Web stays at `knowsis.vercel.app` for phones, for people with only an API key, and for judge mode.

ADR 0001 still holds: Knowsis runs no server of its own. The App's server runs on the person's computer, as the Companion always has.

## Considered options

- Keep the Studio in a browser beside the App. This was rejected because of the permission prompt, the Safari gap, and two programs where people expect one.
- Electron or Tauri. This was rejected because it adds a second runtime and toolchain beside the Python Companion, and Electron adds about 100 MB to the download. pywebview, with the PyObjC frameworks it needs, adds about 8 MB to the Mac App (measured), and the built Studio 7.4 MB more.
- A Chrome `--app` window. This was rejected because it shows a second Dock icon and Chrome's menus, and it needs Chrome.
- The App serves the Studio and opens it in the default browser. This needs no window code and works in Safari, because the page and the App share one origin. It is kept as the fallback for a system where the web view cannot start, such as Windows without WebView2.

## Consequences

- The Studio's origin in the App is `http://127.0.0.1:8780`. The port is part of the origin, so it must never change: a new port would leave every Job and setting behind.
- Browser storage belongs to one origin. Jobs, API keys and settings saved on the website do not appear in the App. Export ZIP and Import ZIP move Jobs one at a time, and keys are typed again. The ChatGPT sign-in is kept by the App, not by the browser, so it carries over.
- The Companion counts its own address as Knowsis, beside the website's origins. A browser sends no Origin header on a GET to a page's own address, so the two routes that spend the ChatGPT plan also accept `Sec-Fetch-Site: same-origin`, which no page can set. The Host check still refuses a domain rebound to 127.0.0.1. A website can do no more through the App's Studio than it could through `knowsis.vercel.app`, which the App already trusted.
- The App serves the Studio's files and its own API at that address and no other page: FastAPI's `/docs` and `/redoc` are off, because any page there is trusted with the plan and with what the Studio stores.
- Whatever program listens on `127.0.0.1:8780` owns that address and what the Studio stored under it: Jobs, API keys and the GitHub token. The App counts only `http://127.0.0.1:8780` as its own, not `localhost` or `[::1]`, and its window must load the Studio only once the App's own server is the one answering.
- The App's Studio is built with `pnpm build:app` and ships inside each App release, so it changes only when the App does. This is the decision, and it takes effect with 0.1.4: from that release the release workflow builds the Studio into the App, and the Apps before it have none. The website changes with every merge.
- Knowsis's Claude (ADR 0006) needs Vercel's `/api`, which the App's Studio does not have. The Companion passes `GET /api/hosted` and `POST /api/anthropic/messages` on to `https://knowsis.vercel.app` as new requests from the person's computer, with no key, no stored body and no log of one, and answers them only to a page of Knowsis. In the App, Knowsis's Claude runs only while the person has connected nothing of their own, so a pitch judge can make a handout with nothing connected, and their own AI runs instead as soon as they sign in with ChatGPT, add a key or connect a local model (the owner's decision of 16 Dec 2026). On the website it always runs. It reaches people with the next App release, since the Studio ships inside each one.
