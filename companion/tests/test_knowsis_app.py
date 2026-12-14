"""How the Knowsis App's download (scripts/knowsis_app.py) runs on each system."""

import ctypes
import importlib.util
import os
import plistlib
import shutil
import socket
import socketserver
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

import knowsis_companion
import knowsis_companion.server
import releases_stand_in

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

    class Server:  # what uvicorn's Server gives the console: a handle that can stop it, and the loop that serves
        should_exit = False
        config = SimpleNamespace(port=0)

        def run(self):
            served.append("serve")

    monkeypatch.setattr(knowsis_companion.server, "server", Server)
    monkeypatch.setattr(knowsis_companion.server, "end_on_console_close", lambda: served.append("console handler"))
    assert module.console() == 0
    assert served == ["console handler", "serve"]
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


def window(monkeypatch, starts=True, browser=True, answer=False, update=False, checks_while_open=0, restarts=None):
    """Runs the Mac window with a stand-in Tk and server: the server starts (or finds its port taken), Tk's
    loop turns a few times, then the person closes the window. With `update`, the loop goes on until the pop-up
    has been asked and answered, and a few turns after; `checks_while_open` more daily checks find the release
    while the pop-up stays open. Answers the module, Tk's root, the lines and the button."""
    module, made, reports = load(), [], []
    if restarts:
        module.Update.run = restarts  # a stand-in for the update itself

    class Var:
        def __init__(self, value=""):
            self.value = value

        def get(self):
            return self.value

        def set(self, value):
            self.value = value

    class Widget:
        def __init__(self, *args, **options):
            self.options, self.shown = options, False
            made.append(self)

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
            self.later, self.handlers, self.quit_asked, self.ended_itself = [], {}, False, False

        def quit(self):
            self.quit_asked = True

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
                if self.quit_asked or (turn >= 10 and (asked_for >= 10 or not update) and not restarts):
                    break  # with a newer release, until it was asked about, and a restart until the window quits
                if self.later:
                    command, args = self.later.pop(0)
                    time.sleep(0.02)
                    command(*args)
            self.ended_itself = self.quit_asked
            self.handlers["WM_DELETE_WINDOW"]()

    class Companion:
        def __init__(self):
            self.started = self.should_exit = False

        def run(self):
            self.started = starts  # with its port taken, uvicorn ends before it starts
            while starts and not self.should_exit:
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
    return [line.options.get("text") or line.options["textvariable"].get() for line in lines if line.shown]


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
YES = "Yes downloads the update and restarts the Knowsis App. Anything it is transcribing stops."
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
def frozen(monkeypatch):
    """The built App, as PyInstaller makes it, at version 0.1.3."""
    monkeypatch.setattr(sys, "frozen", True, raising=False)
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
    assert [url for url in module.opened if url != STUDIO] == [f"{page.url}/latest/download/KnowsisApp-mac.dmg"]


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


def test_the_windows_console_prints_it_and_asks_yes_or_no_in_front_and_when_it_cannot_update_in_place_yes_opens_the_exe(
    latest, frozen, monkeypatch, capsys, tmp_path
):
    page = latest("app-v99.0.0")
    # This copy of the App has nothing to swap in (the page sends no file), so Yes ends in the browser.
    (tmp_path / "KnowsisApp.exe").write_bytes(b"MZ the running one")
    monkeypatch.setattr(sys, "executable", str(tmp_path / "KnowsisApp.exe"))
    boxes = windows_boxes(monkeypatch, answer=True)
    module, timers = console(monkeypatch, "win32")
    until(lambda: module.opened)
    text, title, flags = boxes[0]
    assert (text, title) == (f"{QUESTION}\n\n{YES}", "Knowsis App update")
    assert flags & 0xF == MB_YESNO and flags & 0xF0 == MB_ICONQUESTION and flags & MB_TOPMOST
    assert text in capsys.readouterr().out
    assert module.opened == [f"{page.url}/latest/download/KnowsisApp.exe"]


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
    line = f"Knowsis App 99.0.0 is available. You have 0.1.3. Download it: {page.url}/latest/download/KnowsisApp-mac.dmg"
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


# The update in place: Yes downloads the release, swaps it for the running App and starts it.

BUNDLE_ID = "io.github.kaopunnawit.knowsis"
GOOD_DMG = b"a good disk image " * 250_000  # about 4.5 MB: several progress steps
GOOD_EXE = b"MZ the new one " * 250_000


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


