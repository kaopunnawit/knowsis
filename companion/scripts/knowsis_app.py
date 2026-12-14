"""The Knowsis App as one downloaded program: started with no arguments, it serves and opens Knowsis Studio.

On Windows it runs in a console window, which says it is running, and closing that window stops it. A Mac app has no
console, so on macOS a small window says the same, and closing it, or Quit, stops the server and the App. With
arguments it is `knowsis-companion` (for example `transcribe`), with no window.

On a Mac it opens the Studio in Chrome, Edge or Firefox, never in Safari: Safari blocks the Studio's https page from
the App's http://127.0.0.1 as mixed content, so the Studio there never sees the App (#435).

The built App asks, with a pop-up, whether to update to a newer release: when it starts and every 24 hours after, from
its GitHub releases. Yes downloads the release, replaces this App with it and starts it (class Update). Where that
cannot be done, Yes opens the download in the browser. The Companion from source updates with git.
"""

import contextlib
import enum
import http.client
import multiprocessing
import os
import plistlib
import queue
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import knowsis_companion
from knowsis_companion.cli import main, utf8_streams

STUDIO = "https://knowsis.vercel.app"
# The App's releases on GitHub. A variable, so that the workflow's checks of the built App never reach GitHub.
RELEASES = os.environ.get("KNOWSIS_APP_RELEASES", "https://github.com/kaopunnawit/knowsis/releases")
DAY = 24 * 60 * 60
TIMEOUT = 10  # seconds a check waits for GitHub
UPDATE_TITLE = "Knowsis App update"
STOP_WAIT = 15  # seconds the server has to stop, so that the new App finds its port free
BUNDLE_ID = "io.github.kaopunnawit.knowsis"
UPDATE_YES = "Yes downloads the update and restarts the Knowsis App. Anything it is transcribing stops."
BROWSER = "The download is opening in your browser. When it has finished, close this Knowsis App and open the new one."
WHERE_MAC = "This Knowsis App cannot replace itself where it is. Move it into your Applications folder and open it from there."
WHERE_WINDOWS = "This Knowsis App cannot replace itself in this folder. Move it to a folder you can change, such as Documents, and open it from there."
INCOMPLETE = "The update did not download completely."
NOT_THE_APP = "The downloaded update is not a good copy of the Knowsis App."
NOT_INSTALLED = "The update could not be installed."
NOT_RESTARTED = "The update is installed, but this Knowsis App could not restart. Close it and open Knowsis App again."
RUNNING = f"The Knowsis App is running on this computer. Use it in Knowsis Studio: {STUDIO}"
STOP = "Close this window to stop it."
STOPPED = "The Knowsis App has stopped. Another Knowsis App or Companion may be running already. Close this window."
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
    import ctypes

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
            if version and not transcribing():  # the next check asks, so no transcription is cut short
                ask(version)
            time.sleep(DAY)

    threading.Thread(target=check, daemon=True).start()


def available(version: str) -> str:
    return f"Knowsis App {version} is available. You have {knowsis_companion.__version__}."


def question(version: str) -> str:
    return f"{available(version)} Update it now?"


def download() -> str:
    return f"{RELEASES}/latest/download/{'KnowsisApp-mac.dmg' if sys.platform == 'darwin' else 'KnowsisApp.exe'}"


def transcribing() -> bool:
    """Whether a transcription is running: the Companion keeps the folder of each one until it ends."""
    from knowsis_companion.server import in_use

    return bool(in_use)


def installed() -> Path:
    """What an update replaces: the Mac App's bundle, from .../Knowsis App.app/Contents/MacOS/Knowsis App, or the .exe."""
    me = Path(sys.executable)
    return me.parents[2] if sys.platform == "darwin" else me


def beside(path: Path, suffix: str) -> Path:
    return path.with_name(path.name + suffix)


