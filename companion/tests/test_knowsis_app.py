"""How the Knowsis App's download (scripts/knowsis_app.py) runs on each system."""

import ctypes
import http.server
import importlib.util
import json
import os
import plistlib
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

import knowsis_companion
import knowsis_companion.server
import releases_stand_in

PYTHON = sys.executable  # before a test sets it to the App it stands in for
SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "knowsis_app.py"
STUDIO = "https://knowsis.vercel.app"
CHROME, EDGE, FIREFOX = "com.google.Chrome", "com.microsoft.edgemac", "org.mozilla.firefox"
SAFARI = "com.apple.Safari"
ALL_THREE = [["open", "-b", CHROME, STUDIO], ["open", "-b", EDGE, STUDIO], ["open", "-b", FIREFOX, STUDIO]]


def load():
    spec = importlib.util.spec_from_file_location("knowsis_app", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def app(monkeypatch):
    module = load()
    module.ran = []
    monkeypatch.setattr(module, "console", lambda: module.ran.append("console") or 0)
    monkeypatch.setattr(module, "window", lambda: module.ran.append("window") or 0)
    monkeypatch.setattr(module, "main", lambda arguments: module.ran.append(arguments) or 0)
    return module


def on(monkeypatch, app, platform, screen=True):
    monkeypatch.setattr(sys, "platform", platform)
    monkeypatch.setattr(app, "on_screen", lambda: screen)


def test_on_windows_it_keeps_its_console_window(app, monkeypatch):
    on(monkeypatch, app, "win32")
    assert app.run([]) == 0
    assert app.ran == ["console"]


def test_on_macos_it_shows_its_own_window(app, monkeypatch):
    on(monkeypatch, app, "darwin")
    app.run([])
    assert app.ran == ["window"]


def test_on_macos_without_a_screen_it_serves_in_the_terminal(app, monkeypatch):
    # Over ssh, or on a computer with no one signed in, Tk would end the process instead of drawing a window.
    on(monkeypatch, app, "darwin", screen=False)
    app.run([])
    assert app.ran == ["console"]


def test_with_arguments_it_is_the_command_line_with_no_window(app, monkeypatch):
    on(monkeypatch, app, "darwin")
    app.run(["transcribe", "lecture.mp4"])
    assert app.ran == [["transcribe", "lecture.mp4"]]


def test_the_number_the_finder_may_add_on_a_first_open_is_not_an_argument(app, monkeypatch):
    on(monkeypatch, app, "darwin")
    app.run(["-psn_0_1234567"])
    assert app.ran == ["window"]


def test_a_helper_that_multiprocessing_starts_runs_before_anything_reads_the_arguments(app, monkeypatch):
    # Frozen, the App is also the program multiprocessing starts for its helpers, such as the resource tracker that
    # a lock starts on macOS; without this, the App took the helper's "-c ..." for a command and refused it.
    on(monkeypatch, app, "darwin")
    monkeypatch.setattr(app.multiprocessing, "freeze_support", lambda: app.ran.append("helper"))
    app.run([])
    assert app.ran == ["helper", "window"]


def console(monkeypatch, platform):
    module = load()
    monkeypatch.setattr(sys, "platform", platform)
    timers, served = [], []
    module.opened = []
    monkeypatch.setattr(module.webbrowser, "open", lambda url: module.opened.append(url) or True)
    monkeypatch.setattr(module.threading, "Timer", lambda *a: timers.append(a) or type("T", (), {"start": lambda self: None})())
    monkeypatch.setattr(module, "main", lambda arguments: served.append(arguments) or 0)
    assert module.console() == 0
    assert served == [["serve", "--port", "8780"]]
    return module, timers


def test_the_console_says_it_is_running_opens_the_studio_and_serves(monkeypatch, capsys):
    module, timers = console(monkeypatch, "win32")
    assert capsys.readouterr().out == (
        "The Knowsis App is running on this computer. Use it in Knowsis Studio: https://knowsis.vercel.app\n"
        "Close this window to stop it.\n\n"
    )
    assert timers == [(2, module.studio)]


def test_on_a_mac_the_console_also_names_the_browsers_that_reach_the_app(monkeypatch, capsys):
    module, timers = console(monkeypatch, "darwin")
    assert capsys.readouterr().out.splitlines() == [module.RUNNING, module.STOP, module.MAC, ""]
    assert timers == [(2, module.studio)]


def test_the_built_app_serves_the_studio_built_into_it_and_from_source_the_one_knowsis_studio_names(frozen, monkeypatch, tmp_path):
    app = load()
    assert app.bundled() is None  # a build without the Studio, as the workflow made before
    (tmp_path / "studio").mkdir()
    (tmp_path / "studio" / "index.html").write_text("<title>Knowsis Studio</title>")
    assert app.bundled() == tmp_path / "studio"
    served = []
    monkeypatch.setattr(app.threading, "Timer", lambda *a: type("T", (), {"start": lambda self: None})())
    monkeypatch.setattr(app, "main", lambda arguments: served.append(arguments) or 0)
    app.console()
    assert served == [["serve", "--port", "8780", "--studio", str(tmp_path / "studio")]]
    monkeypatch.setattr(sys, "frozen", False)
    assert app.bundled() is None
    monkeypatch.setenv("KNOWSIS_STUDIO", str(tmp_path / "studio"))
    assert app.bundled() == tmp_path / "studio"


def browsers(monkeypatch, app, installed, default=SAFARI):
    """Stands in for macOS: osascript answers the default browser; open succeeds for an installed app only."""
    asked = []

    def run(command, **options):
        if command[0] == "osascript":
            return SimpleNamespace(returncode=0, stdout=f"{default}\n")
        asked.append(command)
        return SimpleNamespace(returncode=0 if command[2] in installed else 1, stdout="")

    monkeypatch.setattr(app.subprocess, "run", run)
    monkeypatch.setattr(app.webbrowser, "open", lambda url: asked.append(["default browser", url]) or True)
    return asked


def test_on_a_mac_the_studio_opens_in_chrome_and_not_in_safari_the_default_browser(app, monkeypatch):
    # Safari blocks the Studio's https page from reaching the App on http://127.0.0.1 (#435); Chrome does not.
    on(monkeypatch, app, "darwin")
    asked = browsers(monkeypatch, app, installed={SAFARI, CHROME, EDGE, FIREFOX})
    assert app.studio() is True
    assert asked == [["open", "-b", CHROME, STUDIO]]


def test_on_a_mac_the_persons_default_browser_comes_first_when_it_reaches_the_app(app, monkeypatch):
    on(monkeypatch, app, "darwin")
    asked = browsers(monkeypatch, app, installed={CHROME, FIREFOX}, default=FIREFOX)
    assert app.studio() is True
    assert asked == [["open", "-b", FIREFOX, STUDIO]]


def test_on_a_mac_it_goes_on_to_edge_then_firefox_when_chrome_is_not_there(app, monkeypatch):
    on(monkeypatch, app, "darwin")
    asked = browsers(monkeypatch, app, installed={SAFARI, FIREFOX})
    assert app.studio() is True
    assert asked == ALL_THREE


def test_on_a_mac_with_none_of_them_it_opens_nothing_not_even_safari(app, monkeypatch):
    on(monkeypatch, app, "darwin")
    asked = browsers(monkeypatch, app, installed={SAFARI})
    assert app.studio() is False
    assert asked == ALL_THREE


def test_on_windows_the_studio_opens_in_the_default_browser_as_before(app, monkeypatch):
    on(monkeypatch, app, "win32")
    asked = browsers(monkeypatch, app, installed=set())
    assert app.studio() is True
    assert asked == [["default browser", STUDIO]]


def window(monkeypatch, starts=True, browser=True, answer=False, update=False, checks_while_open=0, restarts=None, close_on=None, cleanup=None):
    """Runs the Mac window with a stand-in Tk and server: the server starts (or finds its port taken), Tk's
    loop turns a few times, then the person closes the window. With `update`, the loop goes on until the pop-up
    has been asked and answered, and a few turns after; `checks_while_open` more daily checks find the release
    while the pop-up stays open. Answers the module, Tk's root, the lines and the button."""
    module, made, reports = load(), [], []
    if restarts:
        module.Update.run = restarts  # a stand-in for the update itself
    if cleanup:
        module.remove_leftovers = lambda: cleanup(module)

    class Var:
        def __init__(self, value=""):
            self.value = value

        def get(self):
            return self.value

        def set(self, value):
            self.value = value

    class Widget:
        def __init__(self, *args, **options):
            self.options, self.shown, self.parent = options, False, args[0] if args else None
            made.append(self)

        def visible(self):  # packed itself, and so is what holds it
            return self.shown and (self.parent is None or self.parent.visible())

        def pack(self, **options):
            self.shown = True

        def pack_forget(self):
            self.shown = False

        def __getattr__(self, name):
            return lambda *args, **options: None

    class Label(Widget):
        pass

    class Button(Widget):
        pass

    class Menu(Widget):
        pass

    class Tk(Widget):
        def __init__(self):
            super().__init__()
            self.shown = True
            self.later, self.handlers, self.quit_asked, self.ended_itself = [], {}, False, False
            self.hidden_at = self.quit_at = None

        def quit(self):
            self.quit_asked, self.quit_at = True, time.monotonic()

        def withdraw(self):
            self.hidden_at = time.monotonic()

        def config(self, **options):
            self.options.update(options)

        def protocol(self, name, command):
            self.handlers[name] = command

        def createcommand(self, name, command):
            self.handlers[name] = command

        def after(self, ms, command, *args):
            self.later.append((command, args))

        def mainloop(self):
            asked_for = 0
            for turn in range(250):
                asked_for += bool(module.asked)
                if self.quit_asked or (close_on and close_on.is_set()) or (turn >= 10 and (asked_for >= 10 or not update) and not restarts):
                    break  # with a newer release, until it was asked about, and a restart until the window quits
                if self.later:
                    command, args = self.later.pop(0)
                    time.sleep(0.02)
                    command(*args)
            self.ended_itself = self.quit_asked
            self.handlers["WM_DELETE_WINDOW"]()  # the person closes the window, if it has not closed itself
            for turn in range(250):  # a hidden window's loop goes on until the App quits
                if self.quit_asked or not self.later:
                    break
                command, args = self.later.pop(0)
                time.sleep(0.02)
                command(*args)

    class Companion:
        def __init__(self, studio=None):
            self.started = self.should_exit = False

        def run(self):
            self.started = starts  # with its port taken, uvicorn ends before it starts; "died": it started and then ended
            while starts is True and not self.should_exit:
                time.sleep(0.01)

    def askyesno(title, message, **options):
        module.asked.append((title, message, options))
        module.asked_on.append(threading.current_thread())
        nonlocal checks_while_open
        while checks_while_open:
            checks_while_open -= 1
            reports[0]("99.0.0")  # the checking thread, on its own, finding the same release again
        return answer

    ttk = SimpleNamespace(Frame=Widget, Label=Label, Button=Button)
    tk = SimpleNamespace(Tk=Tk, StringVar=Var, Menu=Menu, ttk=ttk, messagebox=SimpleNamespace(askyesno=askyesno))
    monkeypatch.setitem(sys.modules, "tkinter", tk)
    monkeypatch.setattr(knowsis_companion.server, "server", Companion)
    module.opened, module.asked, module.asked_on = [], [], []
    check = module.check_for_updates
    monkeypatch.setattr(module, "check_for_updates", lambda ask: reports.append(ask) or check(ask))
    # Never a real browser, whatever the window calls.
    monkeypatch.setattr(module.webbrowser, "open", lambda url: module.opened.append(url) or True)
    monkeypatch.setattr(module, "studio", lambda: module.opened.append(STUDIO) or browser, raising=False)
    assert module.window() == 0
    # Tk is not thread-safe: the pop-up must be asked on the thread that runs the window.
    assert set(module.asked_on) <= {threading.main_thread()}, "the pop-up was asked from another thread"
    lines = [w for w in made if isinstance(w, Label)]
    button = next(w for w in made if isinstance(w, Button))
    return module, made[0], lines, button


def shown(lines):
    return [line.options.get("text") or line.options["textvariable"].get() for line in lines if line.visible()]


def test_the_mac_window_opens_the_studio_once_its_server_answers_and_names_the_browsers(monkeypatch):
    module, root, lines, button = window(monkeypatch)
    assert module.opened == [STUDIO]
    assert shown(lines) == [module.RUNNING, module.STOP, module.MAC]


def test_with_no_browser_that_reaches_the_app_the_window_says_why_and_its_button_tries_again(
    monkeypatch, capsys
):
    module, root, lines, button = window(monkeypatch, browser=False)
    assert shown(lines) == [module.RUNNING, module.STOP, module.NO_BROWSER]
    assert module.NO_BROWSER in capsys.readouterr().out  # in the App's log too, which CI reads
    # Open Knowsis Studio follows the same rule: with Chrome, Edge or Firefox installed, it opens the Studio.
    monkeypatch.setattr(module, "studio", lambda: module.opened.append(STUDIO) or True)
    button.options["command"]()
    assert module.opened == [STUDIO, STUDIO]
    assert shown(lines) == [module.RUNNING, module.STOP, module.MAC]


def test_when_its_server_has_stopped_the_window_no_longer_says_closing_it_stops_it(monkeypatch):
    # Another Knowsis App or Companion holds the port, so this one's server ends on its own.
    module, root, lines, button = window(monkeypatch, starts=False)
    assert module.opened == []
    assert module.STOP not in shown(lines)
    assert shown(lines) == [module.STOPPED, module.MAC]


def test_the_mac_window_has_a_menu_bar_of_its_own_instead_of_tks_file_menu_and_demo(monkeypatch):
    module, root, lines, button = window(monkeypatch)
    assert type(root.options["menu"]).__name__ == "Menu"


QUESTION = "Knowsis App 99.0.0 is available. You have 0.1.3. Update it now?"
YES = "Yes downloads the update and restarts the Knowsis App. Anything it is transcribing or answering for the Studio stops."
DOWNLOAD_YES = "Yes opens the download in your browser. When it has finished, close this Knowsis App and open the new one."
BROWSER = "The download is opening in your browser. When it has finished, close this Knowsis App and open the new one."
IDYES, IDNO = 6, 7
MB_YESNO, MB_ICONQUESTION, MB_TOPMOST = 0x4, 0x20, 0x40000


@pytest.fixture
def latest(monkeypatch):
    """Serves a releases page whose newest release is the given tag, and points the Knowsis App at it, as the
    environment does for the workflow's checks. Answers the page's server; its `url` is the page's address."""
    servers = []
    # urllib builds its opener on the first request, and with sys.platform set to "win32" for a test it would look for
    # Windows' certificate store: build it now, while this is still the real platform.
    urllib.request.install_opener(urllib.request.build_opener())

    def serve(tag, **options):
        server = releases_stand_in.serve(tag, **options)
        server.url = f"http://127.0.0.1:{server.server_port}"
        monkeypatch.setenv("KNOWSIS_APP_RELEASES", server.url)
        servers.append(server)
        return server

    yield serve
    for server in servers:
        server.shutdown()
        server.server_close()


@pytest.fixture
def frozen(monkeypatch, tmp_path):
    """The built App, as PyInstaller makes it, at version 0.1.3, with no Studio in it."""
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(tmp_path), raising=False)
    monkeypatch.setattr(knowsis_companion, "__version__", "0.1.3")