def make_bundle(bundle, mark, identifier=BUNDLE_ID):
    (bundle / "Contents" / "MacOS").mkdir(parents=True)
    (bundle / "Contents" / "MacOS" / "Knowsis App").write_bytes(mark)
    (bundle / "Contents" / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": identifier}))


class Mac:
    """A Mac with the Knowsis App installed in a folder of its own. Only the programs that macOS provides are
    faked: hdiutil, codesign, ditto and open. Each answers as the real one does, on real files in a temporary folder."""

    def __init__(self, monkeypatch, tmp_path, translocated=False):
        self.folder = tmp_path / "AppTranslocation" / "ABCD" / "d" if translocated else tmp_path / "Applications"
        self.bundle = self.folder / "Knowsis App.app"
        make_bundle(self.bundle, b"the old App")
        self.signed, self.identifier = True, BUNDLE_ID
        self.mounted, self.started, self.commands = [], [], []
        self.server = Server()
        monkeypatch.setattr(sys, "platform", "darwin")
        monkeypatch.setattr(sys, "executable", str(self.bundle / "Contents" / "MacOS" / "Knowsis App"))
        monkeypatch.setattr(subprocess, "run", self.run)

    def run(self, command, check=False, **options):
        command = [str(part) for part in command]
        self.commands.append(command)
        failed = subprocess.CalledProcessError(1, command)
        if command[:2] == ["hdiutil", "attach"]:
            if Path(command[-1]).read_bytes() != GOOD_DMG:
                raise failed  # not a disk image
            mount = Path(command[command.index("-mountpoint") + 1])
            make_bundle(mount / "Knowsis App.app", b"the new App", self.identifier)
            self.mounted.append(mount)
        elif command[:2] == ["hdiutil", "detach"]:
            shutil.rmtree(command[2])
            self.mounted.remove(Path(command[2]))
            Path(command[2]).mkdir()
        elif command[0] == "codesign" and not self.signed:
            raise failed
        elif command[0] == "ditto":
            shutil.copytree(command[1], command[2], symlinks=True)
        elif command[0] == "open":
            self.started.append((command, self.server.should_exit, self.server.listening))
        return SimpleNamespace(returncode=0, stdout="")


def run_update(monkeypatch, tmp_path, latest, frozen, files=None, short=False, **options):
    """The Mac of `options`, a releases page with a new App, and the update run to its end."""
    mac = Mac(monkeypatch, tmp_path, **{k: v for k, v in options.items() if k == "translocated"})
    page = latest("app-v99.0.0", files={"KnowsisApp-mac.dmg": GOOD_DMG} if files is None else files, short=short)
    browser = []
    module = load()
    monkeypatch.setattr(module.webbrowser, "open", lambda url: browser.append(url) or True)
    lines = []
    update = module.Update(mac.server, report=lines.append)
    return mac, page, module, update, browser, lines


def test_yes_downloads_the_update_swaps_it_in_and_starts_the_new_app_after_the_server_has_stopped(
    monkeypatch, tmp_path, latest, frozen
):
    mac, page, module, update, browser, lines = run_update(monkeypatch, tmp_path, latest, frozen)
    update.run("99.0.0")
    assert update.state is module.State.RESTARTING and update.finished
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == b"the new App"
    assert os.listdir(mac.folder) == ["Knowsis App.app"], "nothing is left beside the App"
    assert mac.mounted == [] and ["hdiutil", "attach"] == mac.commands[0][:2]
    assert [command for command, *_ in mac.started] == [["open", "-n", str(mac.bundle)]]
    assert [(exited, listening) for _, exited, listening in mac.started] == [(True, False)], "the server had stopped"
    assert browser == []
    percents = [line for line in lines if line.endswith("%")]
    assert percents and percents[0].startswith("Downloading Knowsis App 99.0.0: ") and percents[-1].endswith(": 100%")
    assert lines[-2:] == ["Installing Knowsis App 99.0.0.", "Restarting the Knowsis App."]
    assert page.asked == ["/latest/download/KnowsisApp-mac.dmg"]


@pytest.mark.parametrize(
    "case, why",
    [
        ("short", "The update did not download completely."),
        ("not an image", "The downloaded update is not a good copy of the Knowsis App."),
        ("unsigned", "The downloaded update is not a good copy of the Knowsis App."),
        ("wrong id", "The downloaded update is not a good copy of the Knowsis App."),
        ("locked", "This Knowsis App cannot replace itself where it is. Move it into your Applications folder and open it from there."),
        ("translocated", "This Knowsis App cannot replace itself where it is. Move it into your Applications folder and open it from there."),
    ],
)
def test_when_the_update_cannot_be_done_the_app_on_disk_is_untouched_and_the_download_opens_in_the_browser(
    monkeypatch, tmp_path, latest, frozen, case, why
):
    files = {"KnowsisApp-mac.dmg": b"not a disk image" if case == "not an image" else GOOD_DMG}
    mac, page, module, update, browser, lines = run_update(
        monkeypatch, tmp_path, latest, frozen, files=files, short=case == "short", translocated=case == "translocated"
    )
    mac.signed, mac.identifier = case != "unsigned", "io.example.other" if case == "wrong id" else BUNDLE_ID
    before = tree(tmp_path)
    if case == "locked":
        os.chmod(mac.folder, 0o555)
        if os.access(mac.folder, os.W_OK):
            pytest.skip("this user can write anywhere")
    try:
        update.run("99.0.0")
    finally:
        os.chmod(mac.folder, 0o755)
    assert update.state is module.State.COULD_NOT and not update.finished
    assert update.line == f"{why} {BROWSER}"
    assert browser == [f"{page.url}/latest/download/KnowsisApp-mac.dmg"]
    assert tree(tmp_path) == before
    assert mac.mounted == [] and mac.started == []


def test_when_the_server_does_not_stop_the_update_is_installed_but_the_app_asks_to_be_opened_again(
    monkeypatch, tmp_path, latest, frozen
):
    mac, page, module, update, browser, lines = run_update(monkeypatch, tmp_path, latest, frozen)
    mac.server.stops = False
    monkeypatch.setattr(module, "STOP_WAIT", 0.3)
    update.run("99.0.0")
    assert update.state is module.State.COULD_NOT and not update.finished
    assert update.line == "The update is installed, but this Knowsis App could not restart. Close it and open Knowsis App again."
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == b"the new App"
    assert browser == [] and mac.started == []


def test_a_half_finished_swap_beside_the_app_is_removed_when_the_next_app_starts(app, frozen, monkeypatch, tmp_path):
    mac = Mac(monkeypatch, tmp_path)
    monkeypatch.setattr(app, "on_screen", lambda: True)  # this computer may not be a Mac
    for name in ("Knowsis App.app.old", "Knowsis App.app.new"):
        make_bundle(mac.folder / name, b"left over")
    app.run([])
    assert os.listdir(mac.folder) == ["Knowsis App.app"]
    assert (mac.bundle / "Contents" / "MacOS" / "Knowsis App").read_bytes() == b"the old App"


def test_the_companion_from_source_removes_nothing_at_start(app, monkeypatch, tmp_path):
    on(monkeypatch, app, "darwin")
    monkeypatch.setattr(sys, "executable", str(tmp_path / "bin" / "python"))
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin" / "python.old").write_bytes(b"mine")
    app.run([])
    assert (tmp_path / "bin" / "python.old").exists()


class Windows:
    """A PC with KnowsisApp.exe in a folder. Only what Windows does is faked: starting a program."""

    def __init__(self, monkeypatch, tmp_path):
        self.folder = tmp_path / "Downloads"
        self.folder.mkdir()
        self.exe = self.folder / "KnowsisApp.exe"
        self.exe.write_bytes(b"MZ the old one")
        self.server, self.started = Server(), []
        monkeypatch.setattr(sys, "platform", "win32")
        monkeypatch.setattr(sys, "executable", str(self.exe))

        def popen(command, **options):
            self.started.append((command, options, self.server.should_exit, self.server.listening))

        monkeypatch.setattr(subprocess, "Popen", popen)


def windows_update(monkeypatch, tmp_path, latest, file=GOOD_EXE, short=False):
    pc = Windows(monkeypatch, tmp_path)
    page = latest("app-v99.0.0", files={"KnowsisApp.exe": file}, short=short)
    module, browser, lines = load(), [], []
    monkeypatch.setattr(module.webbrowser, "open", lambda url: browser.append(url) or True)
    return pc, page, module, module.Update(pc.server, report=lines.append), browser, lines


def test_on_windows_yes_swaps_the_running_exe_aside_and_starts_the_new_one_in_a_console_of_its_own(
    monkeypatch, tmp_path, latest, frozen
):
    monkeypatch.setenv("KEEP", "this")
    pc, page, module, update, browser, lines = windows_update(monkeypatch, tmp_path, latest)
    update.run("99.0.0")
    assert update.state is module.State.RESTARTING and update.finished
    assert pc.exe.read_bytes() == GOOD_EXE
    assert sorted(os.listdir(pc.folder)) == ["KnowsisApp.exe", "KnowsisApp.exe.old"]
    assert (pc.folder / "KnowsisApp.exe.old").read_bytes() == b"MZ the old one"
    [(command, options, exited, listening)] = pc.started
    assert command == [str(pc.exe)] and (exited, listening) == (True, False)
    # PyInstaller (6.9 and later): a copy that outlives this one must not reuse the files this one unpacked.
    assert options["env"]["PYINSTALLER_RESET_ENVIRONMENT"] == "1" and options["env"]["KEEP"] == "this"
    assert options["creationflags"] == 0x10  # CREATE_NEW_CONSOLE
    assert lines[-2:] == ["Installing Knowsis App 99.0.0.", "Restarting the Knowsis App."]
    assert browser == []


@pytest.mark.parametrize("case", ["short", "not a program", "locked"])
def test_on_windows_a_bad_download_or_a_folder_it_cannot_change_leaves_the_exe_as_it_was(
    monkeypatch, tmp_path, latest, frozen, case
):
    pc, page, module, update, browser, lines = windows_update(
        monkeypatch, tmp_path, latest, file=b"<html>not found</html>" * 1000 if case == "not a program" else GOOD_EXE, short=case == "short"
    )
    if case == "locked":
        os.chmod(pc.folder, 0o555)
        if os.access(pc.folder, os.W_OK):
            pytest.skip("this user can write anywhere")
    try:
        update.run("99.0.0")
    finally:
        os.chmod(pc.folder, 0o755)
    assert update.state is module.State.COULD_NOT and not update.finished
    assert os.listdir(pc.folder) == ["KnowsisApp.exe"] and pc.exe.read_bytes() == b"MZ the old one"
    if case == "locked":
        assert update.line.startswith("This Knowsis App cannot replace itself in this folder.")
    assert update.line.endswith(BROWSER) and update.line != BROWSER
    assert browser == [f"{page.url}/latest/download/KnowsisApp.exe"] and pc.started == []


def test_on_windows_when_the_new_exe_cannot_take_its_place_the_old_one_comes_back(monkeypatch, tmp_path, latest, frozen):
    pc, page, module, update, browser, lines = windows_update(monkeypatch, tmp_path, latest)
    rename = os.rename

    def refuse_the_new_one(source, destination):
        if str(source).endswith(".new"):
            raise PermissionError("held by a virus scanner")
        rename(source, destination)

    monkeypatch.setattr(module.os, "rename", refuse_the_new_one)
    update.run("99.0.0")
    assert os.listdir(pc.folder) == ["KnowsisApp.exe"] and pc.exe.read_bytes() == b"MZ the old one"
    assert browser == [f"{page.url}/latest/download/KnowsisApp.exe"]


def test_on_windows_the_exe_an_earlier_update_set_aside_is_removed_when_the_next_one_starts(app, frozen, monkeypatch, tmp_path):
    pc = Windows(monkeypatch, tmp_path)
    (pc.folder / "KnowsisApp.exe.old").write_bytes(b"MZ the one before")
    app.run([])
    assert os.listdir(pc.folder) == ["KnowsisApp.exe"]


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


def test_the_mac_window_shows_the_update_line_and_closes_itself_when_the_new_app_has_started(
    latest, frozen, monkeypatch
):
    latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")
    seen = []

    def run(self, version):  # the update, as far as the window can see it
        self.version, self.state, self.percent = version, type(self.state).DOWNLOADING, 40
        time.sleep(0.1)
        seen.append(self.line)
        self.state, self.finished = type(self.state).RESTARTING, True

    module, root, lines, button = window(monkeypatch, update=True, answer=True, restarts=run)
    assert "Downloading Knowsis App 99.0.0: 40%" in seen
    assert "Downloading Knowsis App 99.0.0: 40%" in shown(lines) or "Restarting the Knowsis App." in shown(lines)
    assert root.ended_itself, "the window did not close when the update had started the new App"


def test_when_it_cannot_update_in_place_the_mac_window_says_why_and_stays_open(latest, frozen, monkeypatch):
    page = latest("app-v99.0.0")
    monkeypatch.setattr(sys, "platform", "darwin")  # this Python is no Mac App bundle
    module, root, lines, button = window(monkeypatch, update=True, answer=True)
    assert [url for url in module.opened if url != STUDIO] == [f"{page.url}/latest/download/KnowsisApp-mac.dmg"]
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