def remove_leftovers() -> None:
    """A swap that stopped half-way leaves the old App, or a half-copied new one, beside this one: removes it."""
    for suffix in (".old", ".new"):
        leftover = beside(installed(), suffix)
        if leftover.is_dir():
            shutil.rmtree(leftover, ignore_errors=True)
        else:
            with contextlib.suppress(OSError):  # Windows: the .exe of the App that has just quit may still be held
                leftover.unlink(missing_ok=True)


def tool(*command) -> None:
    subprocess.run([str(part) for part in command], check=True, capture_output=True)


def listening(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def checked(mount: Path) -> Path:
    """The App on the mounted image, when it is whole, signed, and this project's."""
    try:
        (source,) = mount.glob("*.app")
        tool("codesign", "--verify", "--deep", "--strict", source)
        ours = plistlib.loads((source / "Contents" / "Info.plist").read_bytes())["CFBundleIdentifier"] == BUNDLE_ID
    except Exception:  # an image that holds anything else, or a file that is not what it says
        ours = False
    if not ours:
        raise Fallback(NOT_THE_APP)
    return source


class State(enum.Enum):
    ASKED = "asked"
    DOWNLOADING = "downloading"
    INSTALLING = "installing"
    RESTARTING = "restarting"
    COULD_NOT = "could not"


class Fallback(Exception):
    """The update cannot be done, and nothing on disk has changed. Its text is the sentence the person reads."""


class Update:
    """One update in place, as the line of text that says where it is: ASKED until the person says Yes, then
    DOWNLOADING (with a percentage), INSTALLING and RESTARTING, or COULD_NOT, when it opened the browser instead.
    Everything up to the swap leaves the installed App as it was; the swap is by renames beside it, so a stop
    leaves a whole App at its name, or a leftover that the next start removes. `finished` is the new App having
    started: this one may quit."""

    def __init__(self, server, report=lambda line: None):
        self.server, self.report = server, report
        self.state, self.percent, self.version, self.reason = State.ASKED, 0, "", ""
        self.finished, self.worker = False, None

    @property
    def line(self) -> str:
        return {
            State.ASKED: "Starting the update.",
            State.DOWNLOADING: f"Downloading Knowsis App {self.version}: {self.percent}%",
            State.INSTALLING: f"Installing Knowsis App {self.version}.",
            State.RESTARTING: "Restarting the Knowsis App.",
            State.COULD_NOT: self.reason,
        }[self.state]

    def set(self, state: State, percent: int = 0, reason: str = "") -> None:
        self.state, self.percent, self.reason = state, percent, reason
        self.report(self.line)

    @property
    def running(self) -> bool:
        return self.worker is not None and self.worker.is_alive()

    def start(self, version: str) -> None:
        if not self.running:
            self.worker = threading.Thread(target=self.run, args=(version,), daemon=True)
            self.worker.start()

    def wait(self) -> None:
        """For the App's last moments: lets a restart that has begun finish, which the exit would cut short."""
        if self.state is State.RESTARTING and self.worker:
            self.worker.join()

    def run(self, version: str) -> None:
        self.version, self.finished = version, False
        self.set(State.DOWNLOADING)
        try:
            restart = self.install_mac() if sys.platform == "darwin" else self.install_windows()
        except Exception as error:  # anything before the swap: the browser, as Yes did before it updated in place
            reason = error.args[0] if isinstance(error, Fallback) else NOT_INSTALLED
            print(f"The update could not be done in place: {error!r}", flush=True)
            self.set(State.COULD_NOT, reason=f"{reason} {BROWSER}")
            webbrowser.open(download())
            return
        self.set(State.RESTARTING)
        try:
            self.stop_server()
            restart()
        except Exception as error:  # the new App is in place, so the browser has nothing to add
            print(f"The update could not restart the App: {error!r}", flush=True)
            self.set(State.COULD_NOT, reason=NOT_RESTARTED)
            return
        self.finished = True

    def fetch(self, to: Path) -> None:
        """The release's file for this system into `to`, with the progress in 5% steps, and its size checked."""
        try:
            with urllib.request.urlopen(download(), timeout=TIMEOUT) as reply, to.open("wb") as out:
                total, got = int(reply.headers.get("Content-Length") or -1), 0
                while chunk := reply.read(1 << 20):
                    out.write(chunk)
                    got += len(chunk)
                    if total > 0 and got * 100 // total // 5 * 5 != self.percent:
                        self.set(State.DOWNLOADING, got * 100 // total // 5 * 5)
        except (OSError, http.client.HTTPException) as error:
            raise Fallback(INCOMPLETE) from error
        if got != total:
            raise Fallback(INCOMPLETE)

    def install_mac(self):
        """Puts the new App in the place of this one and answers how to start it."""
        bundle = installed()
        if bundle.suffix != ".app" or "/AppTranslocation/" in str(bundle) or not os.access(bundle.parent, os.W_OK):
            raise Fallback(WHERE_MAC)  # macOS runs an App that was never moved from a download from a read-only copy
        new, old = beside(bundle, ".new"), beside(bundle, ".old")
        with tempfile.TemporaryDirectory(prefix="knowsis-update-", ignore_cleanup_errors=True) as work:
            image, mount = Path(work, "KnowsisApp-mac.dmg"), Path(work, "image")
            self.fetch(image)
            self.set(State.INSTALLING)
            mount.mkdir()
            for leftover in (new, old):
                shutil.rmtree(leftover, ignore_errors=True)
            try:
                tool("hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mount, image)
            except subprocess.CalledProcessError as error:
                raise Fallback(NOT_THE_APP) from error
            try:
                tool("ditto", checked(mount), new)
            except BaseException:
                shutil.rmtree(new, ignore_errors=True)
                raise
            finally:
                if subprocess.run(["hdiutil", "detach", str(mount)], capture_output=True).returncode:
                    subprocess.run(["hdiutil", "detach", "-force", str(mount)], capture_output=True)
            os.rename(bundle, old)
            try:
                os.rename(new, bundle)
            except BaseException:
                os.rename(old, bundle)
                raise
            shutil.rmtree(old, ignore_errors=True)  # a leftover here is removed when the next App starts
        return lambda: tool("open", "-n", bundle)

    def install_windows(self):
        """Windows lets a running .exe be renamed, not overwritten: the new one comes in beside it and the swap is two renames."""
        exe = installed()
        new, old = beside(exe, ".new"), beside(exe, ".old")
        try:
            try:
                new.touch()  # os.access does not read a Windows folder's permissions, so the folder is tried
            except OSError as error:
                raise Fallback(WHERE_WINDOWS) from error
            self.fetch(new)
            if new.read_bytes()[:2] != b"MZ":
                raise Fallback(NOT_THE_APP)
            self.set(State.INSTALLING)
            old.unlink(missing_ok=True)
            os.rename(exe, old)
            try:
                os.rename(new, exe)
            except BaseException:
                os.rename(old, exe)
                raise
        except BaseException:
            new.unlink(missing_ok=True)
            raise
        # PyInstaller (6.9 and later): a copy that outlives this one must not reuse the files this one unpacked.
        env = {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"}
        # 0x10 is CREATE_NEW_CONSOLE: its own console window, which stays when this one closes.
        return lambda: subprocess.Popen([str(exe)], env=env, creationflags=0x10, close_fds=True)

    def stop_server(self) -> None:
        """Stops the server and waits until it has let go of its port, which the new App needs."""
        self.server.should_exit = True
        end = time.monotonic() + STOP_WAIT
        while listening(self.server.config.port):
            if time.monotonic() > end:
                raise TimeoutError("the server did not stop")
            time.sleep(0.1)


def ask_in_console(version: str, update: Update) -> None:
    """Windows: the words in the console and in a Yes or No box, brought in front; Yes starts the update. A Mac that
    cannot draw its window: the words and the link."""
    if sys.platform == "darwin":
        print(f"{available(version)} Download it: {download()}", flush=True)
        return
    import ctypes

    words = f"{question(version)}\n\n{UPDATE_YES}"
    print(words, flush=True)
    yes_no, question_icon, in_front, yes = 0x4, 0x20, 0x40000, 6
    if ctypes.windll.user32.MessageBoxW(None, words, UPDATE_TITLE, yes_no | question_icon | in_front) == yes:
        update.start(version)


def ask_in_window(root, version: str) -> bool:
    from tkinter import messagebox

    return messagebox.askyesno(UPDATE_TITLE, question(version), detail=UPDATE_YES, parent=root)


def console() -> int:
    print(RUNNING)
    print(STOP)
    if sys.platform == "darwin":  # a Mac where the App cannot draw its window, as over ssh
        print(MAC)
    print(flush=True)
    from knowsis_companion import server as companion_server

    utf8_streams()
    companion = companion_server.server()  # what `serve` runs, held so that an update can stop it
    update = Update(companion, report=lambda line: print(line, flush=True))
    companion_server.end_on_console_close()
    # After the server has had a moment to start, so the Studio finds it on its first look.
    threading.Timer(2, studio).start()
    check_for_updates(lambda version: ask_in_console(version, update))
    companion.run()
    update.wait()
    return 0


def window() -> int:
    import tkinter
    from tkinter import ttk

    from knowsis_companion.server import server

    companion = server()
    serving = threading.Thread(target=companion.run, daemon=True)
    serving.start()
    updates = queue.SimpleQueue()  # Tk is not thread-safe: the window asks, on its own thread, what the check found
    check_for_updates(updates.put)
    update = Update(companion, report=lambda line: print(line, flush=True))  # in the log too, as the Studio's browsers line is

    root = tkinter.Tk()
    root.title("Knowsis App")
    root.resizable(False, False)
    # A menu bar of its own, with no menus in it: macOS's app menu (About, Quit) and not Tk's File menu and demo.
    root.config(menu=tkinter.Menu(root))
    frame = ttk.Frame(root, padding=20)
    frame.pack()
    said = tkinter.StringVar(value=RUNNING)
    ttk.Label(frame, textvariable=said, wraplength=380).pack(anchor="w")
    stop_line = ttk.Label(frame, text=STOP)
    stop_line.pack(anchor="w", pady=(8, 0))
    browsers = tkinter.StringVar(value=MAC)
    ttk.Label(frame, textvariable=browsers, wraplength=380).pack(anchor="w", pady=(8, 16))
    update_line = tkinter.StringVar()
    update_label = ttk.Label(frame, textvariable=update_line, wraplength=380)

    def open_studio() -> None:
        browsers.set(MAC if studio() else NO_BROWSER)
        print(browsers.get(), flush=True)  # in the log too, for a person who started the App in the Terminal

    ttk.Button(frame, text="Open Knowsis Studio", command=open_studio).pack(anchor="e")

    def stop() -> None:
        companion.should_exit = True
        root.quit()

    root.protocol("WM_DELETE_WINDOW", stop)
    root.createcommand("::tk::mac::Quit", stop)  # Quit in the App's menu, Command-Q, and macOS closing apps to log out

    def watch(opened: bool) -> None:
        if companion.started and not opened:
            open_studio()  # once the server answers, so the Studio finds it on its first look
            opened = True
        if not serving.is_alive() and not companion.should_exit:  # it stopped on its own, as when another program holds the port
            said.set(STOPPED)
            stop_line.pack_forget()
        if update.state is not State.ASKED:  # the update's line, from its thread, in the window's own
            update_line.set(update.line)
            update_label.pack(anchor="w", pady=(0, 16))
        if update.finished:  # the new App has started
            stop()
            return
        if not updates.empty():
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
    if getattr(sys, "frozen", False):
        remove_leftovers()
    return window() if sys.platform == "darwin" and on_screen() else console()


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1:]))