def this_version_is(monkeypatch, version):
    monkeypatch.setattr(knowsis_companion, "__version__", version)


def test_a_newer_release_is_offered(latest, monkeypatch):
    this_version_is(monkeypatch, "0.1.3")
    page = latest("app-v99.0.0")
    assert load().newer() == "99.0.0"
    assert page.asked == ["/latest", "/tag/app-v99.0.0"]


@pytest.mark.parametrize("this, release", [("0.1.3", "0.1.3"), ("0.1.3", "0.1.2"), ("0.2.0", "0.1.9"), ("1.0", "0.9.9")])
def test_the_same_release_or_an_older_one_is_not_offered(latest, monkeypatch, this, release):
    this_version_is(monkeypatch, this)
    latest(f"app-v{release}")
    assert load().newer() is None


def test_versions_compare_as_numbers_so_0_1_10_is_newer_than_0_1_9(latest, monkeypatch):
    this_version_is(monkeypatch, "0.1.9")
    latest("app-v0.1.10")
    assert load().newer() == "0.1.10"
    this_version_is(monkeypatch, "0.1.10")
    latest("app-v0.1.9")
    assert load().newer() is None


def test_offline_it_offers_nothing(latest, monkeypatch):
    this_version_is(monkeypatch, "0.1.3")
    page = latest("app-v99.0.0")
    page.shutdown()
    page.server_close()  # now nothing listens at its address
    assert load().newer() is None


