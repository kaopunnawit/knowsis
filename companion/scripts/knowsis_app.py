"""The Knowsis App as one downloaded program: started with no arguments, it serves and opens Knowsis Studio.

A build with the Studio in it (ADR 0007) serves that Studio at its own address and shows it in a window of its own, on
the system's web view, and closing that window, or Quit, stops the App. Where no web view can start (Windows without
WebView2, a Mac over ssh), it opens that Studio in the default browser and says so in its console, and closing the
console stops it. With arguments it is `knowsis-companion` (for example `transcribe`), with no window.

A build without the Studio opens the website instead. On Windows it runs in a console window, which says it is
running, and closing that window stops it. A Mac app has no console, so on macOS a small window says the same, and
closing it, or Quit, stops the server and the App. On a Mac it opens the website in Chrome, Edge or Firefox, never in
Safari: Safari blocks the website's https page from the App's http://127.0.0.1 as mixed content (#435).

The built App asks, with a pop-up, whether to update to a newer release: when it starts and every 24 hours after, from
its GitHub releases. On a Mac, Yes downloads the release, starts the copy once on a spare port to prove it runs, swaps it in for this App
in one step and starts it, and keeps this App until the new one answers (class Update); where that cannot be done, Yes
opens the download in the browser.
On Windows, Yes opens the download in the browser. The Companion from source updates with git.
"""

import contextlib
import ctypes
import enum
import http.client
import json
import multiprocessing
import os
import plistlib
import queue
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import unicodedata
import urllib.request
import webbrowser
from pathlib import Path

import knowsis_companion
from knowsis_companion.cli import main

STUDIO = "https://knowsis.vercel.app"
# The App's releases on GitHub. A variable, so that the workflow's checks of the built App never reach GitHub.
RELEASES = os.environ.get("KNOWSIS_APP_RELEASES", "https://github.com/kaopunnawit/knowsis/releases")
DAY = 24 * 60 * 60
TIMEOUT = 10  # seconds a check waits for GitHub
UPDATE_TITLE = "Knowsis App update"
STOP_WAIT = 15  # seconds the server has to stop, so that the new App finds its port free
START_WAIT = 60  # seconds the new App has to answer on that port before the update is undone
BUSY_WAIT = 5 * 60  # seconds the update waits, once it is ready to swap, for the Studio's work to end
BUNDLE_ID = "io.github.kaopunnawit.knowsis"
UPDATE_YES = "Yes downloads the update and restarts the Knowsis App. Anything it is transcribing or answering for the Studio stops."
DOWNLOAD_YES = "Yes opens the download in your browser. When it has finished, close this Knowsis App and open the new one."
BROWSER = "The download is opening in your browser. When it has finished, close this Knowsis App and open the new one."
WHERE_MAC = "This Knowsis App cannot replace itself where it is. Move it into your Applications folder and open it from there."
CANNOT_CHANGE = "This account cannot change your Applications folder, so this Knowsis App cannot replace itself."
NOT_ALLOWED = "macOS did not let this Knowsis App replace itself."
NOT_INSTALLED = "The update could not be installed."
# Nothing on this Mac was changed by what follows, so the browser is not offered: the download is what failed.
INCOMPLETE = (
    "The update did not download completely: the connection may have broken, GitHub may not have the file, or this Mac "
    "may be out of room. Nothing was changed. It asks again within a day."
)
NOT_THE_APP = (
    "The downloaded update did not pass its check, so nothing was changed. It asks again within a day. If that fails "
    "too, the release itself may be at fault."
)
BUSY = "The Knowsis App is working for the Studio right now, so it did not update. It asks again at the next check."
CLOSED = "The window was closed, so the update stopped before it changed anything."
NOT_STARTED = "The update did not start, so the old Knowsis App is back where it was. Close this window and open Knowsis App again."
NOT_PUT_BACK = (
    "The update did not start, and the old Knowsis App could not be put back where it was. The releases page is opening "
    "in your browser, for an earlier release."
)
KEPT = " The old App is kept in the hidden folder {}, in the folder that holds Knowsis App. In Finder, Command-Shift-Period shows hidden folders."
RUNNING = f"The Knowsis App is running on this computer. Use it in Knowsis Studio: {STUDIO}"
STOP = "Close this window to stop it."
# A Mac that gave up its window has no event loop: the Dock's Quit and an update's Yes cannot reach the App. SIGINT and
# SIGTERM still end it, with its transcriptions (uvicorn shuts down), and Force Quit ends it at once.
STOP_MAC_BROWSER = "Press Control-C in this Terminal to stop it. The Dock's Quit does not work in this mode: Force Quit (Option-Command-Esc) does."
TITLE = "Knowsis"
# Where the App's own window could not start: Windows without WebView2 or with a broken one, or a Mac with no screen.
IN_BROWSER = "The Knowsis App is running on this computer. It could not open its own window, so Knowsis Studio opens in your browser: {}"
WEBVIEW2 = "To have its window, install Microsoft Edge WebView2 Runtime from Microsoft, then open the Knowsis App again."
LOAD_WAIT = 30  # seconds the window has to show the Studio before the App opens it in the browser instead
FORWARD_WAIT = 3  # seconds a second start on Windows looks for the first App's window, which may not be up yet
ANOTHER_APP = (
    "Another Knowsis App, or the Companion, is already running on this computer, so this one could not start. "
    "Quit the other one, then open Knowsis App again."
)
# The window is the Studio: a restart closes it, and the Studio's own work stops too. pywebview's pop-up on a Mac has the
# buttons OK and Cancel.
WINDOW_YES = "OK downloads the update and restarts the Knowsis App, which stops anything it is making or transcribing. If it is making something now, choose Cancel: it asks again within a day."
STOPPED = "The Knowsis App has stopped. Another Knowsis App or Companion may be running already. Close this window."
STOPPED_BY_UPDATE = "The Knowsis App has stopped."
SAFARI_NOT_YET = "Knowsis Studio reaches the Knowsis App from Chrome, Edge or Firefox, not from Safari yet"
MAC = (
    f"{SAFARI_NOT_YET}, so it opens in one of them. If Chrome asks to let the Studio look for and connect to devices "
    "on your local network, allow it."
)
NO_BROWSER = f"{SAFARI_NOT_YET}, and none of them is on this Mac. Install one, then click Open Knowsis Studio."
# By bundle id, in this order unless the person's default browser is one of them.
MAC_BROWSERS = ["com.google.Chrome", "com.microsoft.edgemac", "org.mozilla.firefox"]
# AppKit's answer to which app opens web links, through osascript's JavaScript.
DEFAULT_BROWSER = (
    "ObjC.import('AppKit'); $.NSBundle.bundleWithURL($.NSWorkspace.sharedWorkspace"
    f".URLForApplicationToOpenURL($.NSURL.URLWithString('{STUDIO}'))).bundleIdentifier.js"
)


