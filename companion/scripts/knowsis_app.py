"""The Knowsis App as one downloaded program: started with no arguments, it serves and opens Knowsis Studio.

On Windows it runs in a console window, which says it is running, and closing that window stops it. A Mac app has no
console, so on macOS a small window says the same, and closing it, or Quit, stops the server and the App. With
arguments it is `knowsis-companion` (for example `transcribe`), with no window.

On a Mac it opens the Studio in Chrome, Edge or Firefox, never in Safari: Safari blocks the Studio's https page from
the App's http://127.0.0.1 as mixed content, so the Studio there never sees the App (#435).

The built App asks, with a pop-up, whether to download a newer release: when it starts and every 24 hours after, from
its GitHub releases. Yes opens the download in the browser. The Companion from source updates with git.
"""

import http.client
import multiprocessing
import os
import queue
import re
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

import knowsis_companion
from knowsis_companion.cli import main

STUDIO = "https://knowsis.vercel.app"
# The App's releases on GitHub. A variable, so that the workflow's checks of the built App never reach GitHub.
RELEASES = os.environ.get("KNOWSIS_APP_RELEASES", "https://github.com/kaopunnawit/knowsis/releases")
DAY = 24 * 60 * 60
TIMEOUT = 10  # seconds a check waits for GitHub
UPDATE_TITLE = "Knowsis App update"
UPDATE_YES = "Yes opens the download in your browser. When it has finished, close this Knowsis App and open the new one."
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
            if version:
                ask(version)
            time.sleep(DAY)

    threading.Thread(target=check, daemon=True).start()


def available(version: str) -> str:
    return f"Knowsis App {version} is available. You have {knowsis_companion.__version__}."


def question(version: str) -> str:
    return f"{available(version)} Download it now?"


def download() -> str:
    return f"{RELEASES}/latest/download/{'KnowsisApp-mac.dmg' if sys.platform == 'darwin' else 'KnowsisApp.exe'}"


def ask_in_console(version: str) -> None:
    """Windows: the words in the console and in a Yes or No box, brought in front. A Mac that cannot draw its window:
    the words and the link."""
    if sys.platform == "darwin":
        print(f"{available(version)} Download it: {download()}", flush=True)
        return
    import ctypes

    words = f"{question(version)}\n\n{UPDATE_YES}"
    print(words, flush=True)
    yes_no, question_icon, in_front, yes = 0x4, 0x20, 0x40000, 6
    if ctypes.windll.user32.MessageBoxW(None, words, UPDATE_TITLE, yes_no | question_icon | in_front) == yes:
        webbrowser.open(download())


def ask_in_window(root, version: str) -> None:
    from tkinter import messagebox

    if messagebox.askyesno(UPDATE_TITLE, question(version), detail=UPDATE_YES, parent=root):
        webbrowser.open(download())


def console() -> int:
    print(RUNNING)
    print(STOP)
    if sys.platform == "darwin":  # a Mac where the App cannot draw its window, as over ssh
        print(MAC)
    print(flush=True)
    # After the server has had a moment to start, so the Studio finds it on its first look.
    threading.Timer(2, studio).start()
    check_for_updates(ask_in_console)
    return main(["serve"])


def window() -> int:
    import tkinter
    from tkinter import ttk

    from knowsis_companion.server import server

    companion = server()
    serving = threading.Thread(target=companion.run, daemon=True)
    serving.start()
    updates = queue.SimpleQueue()  # Tk is not thread-safe: the window asks, on its own thread, what the check found
    check_for_updates(updates.put)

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
        if serving.is_alive():
            root.after(200, watch, opened)
        elif not companion.should_exit:  # it stopped on its own, as when another program holds the port
            said.set(STOPPED)
            stop_line.pack_forget()
        if not updates.empty():
            ask_in_window(root, updates.get())
            while not updates.empty():  # the checks that ran while the pop-up was open are settled by its answer
                updates.get()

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
    return window() if sys.platform == "darwin" and on_screen() else console()


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1:]))