@pytest.mark.parametrize("tag", ["nightly", "v99.0.0", "app-v", "app-vnext", "app-v99.x", "app-v99..0", "releases"])
def test_a_tag_that_is_not_a_version_of_the_app_offers_nothing(latest, monkeypatch, tag):
    this_version_is(monkeypatch, "0.1.3")
    latest(tag)
    assert load().newer() is None


def until(condition, seconds=5):
    end = time.time() + seconds
    while not condition() and time.time() < end:
        time.sleep(0.01)


def test_the_built_app_checks_when_it_starts_and_again_every_day(app, frozen, monkeypatch):
    monkeypatch.setattr(app, "newer", lambda: "99.0.0")
    monkeypatch.setattr(app, "DAY", 0.01)
    asked = []

    def ask(version):
        asked.append(version)
        if len(asked) == 2:
            monkeypatch.setattr(app, "DAY", 3600)  # so the checks end with this test

    app.check_for_updates(ask)
    until(lambda: len(asked) >= 2)
    assert asked == ["99.0.0", "99.0.0"]


def test_with_no_newer_release_it_asks_nothing(app, frozen, monkeypatch):
    checked = []
    monkeypatch.setattr(app, "newer", lambda: checked.append(1))
    app.check_for_updates(lambda version: pytest.fail(f"asked about {version}"))
    until(lambda: checked)
    assert checked == [1]


def test_the_companion_from_source_never_checks_because_it_updates_with_git(app, monkeypatch):
    checked = []
    monkeypatch.setattr(app, "newer", lambda: checked.append(1))
    app.check_for_updates(lambda version: None)
    time.sleep(0.1)
    assert checked == []


def test_with_arguments_the_built_app_never_checks(app, frozen, monkeypatch):
    on(monkeypatch, app, "darwin")
    checked = []
    monkeypatch.setattr(app, "newer", lambda: checked.append(1))
    app.run(["transcribe", "lecture.mp4"])
    time.sleep(0.1)
    assert checked == []
    assert app.ran == [["transcribe", "lecture.mp4"]]


def test_the_mac_window_asks_whether_to_download_a_newer_app_and_yes_opens_the_mac_download(
    latest, frozen, monkeypatch
):
    page = latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    module, root, lines, button = window(monkeypatch, update=True, answer=True)
    assert module.asked == [("Knowsis App update", QUESTION, {"detail": YES, "parent": root})]
    assert [url for url in module.opened if url != STUDIO] == [f"{page.url}/download/app-v99.0.0/KnowsisApp-mac.dmg"]


def test_the_mac_window_opens_no_download_when_the_answer_is_no(latest, frozen, monkeypatch):
    latest("app-v99.0.0")
    module, root, lines, button = window(monkeypatch, update=True, answer=False)
    assert len(module.asked) == 1
    assert module.opened == [STUDIO]


def test_one_answer_settles_the_checks_that_ran_while_the_pop_up_was_open(latest, frozen, monkeypatch):
    # The pop-up stays open while later daily checks find the same release; after No it must not ask again at once.
    latest("app-v99.0.0")
    module, root, lines, button = window(monkeypatch, update=True, answer=False, checks_while_open=3)
    assert len(module.asked) == 1


def test_the_mac_window_asks_nothing_when_the_release_is_not_newer(latest, frozen, monkeypatch):
    latest("app-v0.1.3")
    module, root, lines, button = window(monkeypatch, answer=True)
    time.sleep(0.1)
    assert module.asked == []


def windows_boxes(monkeypatch, answer):
    """Stands in for Windows' message box: writes down each one and answers it."""
    boxes = []

    def MessageBoxW(owner, text, title, flags):
        boxes.append((text, title, flags))
        return IDYES if answer else IDNO

    monkeypatch.setattr(ctypes, "windll", SimpleNamespace(user32=SimpleNamespace(MessageBoxW=MessageBoxW)), raising=False)
    return boxes


def test_the_windows_console_prints_it_and_asks_yes_or_no_in_front_and_yes_opens_the_exe(
    latest, frozen, monkeypatch, capsys
):
    # Windows does not update in place yet: Yes opens the download in the browser, as before.
    page = latest("app-v99.0.0")
    boxes = windows_boxes(monkeypatch, answer=True)
    module, timers = console(monkeypatch, "win32")
    until(lambda: module.opened)
    text, title, flags = boxes[0]
    assert (text, title) == (f"{QUESTION.replace('Update', 'Download')}\n\n{DOWNLOAD_YES}", "Knowsis App update")
    assert flags & 0xF == MB_YESNO and flags & 0xF0 == MB_ICONQUESTION and flags & MB_TOPMOST
    assert text in capsys.readouterr().out
    assert module.opened == [f"{page.url}/download/app-v99.0.0/KnowsisApp.exe"]


def test_the_windows_console_opens_no_download_when_the_answer_is_no(latest, frozen, monkeypatch):
    latest("app-v99.0.0")
    boxes = windows_boxes(monkeypatch, answer=False)
    module, timers = console(monkeypatch, "win32")
    until(lambda: boxes)
    time.sleep(0.1)
    assert len(boxes) == 1
    assert module.opened == []


def test_a_mac_that_cannot_draw_its_window_prints_the_link_and_shows_no_pop_up(latest, frozen, monkeypatch, capsys):
    page = latest("app-v99.0.0")
    module, timers = console(monkeypatch, "darwin")
    line = f"Knowsis App 99.0.0 is available. You have 0.1.3. Download it: {page.url}/download/app-v99.0.0/KnowsisApp-mac.dmg"
    printed = []
    until(lambda: line in "".join(printed) or printed.append(capsys.readouterr().out))
    assert line in "".join(printed).splitlines()
    assert module.opened == []


@pytest.fixture
def raw():
    """A server that speaks no HTTP: it reads a request, sends the given bytes and, `hold` seconds later, closes the
    connection. Answers its address."""
    servers = []

    def serve(reply, hold=0):
        class Handler(socketserver.BaseRequestHandler):
            def handle(self):
                self.request.recv(4096)
                self.request.sendall(reply)
                time.sleep(hold)

        server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        return f"http://127.0.0.1:{server.server_address[1]}"

    yield serve
    for server in servers:
        server.shutdown()
        server.server_close()


def finds_nothing_at(app, frozen, latest, monkeypatch, address):
    """The release page at `address` gives no update, and the checks go on: once one has found nothing, a newer
    release at another address is offered by the next check, so the thread that checks has not ended."""
    monkeypatch.setattr(app, "RELEASES", address)
    assert app.newer() is None
    monkeypatch.setattr(app, "DAY", 0.01)
    tried, asked = [], []
    check = app.newer

    def newer():
        try:
            return check()
        finally:
            tried.append(1)

    def ask(version):
        asked.append(version)
        monkeypatch.setattr(app, "DAY", 3600)  # so the checks end with this test

    monkeypatch.setattr(app, "newer", newer)
    app.check_for_updates(ask)
    until(lambda: tried)
    monkeypatch.setattr(app, "RELEASES", latest("app-v99.0.0").url)
    until(lambda: asked)
    assert asked[:1] == ["99.0.0"]