def on_screen() -> bool:
    """Whether macOS lets this process draw a window. Where it cannot (over ssh, for example), Tk ends the process
    instead of raising an error, so the App asks first."""
    quartz = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    quartz.CGSessionCopyCurrentDictionary.restype = ctypes.c_void_p
    return bool(quartz.CGSessionCopyCurrentDictionary())


def studio() -> bool:
    """Opens Knowsis Studio and says whether a browser took it: on a Mac in Chrome, Edge or Firefox, the person's
    default first if it is one of them, and never in Safari; elsewhere in the default browser."""
    if sys.platform != "darwin":
        return webbrowser.open(STUDIO)
    default = subprocess.run(["osascript", "-l", "JavaScript", "-e", DEFAULT_BROWSER], capture_output=True, text=True)
    for browser in sorted(MAC_BROWSERS, key=lambda b: b != default.stdout.strip()):
        # open fails, and opens nothing, when no app on this Mac has that bundle id.
        if subprocess.run(["open", "-b", browser, STUDIO], capture_output=True).returncode == 0:
            return True
    return False


def bundled() -> Path | None:
    """The Studio the App serves at its own address: the one built into the App (PyInstaller --add-data <it>:studio),
    or, run from source, the folder KNOWSIS_STUDIO names (`pnpm build:app` makes apps/web/dist-app). None without one."""
    if getattr(sys, "frozen", False):
        folder = Path(sys._MEIPASS, "studio")
    elif os.environ.get("KNOWSIS_STUDIO"):
        folder = Path(os.environ["KNOWSIS_STUDIO"])
    else:
        return None
    return folder if (folder / "index.html").is_file() else None