def test_a_reply_that_is_not_http_offers_nothing_and_the_checks_go_on(app, frozen, latest, raw, monkeypatch):
    finds_nothing_at(app, frozen, latest, monkeypatch, raw(b"not a status line\r\n\r\n"))


def test_an_address_with_no_scheme_offers_nothing_and_the_checks_go_on(app, frozen, latest, monkeypatch):
    finds_nothing_at(app, frozen, latest, monkeypatch, "github.com/kaopunnawit/knowsis/releases")


def test_a_server_that_never_answers_offers_nothing_once_the_timeout_is_up(app, raw, monkeypatch):
    monkeypatch.setattr(app, "RELEASES", raw(b"", hold=3))  # it closes after 3 seconds, so a missing timeout shows
    monkeypatch.setattr(app, "TIMEOUT", 0.2)
    started = time.monotonic()
    assert app.newer() is None
    assert time.monotonic() - started < 2


# The update in place, on a Mac: Yes downloads the release, swaps it in, starts it, and keeps the old App until the
# new one answers.

BUNDLE_ID = "io.github.kaopunnawit.knowsis"
GOOD_DMG = b"a good disk image " * 250_000  # about 4.5 MB: several progress steps
OLD = b"the old App"
# The new App as a program: `serve --port N` answers /health with the version in its `behaviour` file, or fails to start
# (exits at once, or never answers). It logs each start to the file named by FAKE_APP_LOG.
NEW = f"""#!{sys.executable}
import http.server, json, os, pathlib, sys, time
how = json.loads((pathlib.Path(__file__).resolve().parent.parent / "behaviour").read_text())
with open(os.environ["FAKE_APP_LOG"], "a") as log:
    log.write(json.dumps({{"pid": os.getpid(), "argv": sys.argv[1:], "exe": sys.argv[0], "reset": os.environ.get("PYINSTALLER_RESET_ENVIRONMENT")}}) + "\\n")
if how["start"] == "exits":
    sys.exit(1)
if how["start"] == "never answers":
    time.sleep(60)
class Health(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({{"version": how["serves"]}}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), Health).serve_forever()
""".encode()
OPEN = ["open", "-n", "--env", "PYINSTALLER_RESET_ENVIRONMENT=1"]


class Server:
    """Stands in for uvicorn's Server, with a port that answers until the server is told to stop."""

    def __init__(self, stops=True):
        self.listener = socket.socket()
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen()
        self.config = SimpleNamespace(port=self.listener.getsockname()[1])
        self.stops, self._should_exit = stops, False

    @property
    def should_exit(self):
        return self._should_exit

    @should_exit.setter
    def should_exit(self, value):
        self._should_exit = value
        if value and self.stops:
            threading.Timer(0.05, self.listener.close).start()  # a moment, as a real server takes

    @property
    def listening(self):
        probe = socket.socket()
        probe.settimeout(1)
        try:
            return probe.connect_ex(("127.0.0.1", self.config.port)) == 0
        finally:
            probe.close()


def tree(folder):
    """Every file and folder under `folder`, with the bytes of each file: what is on disk, byte for byte."""
    return {str(p.relative_to(folder)): p.read_bytes() if p.is_file() else None for p in sorted(folder.rglob("*"))}


def make_bundle(bundle, mark, identifier=BUNDLE_ID, version="99.0.0", behaviour=None):
    (bundle / "Contents" / "MacOS").mkdir(parents=True)
    (bundle / "Contents" / "MacOS" / "Knowsis App").write_bytes(mark)
    if behaviour:  # a program that runs: the Mac starts the copy once before it takes the name
        (bundle / "Contents" / "MacOS" / "Knowsis App").chmod(0o755)
        (bundle / "Contents" / "behaviour").write_text(json.dumps(behaviour))
    info = {"CFBundleIdentifier": identifier, "CFBundleShortVersionString": version}
    (bundle / "Contents" / "Info.plist").write_bytes(plistlib.dumps(info))


@pytest.fixture(autouse=True)
def close_what_a_test_opened():
    opened = []
    yield opened
    for close in opened:
        close()


class Mac:
    """A Mac with the Knowsis App installed in a folder of its own. Only what macOS provides is faked: hdiutil,
    codesign, ditto, open, ps and the exchange of two paths. Each does what the real one does, on real files in a
    temporary folder. `proof` is what the copy does when the update starts it on a spare port: "answers" as `serves`
    (the version the pop-up named by default), "exits" or "never answers". `new_app` is what the new App does once it is
    started at the name: "answers" on the port as the version the pop-up named, "answers as another version", "never
    answers" or "hangs"; `cleans` is that App removing the staging folder as it serves."""

    def __init__(self, monkeypatch, tmp_path, opened, translocated=False, folder="Applications"):
        self.folder = tmp_path / "AppTranslocation" / "ABCD" / "d" if translocated else tmp_path / folder
        self.bundle = self.folder / "Knowsis App.app"
        self.old_copy = self.folder / ".Knowsis App-update" / "Knowsis App.app"  # where the update keeps the old App
        make_bundle(self.bundle, OLD, version="0.1.3")
        self.signed, self.copy_signed, self.identifier, self.version = True, True, BUNDLE_ID, "99.0.0"
        self.new_app, self.refuses, self.ditto_fails, self.open_fails = "answers", False, False, False
        self.running_changes_it = False  # the copy is not whole once it has run, as when it writes inside itself
        self.proof, self.serves, self.cleans, self.refuses_back, self.on_open = "answers", None, False, False, None
        self.log = Path(tempfile.mkdtemp()) / "spares"  # outside the folders a test compares
        self.spares_at_swap = []
        monkeypatch.setenv("FAKE_APP_LOG", str(self.log))
        self.mounted, self.started, self.commands, self.exchanges = [], [], [], []
        self.on_attach, self.hung, self.bystander, self.apps = None, None, None, []
        self.server = Server()
        opened.append(self.close)
        monkeypatch.setattr(sys, "platform", "darwin")
        monkeypatch.setattr(sys, "executable", str(self.bundle / "Contents" / "MacOS" / "Knowsis App"))
        monkeypatch.setattr(subprocess, "run", self.run)

    @property
    def spares(self):
        """What the update started from the copy before the swap, one entry each: its pid, arguments and path."""
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def close(self):
        shutil.rmtree(self.log.parent, ignore_errors=True)
        for app in self.apps:
            app.shutdown()
            app.server_close()
        for process in (self.hung, self.bystander):
            if process:
                process.kill()

    def exchange(self, first, second):
        self.exchanges.append((first, second))
        self.spares_at_swap.append(len(self.spares))
        if self.refuses or (self.refuses_back and len(self.exchanges) > 1):
            raise PermissionError("macOS does not let an App change an App")
        spare = Path(str(first) + ".spare")
        os.rename(first, spare)
        os.rename(second, first)
        os.rename(spare, second)

    def starts(self, version):
        """The new App serving /health on the port."""

        class Health(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = json.dumps({"version": version}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        app = http.server.ThreadingHTTPServer(("127.0.0.1", self.server.config.port), Health)
        threading.Thread(target=app.serve_forever, daemon=True).start()
        self.apps.append(app)

    def whole(self, app):
        """What codesign finds: the image's App as `signed`, the copy as `copy_signed`, and no more after it ran if running changes it."""
        if "/.Knowsis App-update/" not in app:
            return self.signed
        return self.copy_signed and not (self.running_changes_it and self.spares)

    def run(self, command, check=False, **options):
        command = [str(part) for part in command]
        self.commands.append(command)
        failed = subprocess.CalledProcessError(1, command)
        if command[:2] == ["hdiutil", "attach"]:
            if Path(command[-1]).read_bytes() != GOOD_DMG:
                raise failed  # not a disk image
            mount = Path(command[command.index("-mountpoint") + 1])
            behaviour = {"start": self.proof, "serves": self.serves or self.version}
            make_bundle(mount / "Knowsis App.app", NEW, self.identifier, self.version, behaviour)
            self.mounted.append(mount)
            if self.on_attach:
                self.on_attach()
        elif command[:2] == ["hdiutil", "detach"]:
            if Path(command[-1]).exists():
                shutil.rmtree(command[-1])
                self.mounted.remove(Path(command[-1]))
                Path(command[-1]).mkdir()
        elif command[0] == "codesign" and not command[-1].endswith(".app"):
            raise failed  # codesign takes only a folder named .app for a bundle
        elif command[0] == "codesign" and not self.whole(command[-1]):
            raise failed
        elif command[0] == "ditto":
            shutil.copytree(command[1], command[2], symlinks=True)
            if self.ditto_fails:
                shutil.rmtree(Path(command[2]) / "Contents" / "MacOS")  # half a copy, as a full disk leaves
                raise failed
        elif command[0] == "open":
            if self.open_fails:
                raise failed
            if self.on_open:
                self.on_open()
            kept = (self.old_copy / "Contents" / "MacOS" / "Knowsis App").read_bytes()
            at_the_name = (self.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes()
            self.started.append((command, self.server.should_exit, self.server.listening, kept, at_the_name))
            if self.new_app == "hangs":
                self.hung, self.bystander = subprocess.Popen(["sleep", "60"]), subprocess.Popen(["sleep", "61"])
            elif self.new_app != "never answers":
                if self.cleans:
                    shutil.rmtree(self.old_copy.parent)  # the new App cleans up as it serves
                self.starts("0.0.1" if self.new_app == "answers as another version" else self.version)
        elif command[0] == "ps" and self.hung:
            token = self.started[0][0][5].removeprefix("KNOWSIS_UPDATE=")
            program = f"{self.bundle}/Contents/MacOS/Knowsis App"
            browser = f"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome KNOWSIS_UPDATE={token}"  # it inherited the token
            lines = f"{self.hung.pid} {program} KNOWSIS_UPDATE={token}\n{self.bystander.pid} {browser}\n"
            return SimpleNamespace(returncode=0, stdout=lines.encode())
        return SimpleNamespace(returncode=0, stdout=b"")


def run_update(monkeypatch, tmp_path, latest, frozen, close_what_a_test_opened, files=None, short=False, **options):
    """The Mac of `options`, a releases page with a new App, and an Update that has not run."""
    mac = Mac(monkeypatch, tmp_path, close_what_a_test_opened, **options)
    page = latest("app-v99.0.0", files={"KnowsisApp-mac.dmg": GOOD_DMG} if files is None else files, short=short)
    browser, lines = [], []
    module = load()
    monkeypatch.setattr(module.webbrowser, "open", lambda url: browser.append(url) or True)
    monkeypatch.setattr(module, "exchange", mac.exchange)
    monkeypatch.setattr(module, "START_WAIT", 2)
    monkeypatch.setattr(module, "STOP_WAIT", 0.3)
    monkeypatch.setattr(module, "BUSY_WAIT", 0.6)
    return mac, page, module, module.Update(mac.server, report=lines.append), browser, lines


@pytest.fixture
def mac_update(monkeypatch, tmp_path, latest, frozen, close_what_a_test_opened):
    return lambda **options: run_update(monkeypatch, tmp_path, latest, frozen, close_what_a_test_opened, **options)


def test_yes_swaps_the_new_app_in_starts_it_after_the_server_has_stopped_and_keeps_the_old_one_until_it_answers(
    mac_update,
):
    mac, page, module, update, browser, lines = mac_update()
    states = []
    mac.on_open = lambda: states.append(update.state)
    update.run("99.0.0")
    assert update.state is module.State.RESTARTING and update.finished
    assert states == [module.State.RESTARTING], "the window is told to wait before the new App is started, not after"
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == NEW
    assert os.listdir(mac.folder) == ["Knowsis App.app"], "nothing is left beside the App"
    assert mac.mounted == [] and ["hdiutil", "attach"] == mac.commands[0][:2]
    [(command, stopped, listening, kept, at_the_name)] = mac.started
    assert command[:4] == OPEN and command[4] == "--env" and command[5].startswith("KNOWSIS_UPDATE=")
    assert command[6:] == ["--env", f"KNOWSIS_PORT={update.server.config.port}", str(mac.bundle)], "on the port it serves on"
    assert (stopped, listening) == (True, False), "the server had stopped"
    assert (kept, at_the_name) == (OLD, NEW), "the old App was still there, and the new one had the name"
    assert mac.exchanges == [(mac.old_copy, mac.bundle)], "one exchange: the name is never empty"
    assert browser == []
    percents = [line for line in lines if line.endswith("%")]
    assert percents and percents[0].startswith("Downloading Knowsis App 99.0.0: ") and percents[-1].endswith(": 100%")
    assert lines[-2:] == ["Installing Knowsis App 99.0.0.", "Restarting the Knowsis App."]
    assert page.asked == ["/download/app-v99.0.0/KnowsisApp-mac.dmg"], "the release the pop-up named, not the newest"


def test_the_copy_is_started_once_on_a_spare_port_and_stopped_before_it_takes_the_name(mac_update):
    mac, page, module, update, browser, lines = mac_update()
    update.run("99.0.0")
    [spare] = mac.spares
    port = int(spare["argv"][2])
    assert spare["argv"][:2] == ["serve", "--port"] and port not in (0, mac.server.config.port)
    assert spare["exe"] == str(mac.old_copy.parent / "Knowsis App.app" / "Contents" / "MacOS" / "Knowsis App")
    assert spare["reset"] == "1"
    assert mac.spares_at_swap == [1], "it had been started before the swap"
    with pytest.raises(ProcessLookupError):
        os.kill(spare["pid"], 0)  # stopped, not left running
    assert not module.served(port)


@pytest.mark.parametrize(
    "case, says",
    [("translocated", "WHERE_MAC"), ("folder", "WHERE_MAC"), ("applications", "CANNOT_CHANGE"), ("refused", "NOT_ALLOWED")],
)
def test_where_this_mac_does_not_let_the_app_replace_itself_nothing_changes_and_the_download_opens_in_the_browser(
    mac_update, tmp_path, case, says
):
    mac, page, module, update, browser, lines = mac_update(
        translocated=case == "translocated", folder="Documents" if case == "folder" else "Applications"
    )
    mac.refuses = case == "refused"
    before = tree(tmp_path)
    if case in ("folder", "applications"):
        os.chmod(mac.folder, 0o555)
        if os.access(mac.folder, os.W_OK):
            pytest.skip("this user can write anywhere")
    try:
        update.run("99.0.0")
    finally:
        os.chmod(mac.folder, 0o755)
    assert update.state is module.State.COULD_NOT and not update.finished
    assert update.line == f"{getattr(module, says)} {BROWSER}"
    assert browser == [f"{page.url}/download/app-v99.0.0/KnowsisApp-mac.dmg"]
    assert tree(tmp_path) == before, "no staging folder is left behind, and the App is as it was"
    assert mac.mounted == [] and mac.started == []


def test_an_account_that_cannot_change_the_applications_folder_is_not_told_to_move_the_app_there():
    module = load()
    assert module.CANNOT_CHANGE == "This account cannot change your Applications folder, so this Knowsis App cannot replace itself."
    assert "Move it" in module.WHERE_MAC and "Move it" not in module.CANNOT_CHANGE


@pytest.mark.parametrize(
    "case",
    [
        "short", "not an image", "unsigned", "wrong id", "wrong version", "copy is not signed", "busy at yes",
        "busy after the download", "release exits at start", "release never answers", "release serves another version",
        "copy changes when it runs",
    ],
)
def test_when_the_update_itself_fails_the_app_is_as_it_was_and_the_browser_is_not_sent_for_the_same_file(
    mac_update, tmp_path, monkeypatch, case
):
    mac, page, module, update, browser, lines = mac_update(
        files={"KnowsisApp-mac.dmg": b"not a disk image" if case == "not an image" else GOOD_DMG}, short=case == "short"
    )
    mac.signed, mac.copy_signed = case != "unsigned", case != "copy is not signed"
    mac.running_changes_it = case == "copy changes when it runs"
    mac.identifier = "io.example.other" if case == "wrong id" else BUNDLE_ID
    mac.version = "99.0.1" if case == "wrong version" else "99.0.0"
    mac.proof = {"release exits at start": "exits", "release never answers": "never answers"}.get(case, "answers")
    mac.serves = "99.0.1" if case == "release serves another version" else None
    working = {tmp_path: threading.Event()}
    if case == "busy at yes":
        monkeypatch.setattr(knowsis_companion.server, "in_use", working)
    if case == "busy after the download":  # a transcription starts while the update downloads
        mac.on_attach = lambda: monkeypatch.setattr(knowsis_companion.server, "in_use", working)
    before = tree(tmp_path)
    started = time.monotonic()
    update.run("99.0.0")
    if case == "release exits at start":
        assert time.monotonic() - started < 1.5, "a release that has ended is not waited for"
    expected = {"short": module.INCOMPLETE, "busy at yes": module.BUSY, "busy after the download": module.BUSY}
    assert update.state is module.State.COULD_NOT and not update.finished
    assert update.line == expected.get(case, module.NOT_THE_APP)
    assert browser == [] and mac.exchanges == [] and mac.started == []
    assert tree(tmp_path) == before and mac.mounted == []
    for spare in mac.spares:
        with pytest.raises(ProcessLookupError):
            os.kill(spare["pid"], 0)  # what the update started to prove the copy is stopped
    if case == "busy after the download":
        assert lines.count(WAITING) == 1, "it waited, and said so"


WAITING = "Waiting for the Studio's work to finish, to install Knowsis App 99.0.0."


def test_work_that_ends_while_the_finished_download_waits_does_not_cost_the_download(mac_update, monkeypatch, tmp_path):
    mac, page, module, update, browser, lines = mac_update()
    working = {tmp_path: threading.Event()}
    mac.on_attach = lambda: monkeypatch.setattr(knowsis_companion.server, "in_use", working)  # while it downloads
    update.report = lambda line: (lines.append(line), line == WAITING and working.clear())  # the work ends once it waits
    update.run("99.0.0")
    assert update.state is module.State.RESTARTING and update.finished
    assert lines[-4:] == ["Installing Knowsis App 99.0.0.", WAITING, "Installing Knowsis App 99.0.0.", "Restarting the Knowsis App."]
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == NEW


def test_a_window_closed_while_the_update_installs_stops_it_before_anything_is_swapped(mac_update, tmp_path):
    mac, page, module, update, browser, lines = mac_update()
    before = tree(tmp_path)
    mac.on_attach = lambda: setattr(update, "closed", True)  # the person closes the window while it installs
    update.run("99.0.0")
    assert update.line == module.CLOSED and not update.finished
    assert tree(tmp_path) == before and mac.mounted == []
    assert mac.exchanges == [] and mac.started == [] and browser == []


def test_a_window_closed_while_the_update_waits_for_the_studio_stops_it_at_once(mac_update, monkeypatch, tmp_path):
    mac, page, module, update, browser, lines = mac_update()
    monkeypatch.setattr(module, "BUSY_WAIT", 60)
    working = {tmp_path: threading.Event()}  # never ends
    mac.on_attach = lambda: monkeypatch.setattr(knowsis_companion.server, "in_use", working)
    update.report = lambda line: (lines.append(line), line == WAITING and setattr(update, "closed", True))
    started = time.monotonic()
    update.run("99.0.0")
    assert update.line == module.CLOSED and time.monotonic() - started < 10
    assert mac.exchanges == [] and mac.started == []


def test_a_window_closed_after_the_swap_does_not_stop_the_update(mac_update):
    mac, page, module, update, browser, lines = mac_update()
    update.report = lambda line: (lines.append(line), line.startswith("Restarting") and setattr(update, "closed", True))
    update.run("99.0.0")
    assert update.finished and (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == NEW


def test_a_plan_request_in_flight_counts_as_busy_at_yes(mac_update, monkeypatch):
    mac, page, module, update, browser, lines = mac_update()
    monkeypatch.setattr(knowsis_companion.server, "answering", {object()})
    update.run("99.0.0")
    assert update.line == module.BUSY == (
        "The Knowsis App is working for the Studio right now, so it did not update. It asks again at the next check."
    )
    assert page.asked == [] and mac.exchanges == []


def test_the_words_for_a_download_or_a_check_that_failed_say_what_may_have_happened_and_what_to_do_next():
    module = load()
    assert "the connection may have broken, GitHub may not have the file, or this Mac may be out of room" in module.INCOMPLETE
    assert module.INCOMPLETE.endswith("Nothing was changed. It asks again within a day.")
    assert "did not pass its check" in module.NOT_THE_APP and "release itself may be at fault" in module.NOT_THE_APP


def test_a_copy_that_cannot_be_made_is_removed_whole_and_the_app_is_as_it_was(mac_update, tmp_path):
    mac, page, module, update, browser, lines = mac_update()
    mac.ditto_fails = True
    before = tree(tmp_path)
    update.run("99.0.0")
    assert tree(tmp_path) == before and mac.exchanges == [] and mac.mounted == []
    assert update.line == f"{module.NOT_INSTALLED} {BROWSER}" and len(browser) == 1


@pytest.mark.parametrize("case", ["never answers", "answers as another version", "hangs", "open fails", "server does not stop"])
def test_a_release_that_cannot_start_costs_the_person_nothing_the_old_app_is_back_at_its_name(mac_update, tmp_path, case):
    mac, page, module, update, browser, lines = mac_update()
    mac.new_app, mac.open_fails = case, case == "open fails"
    mac.server.stops = case != "server does not stop"
    before = tree(tmp_path)
    update.run("99.0.0")
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == OLD
    assert os.listdir(mac.folder) == ["Knowsis App.app"], "the bad copy is gone"
    assert tree(tmp_path) == before, "and everything is as it was"
    assert update.state is module.State.COULD_NOT and not update.finished
    assert update.line == module.NOT_STARTED
    assert "back where it was" in module.NOT_STARTED
    assert browser == [], "the download is what just failed"
    assert mac.exchanges == [(mac.old_copy, mac.bundle)] * 2, "swapped in, and swapped back"
    if case == "hangs":  # what the update started is stopped, and nothing else
        assert mac.hung.wait(5) is not None and mac.bystander.poll() is None


@pytest.mark.parametrize("case", ["the new App removed the old copy", "macOS refuses the exchange back"])
def test_when_the_old_app_cannot_be_put_back_the_releases_page_opens_and_the_words_say_where_the_old_app_is(mac_update, case):
    mac, page, module, update, browser, lines = mac_update()
    mac.new_app, mac.cleans = "answers as another version", case == "the new App removed the old copy"
    mac.refuses_back = case == "macOS refuses the exchange back"
    update.run("99.0.0")
    assert update.state is module.State.COULD_NOT and not update.finished
    assert update.line.startswith(module.NOT_PUT_BACK) and "as it was" not in update.line
    assert browser == [page.url], "the releases page, not the download of the release that just failed"
    assert "download" not in update.line and mac.exchanges == [(mac.old_copy, mac.bundle)] * 2, "it tried"
    if mac.cleans:
        assert "kept" not in update.line, "the old App is not there to be found"
    else:
        assert update.line.endswith(module.KEPT.format(".Knowsis App-update"))
        assert (mac.old_copy / "Contents" / "MacOS" / "Knowsis App").read_bytes() == OLD, "the old App is kept for the person"


def test_the_swap_is_one_exchange_of_two_paths_on_a_real_mac(tmp_path):
    if sys.platform != "darwin":
        pytest.skip("renamex_np is macOS's")
    module = load()
    for name in "ab":
        (tmp_path / name).mkdir()
        (tmp_path / name / "who").write_text(name)
    module.exchange(tmp_path / "a", tmp_path / "b")
    assert [(tmp_path / name / "who").read_text() for name in "ab"] == ["b", "a"]
    with pytest.raises(FileNotFoundError):
        module.exchange(tmp_path / "a", tmp_path / "nothing")


def test_stopping_what_an_update_started_leaves_every_other_process_alone(monkeypatch):
    module = load()
    bundle = Path("/Applications/Knowsis App.app")
    program = f"{bundle}/Contents/MacOS/Knowsis App"
    ours, other_token, browser, nearby = (subprocess.Popen(["sleep", "60"]) for _ in range(4))
    try:
        ps = (
            f"{ours.pid} {program} KNOWSIS_UPDATE=abc123\n"
            f"{other_token.pid} {program} KNOWSIS_UPDATE=zzz999\n"
            f"{browser.pid} /Applications/Google Chrome.app/Contents/MacOS/Google Chrome KNOWSIS_UPDATE=abc123 PATH={bundle}/Contents\n"
            f"{nearby.pid} {bundle}.old/Contents/MacOS/Knowsis App KNOWSIS_UPDATE=abc123\n"
        ).encode()
        monkeypatch.setattr(module.subprocess, "run", lambda *a, **k: SimpleNamespace(stdout=ps))
        module.stop_inside(bundle, "abc123")
        assert ours.wait(5) is not None
        assert [p.poll() for p in (other_token, browser, nearby)] == [None] * 3
    finally:
        for process in (ours, other_token, browser, nearby):
            process.kill()


def test_stopping_what_an_update_started_finds_it_when_macos_spells_an_accented_folder_another_way(monkeypatch):
    # open -n gives the new App its path with é as e and a combining accent; the installed path has the one letter.
    module = load()
    composed, decomposed = unicodedata.normalize("NFC", "/Apps é/Knowsis App.app"), unicodedata.normalize("NFD", "/Apps é/Knowsis App.app")
    assert composed != decomposed
    ours, nearby = (subprocess.Popen(["sleep", "60"]) for _ in range(2))
    try:
        ps = (
            f"{ours.pid} {decomposed}/Contents/MacOS/Knowsis App KNOWSIS_UPDATE=abc123\n"
            f"{nearby.pid} {decomposed}.old/Contents/MacOS/Knowsis App KNOWSIS_UPDATE=abc123\n"
        ).encode()
        monkeypatch.setattr(module.subprocess, "run", lambda *a, **k: SimpleNamespace(stdout=ps))
        module.stop_inside(Path(composed), "abc123")
        assert ours.wait(5) is not None and nearby.poll() is None
    finally:
        for process in (ours, nearby):
            process.kill()


def program_in(folder, wait=("-c", "import time; time.sleep(60)"), **env):
    """A process that waits, with the path of a program in `folder` as its own: what ps shows of a running App."""
    program = folder / "Contents" / "MacOS" / "Knowsis App"
    program.parent.mkdir(parents=True, exist_ok=True)
    program.touch()
    return subprocess.Popen([str(program), *wait], executable=PYTHON, env={**os.environ, **env})


def test_stopping_what_an_update_started_finds_it_by_its_program_and_the_token_on_a_real_mac(tmp_path):
    if sys.platform != "darwin":
        pytest.skip("ps eww is macOS's")
    token = os.urandom(8).hex()
    bundle = tmp_path / "Knowsis App.app"
    # Not /bin/sleep: ps does not show the environment of a program that macOS itself ships.
    ours, other_token = program_in(bundle, KNOWSIS_UPDATE=token), program_in(bundle)
    browser = program_in(tmp_path / "Chrome.app", KNOWSIS_UPDATE=token)  # a browser that inherited the token
    try:
        time.sleep(1)
        load().stop_inside(bundle, token)
        assert ours.wait(5) is not None and other_token.poll() is None and browser.poll() is None
    finally:
        for process in (ours, other_token, browser):
            process.kill()


def test_stopping_what_an_update_started_finds_it_in_an_accented_folder_spelled_the_other_way_on_a_real_mac(tmp_path):
    if sys.platform != "darwin":
        pytest.skip("ps eww is macOS's")
    token = os.urandom(8).hex()
    bundle = Path(unicodedata.normalize("NFC", str(tmp_path / "Apps é" / "Knowsis App.app")))
    ours = program_in(Path(unicodedata.normalize("NFD", str(bundle))), KNOWSIS_UPDATE=token)  # as open -n starts it
    try:
        time.sleep(1)
        load().stop_inside(bundle, token)
        assert ours.wait(5) is not None
    finally:
        ours.kill()


def test_a_copy_that_a_kill_left_running_is_stopped_with_its_folder_at_the_next_ordinary_start_on_a_real_mac(
    frozen, monkeypatch, tmp_path
):
    if sys.platform != "darwin":
        pytest.skip("ps is macOS's")
    bundle = tmp_path / "Applications" / "Knowsis App.app"
    module = load()
    stage = module.staging(bundle)
    monkeypatch.setattr(sys, "executable", str(bundle / "Contents" / "MacOS" / "Knowsis App"))
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "temp"))
    wait = ["-c", "import time; time.sleep(60)"]
    orphan = program_in(stage / "Knowsis App.app")  # the copy, proved on its spare port when the App was killed
    installed = program_in(bundle)  # another App, in the installed place
    in_its_words = [PYTHON, *wait, str(stage / "Knowsis App.app" / "Contents" / "MacOS" / "Knowsis App")]
    names_it = subprocess.Popen(in_its_words, env={**os.environ, "PWD": str(stage / "Knowsis App.app")})  # runs from elsewhere
    try:
        time.sleep(1)
        module.remove_leftovers()
        assert orphan.wait(5) is not None, "the copy kept serving"
        assert installed.poll() is None and names_it.poll() is None
        assert not stage.exists()
    finally:
        for process in (orphan, installed, names_it):
            process.kill()


def test_the_old_app_copes_with_the_new_one_having_removed_the_old_copy_already(mac_update):
    mac, page, module, update, browser, lines = mac_update()
    starts = mac.starts
    mac.starts = lambda version: (shutil.rmtree(mac.old_copy.parent), starts(version))  # the new App cleans up as it serves
    update.run("99.0.0")
    assert update.finished and os.listdir(mac.folder) == ["Knowsis App.app"]


def test_a_leftover_from_a_cut_short_update_is_removed_once_the_new_app_serves_and_not_before(
    frozen, monkeypatch, tmp_path, close_what_a_test_opened
):
    monkeypatch.setenv("KNOWSIS_APP_RELEASES", "http://127.0.0.1:9")
    mac = Mac(monkeypatch, tmp_path, close_what_a_test_opened)
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "temp"))
    make_bundle(mac.old_copy, b"left over")
    crashed = tmp_path / "temp" / "knowsis-update-abc"
    (crashed / "image").mkdir(parents=True)
    (crashed / "KnowsisApp-mac.dmg").write_bytes(b"half")
    mac.mounted.append(crashed / "image")
    window(monkeypatch, starts=False)
    time.sleep(0.2)
    assert mac.old_copy.parent.exists() and crashed.exists(), "the server is not running, so nothing is removed"
    window(monkeypatch)
    until(lambda: not crashed.exists() and not mac.old_copy.parent.exists())
    assert os.listdir(mac.folder) == ["Knowsis App.app"] and not crashed.exists()
    assert ["hdiutil", "detach", "-force", str(crashed / "image")] in mac.commands, "the image is detached first"
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == OLD