def numbers(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def newer() -> str | None:
    """The version of the newest Knowsis App release when it is newer than this one, else None, also when GitHub
    cannot be reached. GitHub sends /releases/latest on to .../releases/tag/app-v<version>, so the address says which
    release is the newest and no page is read."""
    try:
        with urllib.request.urlopen(f"{RELEASES}/latest", timeout=TIMEOUT) as reply:
            tag = reply.geturl().rsplit("/", 1)[-1]
    except (OSError, ValueError, http.client.HTTPException):  # ValueError: an address with no scheme, as a mistyped KNOWSIS_APP_RELEASES
        return None
    version = re.fullmatch(r"app-v(\d+(?:\.\d+)*)", tag)
    if version and numbers(version[1]) > numbers(knowsis_companion.__version__):
        return version[1]
    return None


def check_for_updates(ask) -> None:
    """In the built App only: from a thread, calls ask(version) when a newer release is out, once the App has started
    and then every 24 hours while it stays open. The Companion from source updates with git."""
    if not getattr(sys, "frozen", False):
        return

    def check() -> None:
        while True:
            version = newer()
            if version and not busy():  # the next check asks, so nothing the App is doing is cut short
                ask(version)
            time.sleep(DAY)

    threading.Thread(target=check, daemon=True).start()


def available(version: str) -> str:
    return f"Knowsis App {version} is available. You have {knowsis_companion.__version__}."


def question(version: str) -> str:
    return f"{available(version)} Update it now?"


def download(version: str) -> str:
    """The file of the release the pop-up named, not of the newest one: a pop-up can stay open for hours."""
    return f"{RELEASES}/download/app-v{version}/{'KnowsisApp-mac.dmg' if sys.platform == 'darwin' else 'KnowsisApp.exe'}"


def busy() -> bool:
    """Whether the App is working for the Studio: a transcription runs, a ChatGPT plan or Knowsis's Claude answer is on its way, or a PDF is being made."""
    from knowsis_companion.server import answering, in_use

    return bool(in_use or answering)


def installed() -> Path:
    """What an update replaces: the bundle, from .../Knowsis App.app/Contents/MacOS/Knowsis App."""
    return Path(sys.executable).parents[2]


def staging(bundle: Path) -> Path:
    """A hidden folder beside the App for the copy and then, until the update is proved, the old App (codesign takes
    only a folder named .app for a bundle, so the copy is not named .new)."""
    return bundle.parent / f".{bundle.stem}-update"


def remove_leftovers() -> None:
    """After an update that was cut short: removes the App it set aside, or half-copied, beside this one, and its
    temporary folder, whose disk image it detaches first. Only the built App: the Companion from source has no update.
    Not the App an update started (it carries the update's token): the old App removes the folder when the update has
    worked, and the next ordinary start does when it has not."""
    if not getattr(sys, "frozen", False) or sys.platform != "darwin":  # only a Mac App updates in place
        return
    if "KNOWSIS_UPDATE" in os.environ:
        return  # an update is still proving this App, and the old App it may need to put back is in that folder
    stage = staging(installed())
    stop_inside(stage)  # a copy that was being proved when a kill ended its App is still serving
    shutil.rmtree(stage, ignore_errors=True)
    for folder in Path(tempfile.gettempdir()).glob("knowsis-update-*"):
        subprocess.run(["hdiutil", "detach", "-force", folder / "image"], capture_output=True)
        shutil.rmtree(folder, ignore_errors=True)


def tool(*command) -> None:
    subprocess.run([str(part) for part in command], check=True, capture_output=True)


def listening(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def served(port: int) -> str | None:
    """The version the App on `port` says it is, or None when nothing answers as an App."""
    try:
        with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as health:
            health.request("GET", "/health")
            return str(json.loads(health.getresponse().read())["version"])
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        return None


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def exchange(first: Path, second: Path) -> None:
    """Swaps two paths in one step (macOS renamex_np with RENAME_SWAP): the App's name never has nothing at it."""
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renamex_np(os.fsencode(first), os.fsencode(second), 2):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), str(first))


def stop_inside(folder: Path, token: str = "") -> None:
    """Stops the other processes whose program is in `folder` (their ps line begins with its path) and, with a token,
    that have it in their environment (ps eww shows it). A browser the new App started has it too, and is not in the App.
    macOS may spell an accented letter of the path either way (é, or e and its accent), so both spellings count."""
    prefix = tuple(os.fsencode(unicodedata.normalize(form, str(folder))) + b"/" for form in ("NFC", "NFD"))
    for line in subprocess.run(["ps", "eww", "-ax", "-o", "pid=,command="], capture_output=True).stdout.splitlines():
        pid, _, command = line.strip().partition(b" ")
        if command.lstrip().startswith(prefix) and token.encode() in command and int(pid) != os.getpid():
            with contextlib.suppress(OSError):
                os.kill(int(pid), signal.SIGTERM)


class State(enum.Enum):
    DOWNLOADING = "downloading"
    INSTALLING = "installing"
    WAITING = "waiting"
    RESTARTING = "restarting"
    COULD_NOT = "could not"


class Fallback(Exception):
    """This Mac does not let the App update itself and nothing has changed: the download opens in the browser."""


class Failed(Exception):
    """The update failed: the browser would fetch the same file."""