def test_the_app_an_update_started_leaves_the_old_app_in_the_staging_folder_alone(
    frozen, monkeypatch, tmp_path, close_what_a_test_opened
):
    mac = Mac(monkeypatch, tmp_path, close_what_a_test_opened)
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "temp"))
    make_bundle(mac.old_copy, OLD)
    (tmp_path / "temp" / "knowsis-update-abc").mkdir(parents=True)
    module = load()
    monkeypatch.setenv("KNOWSIS_UPDATE", "abc123")  # what `open --env` gave the App the update started
    module.remove_leftovers()
    assert (mac.old_copy / "Contents" / "MacOS" / "Knowsis App").read_bytes() == OLD
    assert (tmp_path / "temp" / "knowsis-update-abc").exists()
    monkeypatch.delenv("KNOWSIS_UPDATE")  # the next ordinary start
    module.remove_leftovers()
    assert not mac.old_copy.parent.exists() and not (tmp_path / "temp" / "knowsis-update-abc").exists()


def test_the_pop_up_is_asked_only_after_the_clean_up_has_ended_so_that_it_cannot_remove_what_the_update_makes(
    latest, frozen, monkeypatch
):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    asked_when_it_ended = []

    def cleanup(module):
        time.sleep(0.5)  # longer than a check of the releases page
        asked_when_it_ended.append(len(module.asked))

    module, root, lines, button = window(monkeypatch, update=True, answer=False, cleanup=cleanup)
    assert asked_when_it_ended == [0] and len(module.asked) == 1