class Update:
    """One update in place on a Mac, as the line of text that says where it is: DOWNLOADING (with a percentage),
    INSTALLING, WAITING (for the Studio's work to end), RESTARTING, or COULD_NOT. Everything up to the swap leaves the
    installed App as it was. The swap is one exchange, so the App's name always has a whole App at it; the old App is
    kept in the staging folder until the new one answers on the port, and put back if it does not. `finished` is the new
    App answering: this one may quit."""

    def __init__(self, server, report=lambda line: None):
        self.server, self.report = server, report
        self.state, self.percent, self.version, self.reason = None, 0, "", ""
        self.finished, self.worker, self.closed = False, None, False  # closed: the person closed the window

    @property
    def line(self) -> str:
        return {
            State.DOWNLOADING: f"Downloading Knowsis App {self.version}: {self.percent}%",
            State.INSTALLING: f"Installing Knowsis App {self.version}.",
            State.WAITING: f"Waiting for the Studio's work to finish, to install Knowsis App {self.version}.",
            State.RESTARTING: "Restarting the Knowsis App.",
            State.COULD_NOT: self.reason,
        }[self.state]

    def set(self, state: State, percent: int = 0, reason: str = "") -> None:
        self.state, self.percent, self.reason = state, percent, reason
        self.report(self.line)

    @property
    def running(self) -> bool:
        return self.worker is not None and self.worker.is_alive()

    @property
    def committed(self) -> bool:
        """Whether the exit must wait: from the copy to the end the update runs what an exit would cut short."""
        return self.running and self.state in (State.INSTALLING, State.WAITING, State.RESTARTING)

    def start(self, version: str) -> None:
        if not self.running:
            self.worker = threading.Thread(target=self.run, args=(version,), daemon=True)
            self.worker.start()

    def run(self, version: str) -> None:
        self.version, self.finished = version, False
        self.set(State.DOWNLOADING)
        try:
            self.install()
        except Exception as error:
            print(f"The update was not done in place: {error!r}", flush=True)
            if not isinstance(error, (Failed, Fallback)):
                traceback.print_exc()  # an error this code did not expect: the log says where
            if isinstance(error, Failed):
                self.set(State.COULD_NOT, reason=error.args[0])
                return
            reason = error.args[0] if isinstance(error, Fallback) else NOT_INSTALLED
            self.set(State.COULD_NOT, reason=f"{reason} {BROWSER}")
            webbrowser.open(download(version))

    def idle(self) -> None:
        if busy():
            raise Failed(BUSY)

    def ready(self) -> None:
        """Just before the swap, with nothing changed yet: gives the Studio's work BUSY_WAIT to end, and stops if the window was closed."""
        if busy():
            self.set(State.WAITING)
            end = time.monotonic() + BUSY_WAIT
            while busy() and not self.closed and time.monotonic() < end:
                time.sleep(0.5)
            self.set(State.INSTALLING)
        if self.closed:
            raise Failed(CLOSED)
        self.idle()

    def fetch(self, to: Path) -> None:
        """The release's file for this system into `to`, with the progress in 5% steps, and its size checked."""
        try:
            with urllib.request.urlopen(download(self.version), timeout=TIMEOUT) as reply, to.open("wb") as out:
                total, got = int(reply.headers.get("Content-Length") or -1), 0
                while chunk := reply.read(1 << 20):
                    out.write(chunk)
                    got += len(chunk)
                    if total > 0 and got * 100 // total // 5 * 5 != self.percent:
                        self.set(State.DOWNLOADING, got * 100 // total // 5 * 5)
        except (OSError, http.client.HTTPException) as error:
            raise Failed(INCOMPLETE) from error
        if got != total:
            raise Failed(INCOMPLETE)

    def genuine(self, app: Path) -> None:
        """Whether the App at `app` is whole, signed, this project's, and the version the pop-up named."""
        try:
            tool("codesign", "--verify", "--deep", "--strict", app)
            info = plistlib.loads((app / "Contents" / "Info.plist").read_bytes())
            ours = info["CFBundleIdentifier"] == BUNDLE_ID and info["CFBundleShortVersionString"] == self.version
        except Exception:  # an image that holds anything else, or a file that is not what it says
            ours = False
        if not ours:
            raise Failed(NOT_THE_APP)

    def proves(self, app: Path) -> None:
        """Runs the copy as `serve` on a spare port (with arguments the App has no window and opens no browser) until
        it serves the version the pop-up named. A release that cannot start, or is not what it says, ends here."""
        port = free_port()
        command = [app / "Contents" / "MacOS" / Path(sys.executable).name, "serve", "--port", port]
        env = {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"}  # as for the new App: not the files this one unpacked
        try:
            spare = subprocess.Popen([str(c) for c in command], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError as error:
            raise Failed(NOT_THE_APP) from error
        try:
            end = time.monotonic() + START_WAIT
            while (version := served(port)) is None:
                if spare.poll() is not None or time.monotonic() > end:
                    raise Failed(NOT_THE_APP)
                time.sleep(0.25)
            if version != self.version:
                raise Failed(NOT_THE_APP)
        finally:
            spare.terminate()
            try:
                spare.wait(STOP_WAIT)
            except subprocess.TimeoutExpired:
                spare.kill()
                spare.wait()

    def install(self) -> None:
        bundle = installed()
        if bundle.suffix != ".app" or "/AppTranslocation/" in str(bundle):
            raise Fallback(WHERE_MAC)  # macOS runs an App that was never moved from a download from a read-only copy
        if not os.access(bundle.parent, os.W_OK):
            raise Fallback(CANNOT_CHANGE if bundle.parent.name == "Applications" else WHERE_MAC)
        self.idle()
        stage = staging(bundle)
        new = stage / bundle.name
        with tempfile.TemporaryDirectory(prefix="knowsis-update-", ignore_cleanup_errors=True) as work:
            image, mount = Path(work, "KnowsisApp-mac.dmg"), Path(work, "image")
            self.fetch(image)
            self.set(State.INSTALLING)
            mount.mkdir()
            shutil.rmtree(stage, ignore_errors=True)
            try:
                tool("hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mount, image)
            except subprocess.CalledProcessError as error:
                raise Failed(NOT_THE_APP) from error
            try:
                try:
                    (source,) = mount.glob("*.app")
                except ValueError as error:
                    raise Failed(NOT_THE_APP) from error
                self.genuine(source)
                stage.mkdir()
                tool("ditto", source, new)
                self.proves(new)
                self.genuine(new)  # the copy that is swapped in, not only the image it came from, and still whole after it ran
                self.ready()
            except BaseException:
                shutil.rmtree(stage, ignore_errors=True)
                raise
            finally:
                if subprocess.run(["hdiutil", "detach", str(mount)], capture_output=True).returncode:
                    subprocess.run(["hdiutil", "detach", "-force", str(mount)], capture_output=True)
        try:
            exchange(new, bundle)
        except OSError as error:
            shutil.rmtree(stage, ignore_errors=True)
            raise Fallback(NOT_ALLOWED) from error
        self.set(State.RESTARTING)
        # From here the old App's own files, at its path, are the new build's: PyInstaller reads each module from its
        # archive by that path, so everything below uses only modules this process imported before the exchange.
        token = os.urandom(8).hex()
        try:
            self.stop_server()
            # PYINSTALLER_RESET_ENVIRONMENT: the new App must not reuse the files this one unpacked.
            tool("open", "-n", "--env", "PYINSTALLER_RESET_ENVIRONMENT=1", "--env", f"KNOWSIS_UPDATE={token}", "--env", f"KNOWSIS_PORT={self.server.config.port}", bundle)
            end = time.monotonic() + START_WAIT
            while served(self.server.config.port) != self.version:
                if time.monotonic() > end:
                    raise TimeoutError("the new App did not answer")
                time.sleep(0.5)
        except Exception as error:
            print(f"The new App did not start: {error!r}", flush=True)
            stop_inside(bundle, token)
            try:
                exchange(new, bundle)  # the old App at its name again, the new one in the staging folder
            except OSError as back:
                webbrowser.open(RELEASES)  # not the download: that release is what just failed
                kept = KEPT.format(stage.name) if new.exists() else ""  # the new App may have removed it
                raise Failed(NOT_PUT_BACK + kept) from back
            shutil.rmtree(stage, ignore_errors=True)
            raise Failed(NOT_STARTED) from error
        shutil.rmtree(stage, ignore_errors=True)  # the new App may have removed it already
        self.finished = True

    def stop_server(self) -> None:
        """Stops the server and waits until it has let go of its port, which the new App needs."""
        self.server.should_exit = True
        end = time.monotonic() + STOP_WAIT
        while listening(self.server.config.port):
            if time.monotonic() > end:
                raise TimeoutError("the server did not stop")
            time.sleep(0.1)


def ask_in_console(version: str) -> None:
    """Windows: the words in the console and a Yes or No box in front; Yes opens the download. A Mac with no window: the link."""
    if sys.platform == "darwin":
        print(f"{available(version)} Download it: {download(version)}", flush=True)
        return
    words = f"{available(version)} Download it now?\n\n{DOWNLOAD_YES}"
    print(words, flush=True)
    yes_no, question_icon, in_front, yes = 0x4, 0x20, 0x40000, 6
    if ctypes.windll.user32.MessageBoxW(None, words, UPDATE_TITLE, yes_no | question_icon | in_front) == yes:
        webbrowser.open(download(version))


def ask_in_window(root, version: str) -> bool:
    from tkinter import messagebox

    return messagebox.askyesno(UPDATE_TITLE, question(version), detail=UPDATE_YES, parent=root)


def port() -> int:
    """KNOWSIS_PORT: another port than the Knowsis App's, for a check of a built App beside the one a person uses. The
    port is part of the Studio's origin, so the Studio there has storage of its own."""
    return int(os.environ.get("KNOWSIS_PORT") or 8780)


def console(why: str = "") -> int:
    folder = bundled()
    here = f"http://127.0.0.1:{port()}/"
    if folder:  # its own window could not start: the Studio it serves, in the default browser
        print(IN_BROWSER.format(here))
        if why:
            print(why)
        if sys.platform == "win32":
            # A built App hides its console when it starts (PyInstaller --hide-console): here it says how to stop it.
            ctypes.windll.user32.ShowWindow(ctypes.windll.kernel32.GetConsoleWindow(), 5)  # SW_SHOW
    else:
        print(RUNNING)
    print(STOP_MAC_BROWSER if folder and sys.platform == "darwin" else STOP)
    if sys.platform == "darwin" and not folder:  # a Mac where the App cannot draw its window, as over ssh
        print(MAC)
    print(flush=True)
    # After the server has had a moment to start, so the Studio finds it on its first look.
    threading.Timer(2, (lambda: webbrowser.open(here)) if folder else studio).start()
    check_for_updates(ask_in_console)
    return main(["serve", "--port", str(port()), *(["--studio", str(folder)] if folder else [])])


def no_window() -> str | None:
    """None when the Studio can open in the App's own window: on a Mac with a screen, in WKWebView; on Windows in
    WebView2, without which pywebview would use Internet Explorer's engine, which cannot run the Studio. Otherwise what
    the console says about why it cannot."""
    try:
        import webview  # noqa: F401

        if sys.platform == "win32":
            from webview.platforms import winforms

            return None if winforms.renderer == "edgechromium" else WEBVIEW2
    except Exception as error:  # pywebview, or on Windows .NET or pythonnet, could not load
        return f"Why: {error!r}"
    return None if sys.platform == "darwin" and on_screen() else ""


def knowsis_window() -> int:
    """The App's own window on Windows: titled Knowsis and made by pywebview's .NET form (pywebview names no class of
    its own, so it has Windows Forms' "WindowsForms10..."). Another program's window can bear the title, as an Explorer
    folder named Knowsis does. 0 when there is none."""
    user32, found = ctypes.windll.user32, 0
    while found := user32.FindWindowExW(None, found, None, TITLE):
        kind = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(found, kind, len(kind))
        if kind.value.startswith("WindowsForms10."):
            return found
    return 0


def forward() -> None:
    """For a person who opened the App again while it ran, on Windows, where a second double-click starts a second App,
    often while the first is still unpacking: brings the first App's window to the front, as it is (a maximized window
    stays so), or, when that App has no window (it is in its browser fallback), opens the Studio it serves in the
    browser. A Mac shows the one that runs."""
    if sys.platform != "win32":
        return
    user32, end = ctypes.windll.user32, time.monotonic() + FORWARD_WAIT
    while not (shown := knowsis_window()) and time.monotonic() < end:
        time.sleep(0.1)
    if shown:
        user32.ShowWindow(shown, 9 if user32.IsIconic(shown) else 5)  # SW_RESTORE only for a minimized one; SW_SHOW
        user32.SetForegroundWindow(shown)
    else:
        webbrowser.open(f"http://127.0.0.1:{port()}/")


def mac_delegate() -> None:
    """The Mac window's delegate becomes a subclass of pywebview's, which keeps its methods. A web view whose page
    process has ended (out of memory, say) draws nothing until it loads again, so it reloads the Studio at once.
    pywebview's file panel chooses only files, so the Studio's "Choose a folder" (an input with webkitdirectory) got
    nothing: for such an input the panel chooses a folder, and WebKit hands the page every file in it with its path in
    the folder, as Safari does. A subclass, so that method keeps the signature of its completion handler, which PyObjC
    needs to call it."""
    from webview.platforms.cocoa import BrowserView

    class Delegate(BrowserView.BrowserDelegate):
        def webViewWebContentProcessDidTerminate_(self, webview):
            webview.reload()

        def webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler_(self, webview, parameters, frame, handler):
            import AppKit
            import objc

            if not parameters.allowsDirectories():
                return objc.super(Delegate, self).webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler_(
                    webview, parameters, frame, handler
                )
            panel = AppKit.NSOpenPanel.openPanel()
            panel.setCanChooseDirectories_(True)
            panel.setCanChooseFiles_(False)
            handler(panel.URLs() if panel.runModal() == AppKit.NSModalResponseOK else None)

    BrowserView.BrowserDelegate = Delegate


def studio_window(studio: Path) -> int:
    """The Studio the App serves, in the App's own window (pywebview). Closing the window, or Quit, stops the server and
    the transcriptions it runs. On a Mac an update is asked about in a pop-up of the window and installed in place (class
    Update), its progress in the window's title; on Windows a message box asks and Yes opens the download, as before.
    A window that shows no page (a broken WebView2) gives way to the browser, as where no web view loads at all."""
    import webview

    from knowsis_companion.server import PAGE, end_transcriptions, server

    if sys.platform == "darwin":  # WKWebView prints no page in a frame, which is how the Studio prints: the App does
        from knowsis_companion.mac_pdf import make_pdf

        mac_delegate()
    companion = server(port=port(), studio=studio, pdf=make_pdf if sys.platform == "darwin" else None)
    serving = threading.Thread(target=companion.run, daemon=True)
    serving.start()
    while not companion.started and serving.is_alive():  # so that the window's first load finds the Studio
        time.sleep(0.05)
    webview.settings["ALLOW_DOWNLOADS"] = True  # a download asks where to save, in Downloads, and the Studio stays open
    # No larger than the main screen, which on a laptop at 125 or 150% holds less than 1280 x 860.
    width, height = 1280, 860
    for screen in webview.screens[:1]:
        width, height = min(width, int(screen.width * 0.9)), min(height, int(screen.height * 0.9))
    # text_select: pywebview stops the page's text from being selected unless told otherwise.
    if serving.is_alive():
        window = webview.create_window(TITLE, f"http://127.0.0.1:{port()}/", width=width, height=height, text_select=True)
    elif served(port()) == knowsis_companion.__version__:  # this App, opened again: the one that runs is enough
        forward()
        return 0
    else:  # another program holds the port, perhaps an older Knowsis App, whose address has no Studio
        window = webview.create_window(TITLE, html=PAGE.format(ANOTHER_APP), width=560, height=320, text_select=True)

    def report(line: str) -> None:
        print(line, flush=True)  # in the log too, for a person who started the App in the Terminal
        window.title = TITLE if update.state is State.COULD_NOT else f"{TITLE}: {line}"
        if update.state is State.COULD_NOT:  # a sentence too long for the title, in the Studio's own alert
            window.evaluate_js(f"setTimeout(() => alert({json.dumps(line)}))")

    update = Update(companion, report=report)
    leaving = threading.Event()  # the person closed the window while an update ran: the App quits when it ends
    blank = []  # why the window showed no page, when it did not: the browser shows the Studio instead
    gone = threading.Event()  # the window is closing
    gave_up = []  # the Studio had not loaded when LOAD_WAIT ended, and the App closed the window

    def closing():
        """The close button and Quit, on the window's thread. Quit ends the process as soon as this returns, before
        Python's own exit, so what that exit would do is done here."""
        gone.set()
        update.closed = True  # an update that has not swapped yet stops there: nothing is changed, and the App quits
        if update.committed:  # one that has swapped the App in is not left without its undo
            leaving.set()
            window.hide()
            return False
        companion.should_exit = True
        end_transcriptions()

    window.events.closing += closing

    def ask(version: str) -> None:
        """On the update check's thread, which waits for the answer, so a later check cannot ask again meanwhile."""
        if update.running or not serving.is_alive():
            return
        if window.create_confirmation_dialog(UPDATE_TITLE, f"{question(version)}\n\n{WINDOW_YES}"):
            update.start(version)
            update.worker.join()
            if update.finished or leaving.is_set():  # the new App has started, or the window was closed meanwhile
                window.destroy()

    def started() -> None:
        end = time.monotonic() + LOAD_WAIT
        while not window.events.loaded.is_set():
            if gone.wait(0.1):  # closed while still blank: the App ends, as for any close, and does not wait out LOAD_WAIT
                return
            if time.monotonic() > end:
                gave_up.append(True)
                window.destroy()
                return
        if serving.is_alive():  # only now: an update's old App, which an earlier App still waits for, goes once this one serves
            remove_leftovers()
            check_for_updates(ask if sys.platform == "darwin" else ask_in_console)  # none for an App that is not serving

    home = Path(os.environ.get("KNOWSIS_HOME") or Path.home() / ".knowsis")
    try:
        # The Studio's storage lasts from one run to the next: on a Mac in WebKit's store for this App, on Windows here.
        webview.start(started, private_mode=False, storage_path=str(home / "window") if sys.platform == "win32" else None)
    except Exception as error:  # pywebview loaded, but its web view did not start
        blank.append(f"Why: {error!r}")
    if gave_up and not window.events.loaded.is_set():  # a window that loads after all stays: the browser is not opened beside it
        blank.append("")
    companion.should_exit = True
    serving.join(timeout=10)
    end_transcriptions()
    return console(blank[0]) if blank else 0


def window() -> int:
    import tkinter
    from tkinter import ttk

    from knowsis_companion.server import server

    companion = server(studio=bundled())
    serving = threading.Thread(target=companion.run, daemon=True)
    serving.start()
    updates = queue.SimpleQueue()  # Tk is not thread-safe: the window asks, on its own thread, what the check found
    check_for_updates(updates.put)
    update = Update(companion, report=lambda line: print(line, flush=True))  # in the log too, as the Studio's browsers line is
    cleaning = None  # the thread that removes what an earlier update left, which no pop-up is asked before
    leaving = False  # the person closed the window while an update ran: the window is hidden, and the App quits when it ends

    root = tkinter.Tk()
    root.title("Knowsis App")
    root.resizable(False, False)
    # A menu bar of its own, with no menus in it: macOS's app menu (About, Quit) and not Tk's File menu and demo.
    root.config(menu=tkinter.Menu(root))
    frame = ttk.Frame(root, padding=20)
    frame.pack()
    usual = ttk.Frame(frame)  # what the window says of the running App, which is not true while the update restarts it
    usual.pack(fill="x")
    said = tkinter.StringVar(value=RUNNING)
    ttk.Label(usual, textvariable=said, wraplength=380).pack(anchor="w")
    stop_line = ttk.Label(usual, text=STOP)
    stop_line.pack(anchor="w", pady=(8, 0))
    browsers = tkinter.StringVar(value=MAC)
    ttk.Label(usual, textvariable=browsers, wraplength=380).pack(anchor="w", pady=(8, 16))
    update_line = tkinter.StringVar()
    update_label = ttk.Label(frame, textvariable=update_line, wraplength=380)

    def open_studio() -> None:
        browsers.set(MAC if studio() else NO_BROWSER)
        print(browsers.get(), flush=True)  # in the log too, for a person who started the App in the Terminal

    ttk.Button(usual, text="Open Knowsis Studio", command=open_studio).pack(anchor="e")

    def stop() -> None:
        nonlocal leaving
        companion.should_exit = True
        update.closed = True  # an update that has not swapped yet stops there: nothing is changed, and the App quits
        if update.committed:  # an update that has swapped the App in is not left without its undo
            leaving = True
            root.withdraw()  # at once: Tk's thread must not wait, or the person will Force Quit
        else:
            root.quit()

    root.protocol("WM_DELETE_WINDOW", stop)
    root.createcommand("::tk::mac::Quit", stop)  # Quit in the App's menu, Command-Q, and macOS closing apps to log out

    def watch(opened: bool) -> None:
        nonlocal cleaning
        if leaving:
            if update.running:
                root.after(200, watch, opened)
            else:
                root.quit()
            return
        if companion.started and not opened:
            open_studio()  # once the server answers, so the Studio finds it on its first look
            opened = True
        if companion.started and not cleaning:
            # Only now: an update's old App, which an earlier App still waits for, goes once this one serves.
            cleaning = threading.Thread(target=remove_leftovers, daemon=True)
            cleaning.start()
        if not serving.is_alive():  # stopped on its own (another program holds the port) or by an update
            said.set(STOPPED if update.state is None else STOPPED_BY_UPDATE)
            stop_line.pack_forget()
        if update.state:  # the update's line, from its thread, in the window's own
            update_line.set(update.line)
            update_label.pack(anchor="w", pady=(0, 16), side="bottom")
            if update.state is State.RESTARTING:  # the server is stopped: only this line is true
                usual.pack_forget()
            else:
                usual.pack(fill="x")
        if update.finished:  # the new App has started: quit now, or, if its thread has not ended, when it has
            stop()
            root.after(200, watch, opened)
            return
        # No update for a server that is not running, and none while the clean-up could remove what the update makes.
        if not updates.empty() and cleaning and not cleaning.is_alive() and serving.is_alive():
            version = updates.get()
            if not update.running and ask_in_window(root, version):
                update.start(version)
            while not updates.empty():  # the checks that ran while the pop-up was open are settled by its answer
                updates.get()
        root.after(200, watch, opened)

    watch(False)
    root.mainloop()
    root.destroy()
    serving.join(timeout=10)
    return 0


def run(arguments: list[str]) -> int:
    # The App is also the program multiprocessing starts for its helpers (on macOS a lock starts a resource tracker):
    # such a helper runs here and ends, before its "-c ..." could be read as a command.
    multiprocessing.freeze_support()
    # macOS may give an app opened from the Finder its process number (-psn_...), which is not an argument.
    arguments = [a for a in arguments if not a.startswith("-psn_")]
    if arguments:
        return main(arguments)
    if studio := bundled():
        return studio_window(studio) if (why := no_window()) is None else console(why)
    return window() if sys.platform == "darwin" and on_screen() else console()


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1:]))