def test_the_companion_from_source_removes_nothing_at_start(monkeypatch, tmp_path, close_what_a_test_opened):
    mac = Mac(monkeypatch, tmp_path, close_what_a_test_opened)
    make_bundle(mac.old_copy, b"mine")
    window(monkeypatch)
    time.sleep(0.2)
    assert mac.old_copy.parent.exists()


def test_it_does_not_ask_while_a_transcription_runs_and_asks_at_the_next_check(app, frozen, monkeypatch, tmp_path):
    monkeypatch.setattr(app, "newer", lambda: "99.0.0")
    monkeypatch.setattr(app, "DAY", 0.01)
    running = {tmp_path: threading.Event()}
    monkeypatch.setattr(knowsis_companion.server, "in_use", running)
    asked = []
    app.check_for_updates(asked.append)
    time.sleep(0.2)
    assert asked == []
    running.clear()
    until(lambda: asked)
    monkeypatch.setattr(app, "DAY", 3600)  # so the checks end with this test
    assert asked[:1] == ["99.0.0"]


def test_it_does_not_ask_while_a_plan_request_is_being_answered(app, frozen, monkeypatch):
    monkeypatch.setattr(app, "newer", lambda: "99.0.0")
    monkeypatch.setattr(app, "DAY", 0.01)
    monkeypatch.setattr(knowsis_companion.server, "answering", {object()})
    asked = []
    app.check_for_updates(asked.append)
    time.sleep(0.2)
    monkeypatch.setattr(app, "DAY", 3600)
    assert asked == []


def test_the_mac_window_asks_nothing_while_its_server_is_not_running_because_another_program_holds_the_port(
    latest, frozen, monkeypatch
):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    module, root, lines, button = window(monkeypatch, starts=False, update=True, answer=True)
    assert module.asked == []
    assert shown(lines) == [module.STOPPED, module.MAC]


def test_the_mac_window_asks_nothing_once_its_server_has_stopped(latest, frozen, monkeypatch):
    # After an update that did not start, for one, the server is stopped: no install until the App is opened again.
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    module, root, lines, button = window(monkeypatch, starts="died", update=True, answer=True)
    assert module.asked == []


def test_the_mac_window_shows_the_update_line_and_closes_itself_when_the_new_app_has_started(
    latest, frozen, monkeypatch
):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    seen = []

    def run(self, version):  # the update, as far as the window can see it
        State = self.set.__func__.__globals__["State"]
        self.version, self.state, self.percent = version, State.DOWNLOADING, 40
        time.sleep(0.1)
        seen.append(self.line)
        self.state, self.finished = State.RESTARTING, True

    module, root, lines, button = window(monkeypatch, update=True, answer=True, restarts=run)
    assert "Downloading Knowsis App 99.0.0: 40%" in seen
    assert "Downloading Knowsis App 99.0.0: 40%" in shown(lines) or "Restarting the Knowsis App." in shown(lines)
    assert root.ended_itself, "the window did not close when the update had started the new App"


@pytest.mark.parametrize("state, waits", [("INSTALLING", True), ("WAITING", True), ("RESTARTING", True), ("DOWNLOADING", False)])
def test_closing_the_window_while_the_update_installs_hides_it_at_once_and_quits_when_the_update_has_ended(
    latest, frozen, monkeypatch, state, waits
):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    begun, ended, told = threading.Event(), [], []

    def run(self, version):  # an update that takes a while, as proving the copy and waiting for the new App do
        self.set(getattr(self.set.__func__.__globals__["State"], state))
        begun.set()
        time.sleep(0.5)
        told.append(self.closed)  # the window told it the person had closed it
        ended.append(time.monotonic())

    module, root, lines, button = window(monkeypatch, update=True, answer=True, restarts=run, close_on=begun)
    assert root.quit_asked
    if waits:
        assert told == [True]
        assert root.hidden_at and root.hidden_at < ended[0] - 0.3, "the window was hidden at once, not after the wait"
        assert ended and root.quit_at >= ended[0], "and the App quit only when the update had ended"
    else:  # nothing has been changed yet: a close is a close
        assert not root.hidden_at and (not ended or root.quit_at < ended[0])


def test_after_an_update_that_did_not_start_the_window_says_the_app_has_stopped_and_not_that_it_is_running(
    latest, frozen, monkeypatch
):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    done = threading.Event()

    def run(self, version):  # the old App's server is stopped for the restart, and the new App does not start
        State = self.set.__func__.__globals__["State"]
        self.set(State.RESTARTING)
        self.server.should_exit = True
        time.sleep(0.3)
        self.set(State.COULD_NOT, reason=self.set.__func__.__globals__["NOT_STARTED"])
        time.sleep(0.5)  # the window's own turns see it
        done.set()

    module, root, lines, button = window(monkeypatch, update=True, answer=True, restarts=run, close_on=done)
    assert shown(lines) == [module.STOPPED_BY_UPDATE, module.MAC, module.NOT_STARTED]
    assert module.RUNNING not in shown(lines) and module.STOP not in shown(lines)


def test_while_the_update_restarts_the_window_says_only_that_and_not_that_the_app_is_running(latest, frozen, monkeypatch):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    done = threading.Event()

    def run(self, version):  # the server is stopped for the restart, and the new App has not answered yet
        self.set(self.set.__func__.__globals__["State"].RESTARTING)
        self.server.should_exit = True
        time.sleep(0.3)  # the window's own turns see it
        done.set()
        time.sleep(0.3)

    module, root, lines, button = window(monkeypatch, update=True, answer=True, restarts=run, close_on=done)
    assert shown(lines) == ["Restarting the Knowsis App."]


def test_when_it_cannot_update_in_place_the_mac_window_says_why_and_stays_open(latest, frozen, monkeypatch):
    page = latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")  # this Python is no Mac App bundle
    module, root, lines, button = window(monkeypatch, update=True, answer=True)
    assert [url for url in module.opened if url != STUDIO] == [f"{page.url}/download/app-v99.0.0/KnowsisApp-mac.dmg"]
    assert shown(lines)[-1].endswith(BROWSER)
    assert not root.ended_itself


def test_one_update_runs_at_a_time_and_one_that_ended_in_the_browser_does_not_stop_the_next(app):
    runs, go = [], threading.Event()
    app.Update.run = lambda self, version: runs.append(version) or go.wait(5)
    update = app.Update(None)
    update.start("1.0.0")
    update.start("2.0.0")  # asked again while the first still runs
    until(lambda: runs)
    assert runs == ["1.0.0"]
    go.set()
    update.worker.join(5)
    update.start("3.0.0")
    update.worker.join(5)
    assert runs == ["1.0.0", "3.0.0"]


def test_when_the_update_has_worked_the_old_app_quits_even_if_its_worker_has_not_quite_ended(latest, frozen, monkeypatch):
    # The worker sets `finished` as its last step; a turn of the window may read it while the thread still lives.
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")

    def run(self, version):
        self.set(self.set.__func__.__globals__["State"].RESTARTING)
        self.server.should_exit = True
        self.finished = True  # the new App answered
        time.sleep(0.5)  # the thread has not ended when the window looks

    module, root, lines, button = window(monkeypatch, update=True, answer=True, restarts=run)
    assert root.ended_itself, "the old App stayed open, hidden, after the update had worked"
