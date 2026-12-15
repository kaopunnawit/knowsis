"""The Knowsis App with the Studio built into it: the Studio in the App's own window (ADR 0007), with stand-ins for
pywebview and the server, so no window opens and no port is taken."""

import ctypes
import os
import re
import sys
import threading
import time
import urllib.request
from types import SimpleNamespace

import pytest
import test_knowsis_app as built
from test_knowsis_app import load, until

import knowsis_companion.server

frozen, latest = built.frozen, built.latest

PORT = 8795


class Handlers(list):
    def __iadd__(self, handler):
        self.append(handler)
        return self


class Window:
    """What the App asks of a pywebview window, written down."""

    def __init__(self, title, url=None, html=None, **options):
        self.url, self.html, self.options, self.titles, self.scripts, self.asked = url, html, options, [title], [], []
        self.events = SimpleNamespace(closing=Handlers(), loaded=threading.Event())
        self.hidden = self.destroyed = False
        self.answer = False

    @property
    def title(self):
        return self.titles[-1]

    @title.setter
    def title(self, title):
        self.titles.append(title)

    def create_confirmation_dialog(self, title, message):
        """pywebview's pop-up: on a Mac it shows the message alone, with the buttons OK and Cancel."""
        self.asked.append((title, message))
        return self.answer

    def evaluate_js(self, script):
        self.scripts.append(script)

    def hide(self):
        self.hidden = True

    def destroy(self):
        self.destroyed = True


class Companion:
    """The server, on its thread: it starts, or finds its port taken, and runs until it is told to stop."""

    def __init__(self, port=PORT, studio=None, pdf=None, starts=True):
        self.config, self.studio, self.pdf, self.starts = SimpleNamespace(port=port), studio, pdf, starts
        self.started = self.should_exit = False

    def run(self):
        self.started = self.starts
        while self.starts and not self.should_exit:
            time.sleep(0.01)


def studio_in_app(tmp_path):
    (tmp_path / "studio").mkdir()
    (tmp_path / "studio" / "index.html").write_text("<title>Knowsis Studio</title>")
    return tmp_path / "studio"


class Quit(BaseException):
    """Quit, Command-Q, the Dock's Quit and logging out end the process inside AppKit as soon as the window's closing
    handlers return: nothing after webview.start runs."""


def open_app(
    monkeypatch, tmp_path, platform="darwin", starts=True, answer=False, shows=True, fails=None, holder=None, screens=((1920, 1080),),
    setup=lambda app: None, person=lambda app, window: None,
):
    """Opens the built App with a Studio in it on `platform`, after `setup` has set stand-ins on it. Once the window
    `shows` the Studio, `person` acts on it; then the person quits, unless the App closed the window first. A quit the
    App refuses waits until the App destroys the window. `fails`: what webview.start raises. `holder`: the version of
    the App that holds the port when the server does not start. No releases page answers unless the test serves one."""
    app = load()
    if platform == "darwin":
        app.remove_leftovers = lambda: None  # never the real folders of this computer
        app.mac_delegate = lambda: None  # a subclass of pywebview's Cocoa delegate, which needs AppKit
    setup(app)
    if "KNOWSIS_APP_RELEASES" not in os.environ:
        monkeypatch.setenv("KNOWSIS_APP_RELEASES", "http://127.0.0.1:9")
    urllib.request.install_opener(urllib.request.build_opener())  # now, before sys.platform names another system
    monkeypatch.setattr(sys, "platform", platform)
    monkeypatch.setattr(app, "on_screen", lambda: True)
    monkeypatch.setattr(app, "no_window", lambda: None)
    monkeypatch.setattr(app, "served", lambda port: holder)
    studio = studio_in_app(tmp_path)
    companions, ended = [], []
    monkeypatch.setattr(knowsis_companion.server, "server", lambda port, studio, pdf: companions.append(Companion(port=port, studio=studio, pdf=pdf, starts=starts)) or companions[-1])
    monkeypatch.setenv("KNOWSIS_PORT", str(PORT))
    monkeypatch.setattr(knowsis_companion.server, "end_transcriptions", lambda: ended.append(time.monotonic()))
    fake = SimpleNamespace(settings={"ALLOW_DOWNLOADS": False}, windows=[], screens=[SimpleNamespace(width=w, height=h) for w, h in screens])

    def create_window(title, url=None, html=None, **options):
        fake.windows.append(Window(title, url, html, **options))
        fake.windows[-1].answer = answer
        return fake.windows[-1]

    def start(func=None, **options):
        fake.options = options
        if fails:
            raise fails
        threading.Thread(target=func, daemon=True).start()
        window = fake.windows[0]
        if shows:
            window.events.loaded.set()
        person(app, window)
        if window.destroyed:  # the App closed it, and webview.start returns
            return
        if any(handler() is False for handler in window.events.closing):  # the App keeps the window until it destroys it
            until(lambda: window.destroyed, 10)
            return
        raise Quit

    fake.create_window, fake.start = create_window, start
    monkeypatch.setitem(sys.modules, "webview", fake)
    try:
        assert app.run([]) == 0
    except Quit:
        pass
    window = fake.windows[0] if fake.windows else None
    return SimpleNamespace(app=app, webview=fake, window=window, companion=companions[0], studio=studio, ended=ended)


def test_the_app_shows_the_studio_it_serves_in_its_own_window_and_closing_it_stops_the_app(frozen, monkeypatch, tmp_path):
    opened = open_app(monkeypatch, tmp_path)
    assert opened.companion.studio == opened.studio
    assert opened.window.url == f"http://127.0.0.1:{PORT}/" and opened.window.title == "Knowsis"
    assert opened.window.options == {"width": 1280, "height": 860, "text_select": True}  # its words can be selected and copied
    # Storage that lasts from one run to the next, and a download asks where to save instead of leaving the Studio.
    assert opened.webview.options == {"private_mode": False, "storage_path": None}
    assert opened.webview.settings["ALLOW_DOWNLOADS"] is True
    # WKWebView prints no page in a frame, which is how the Studio prints, so on a Mac the App makes its PDFs.
    from knowsis_companion.mac_pdf import make_pdf

    assert opened.companion.pdf is make_pdf
    # Quit: the server stops, and so does every transcription, before Quit ends the process.
    assert opened.companion.should_exit and opened.ended


def test_on_windows_the_studio_s_storage_is_in_the_knowsis_folder(frozen, monkeypatch, tmp_path):
    monkeypatch.setenv("KNOWSIS_HOME", str(tmp_path / "home"))
    opened = open_app(monkeypatch, tmp_path, platform="win32")
    assert opened.webview.options == {"private_mode": False, "storage_path": str(tmp_path / "home" / "window")}
    assert opened.companion.pdf is None  # WebView2 prints the Studio's frames itself


def test_with_its_port_taken_the_window_says_another_knowsis_app_runs_and_asks_about_no_update(frozen, latest, monkeypatch, tmp_path):
    latest("app-v99.0.0")
    opened = open_app(monkeypatch, tmp_path, starts=False, answer=True, person=lambda app, window: time.sleep(0.3))
    assert opened.window.url is None and opened.app.ANOTHER_APP in opened.window.html
    assert opened.window.options["text_select"] is True
    assert opened.window.asked == []


def test_a_newer_release_is_asked_about_in_the_window_after_the_clean_up_and_yes_shows_its_progress_and_restarts(
    frozen, latest, monkeypatch, tmp_path
):
    latest("app-v99.0.0")
    cleaned = []

    def run(self, version):  # the update, as far as the window can see it
        State = self.set.__func__.__globals__["State"]
        self.version = version
        self.set(State.DOWNLOADING, 40)
        self.set(State.RESTARTING)
        self.finished = True

    def setup(app):
        app.remove_leftovers = lambda: time.sleep(0.3) or cleaned.append(len(opened_window().asked))
        app.Update.run = run

    opened_window = lambda: sys.modules["webview"].windows[0]  # noqa: E731
    opened = open_app(monkeypatch, tmp_path, answer=True, setup=setup, person=lambda app, window: until(lambda: window.destroyed, 10))
    question, = opened.window.asked
    assert question == ("Knowsis App update", f"Knowsis App 99.0.0 is available. You have 0.1.3. Update it now?\n\n{opened.app.WINDOW_YES}")
    # The pop-up's words name its own buttons.
    assert "OK downloads" in question[1] and "choose Cancel" in question[1] and not re.search(r"\b(Yes|No)\b", question[1])
    assert cleaned == [0], "the pop-up came before the clean-up had ended"
    assert opened.window.titles[1:] == ["Knowsis: Downloading Knowsis App 99.0.0: 40%", "Knowsis: Restarting the Knowsis App."]
    assert opened.window.destroyed, "the window stayed open when the new App had started"


def test_an_update_that_cannot_be_done_says_why_in_an_alert_and_the_window_stays(frozen, latest, monkeypatch, tmp_path):
    page = latest("app-v99.0.0")
    opener = []

    def setup(app):
        monkeypatch.setattr(app.webbrowser, "open", opener.append)

    # This Python is no Mac App bundle, so it cannot replace itself.
    opened = open_app(monkeypatch, tmp_path, answer=True, setup=setup, person=lambda app, window: until(lambda: window.scripts, 10))
    assert opener == [f"{page.url}/download/app-v99.0.0/KnowsisApp-mac.dmg"]
    said, = opened.window.scripts
    assert said.startswith('setTimeout(() => alert("This Knowsis App cannot replace itself where it is.') and opened.app.BROWSER in said
    assert opened.window.title == "Knowsis" and not opened.window.destroyed


@pytest.mark.parametrize("swapped", [True, False])
def test_closing_the_window_while_an_update_runs_hides_it_until_the_update_ends_only_once_it_has_swapped(
    frozen, latest, monkeypatch, tmp_path, swapped
):
    latest("app-v99.0.0")
    begun, ended = threading.Event(), []

    def run(self, version):
        State = self.set.__func__.__globals__["State"]
        self.set(State.RESTARTING if swapped else State.DOWNLOADING)
        begun.set()
        time.sleep(0.4)
        ended.append(self.closed)

    def setup(app):
        app.Update.run = run

    opened = open_app(monkeypatch, tmp_path, answer=True, setup=setup, person=lambda app, window: begun.wait(10))
    if swapped:  # not left without its undo: hidden at once, and closed when the update has ended
        assert opened.window.hidden and opened.window.destroyed and ended == [True]
        assert not opened.companion.should_exit or opened.ended
    else:  # nothing has been changed yet: a close is a close
        assert not opened.window.hidden and not opened.window.destroyed and opened.companion.should_exit


def test_on_windows_a_message_box_asks_as_the_console_did(frozen, latest, monkeypatch, tmp_path):
    latest("app-v99.0.0")
    asked = []
    # The App's real clean-up of what a Mac update left, on a computer with no ps or hdiutil.
    monkeypatch.setattr(sys, "executable", str(tmp_path / "Downloads" / "KnowsisApp.exe"))
    monkeypatch.setenv("PATH", str(tmp_path / "no-programs"))

    def setup(app):
        app.ask_in_console = asked.append

    opened = open_app(monkeypatch, tmp_path, platform="win32", setup=setup, person=lambda app, window: until(lambda: asked, 10))
    assert asked == ["99.0.0"] and opened.window.asked == []


def test_without_a_web_view_the_app_opens_the_studio_it_serves_in_the_browser_and_says_so(frozen, monkeypatch, tmp_path, capsys):
    app = load()
    studio = studio_in_app(tmp_path)
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(app, "no_window", lambda: "")
    timers, served, opened = [], [], []
    monkeypatch.setattr(app.threading, "Timer", lambda wait, act: timers.append(act) or SimpleNamespace(start=lambda: None))
    monkeypatch.setattr(app, "main", lambda arguments: served.append(arguments) or 0)
    monkeypatch.setattr(app.webbrowser, "open", opened.append)
    assert app.run([]) == 0
    assert served == [["serve", "--port", "8780", "--studio", str(studio)]]
    timers[0]()
    assert opened == ["http://127.0.0.1:8780/"]
    assert capsys.readouterr().out.splitlines() == [app.IN_BROWSER.format("http://127.0.0.1:8780/"), app.STOP, ""]
    # KNOWSIS_PORT: a check beside the App a person uses, in the browser too.
    monkeypatch.setenv("KNOWSIS_PORT", "8891")
    assert app.run([]) == 0
    timers[1]()
    assert served[1] == ["serve", "--port", "8891", "--studio", str(studio)] and opened[1] == "http://127.0.0.1:8891/"


def test_on_windows_without_webview2_the_console_shows_itself_and_says_how_to_get_the_window(frozen, monkeypatch, tmp_path, capsys):
    app = load()
    studio_in_app(tmp_path)
    monkeypatch.setattr(sys, "platform", "win32")
    shown = []
    windll = SimpleNamespace(kernel32=SimpleNamespace(GetConsoleWindow=lambda: 42), user32=SimpleNamespace(ShowWindow=lambda *a: shown.append(a)))
    monkeypatch.setattr(app.ctypes, "windll", windll, raising=False)
    monkeypatch.setattr(app.threading, "Timer", lambda wait, act: SimpleNamespace(start=lambda: None))
    monkeypatch.setattr(app, "main", lambda arguments: 0)
    app.console(app.WEBVIEW2)
    assert shown == [(42, 5)]
    assert capsys.readouterr().out.splitlines() == [app.IN_BROWSER.format("http://127.0.0.1:8780/"), app.WEBVIEW2, app.STOP, ""]


@pytest.mark.parametrize("renderer, why", [("edgechromium", None), ("mshtml", "WEBVIEW2")])
def test_on_windows_only_webview2_runs_the_studio_in_the_app_s_window(monkeypatch, renderer, why):
    app = load()
    monkeypatch.setattr(sys, "platform", "win32")
    winforms = SimpleNamespace(renderer=renderer)
    monkeypatch.setitem(sys.modules, "webview", SimpleNamespace(platforms=SimpleNamespace(winforms=winforms)))
    monkeypatch.setitem(sys.modules, "webview.platforms", SimpleNamespace(winforms=winforms))
    monkeypatch.setitem(sys.modules, "webview.platforms.winforms", winforms)
    assert app.no_window() == (why and getattr(app, why))


def test_on_windows_a_web_view_that_cannot_load_says_why_and_not_that_webview2_is_missing(monkeypatch):
    app = load()
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setitem(sys.modules, "webview", SimpleNamespace(platforms=SimpleNamespace()))
    monkeypatch.setitem(sys.modules, "webview.platforms", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "webview.platforms.winforms", None)  # .NET or pythonnet could not load
    why = app.no_window()
    assert why.startswith("Why: ") and "WebView2" not in why


def test_a_mac_with_no_screen_or_no_pywebview_has_no_window(monkeypatch):
    app = load()
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setitem(sys.modules, "webview", SimpleNamespace())
    monkeypatch.setattr(app, "on_screen", lambda: False)
    assert app.no_window() == ""
    monkeypatch.setattr(app, "on_screen", lambda: True)
    assert app.no_window() is None
    monkeypatch.setitem(sys.modules, "webview", None)  # import webview raises ImportError
    assert app.no_window().startswith("Why: ")


def test_on_a_screen_smaller_than_the_window_the_window_fits_it(frozen, monkeypatch, tmp_path):
    opened = open_app(monkeypatch, tmp_path, platform="win32", screens=[(1280, 720)])  # 1080p at 150%
    assert (opened.window.options["width"], opened.window.options["height"]) == (1152, 648)


@pytest.mark.parametrize("platform", ["darwin", "win32"])
def test_opened_again_while_it_runs_the_app_brings_the_first_forward_and_shows_no_second_window(frozen, monkeypatch, tmp_path, platform):
    raised = []
    user32 = SimpleNamespace(FindWindowW=lambda kind, title: 7 if title == "Knowsis" else 0, ShowWindow=lambda *a: raised.append(a), SetForegroundWindow=lambda *a: raised.append(a))
    monkeypatch.setattr(ctypes, "windll", SimpleNamespace(user32=user32), raising=False)
    opened = open_app(monkeypatch, tmp_path, platform=platform, starts=False, holder="0.1.3")
    assert opened.window is None
    assert raised == ([(7, 9), (7,)] if platform == "win32" else [])


def test_a_window_that_shows_no_page_gives_way_to_the_browser(frozen, monkeypatch, tmp_path):
    consoles = []

    def setup(app):
        monkeypatch.setattr(app, "LOAD_WAIT", 0.2)
        monkeypatch.setattr(app, "console", lambda why="": consoles.append(why) or 0)

    # A broken WebView2: the window stays blank, and the App closes it after LOAD_WAIT.
    opened = open_app(monkeypatch, tmp_path, platform="win32", shows=False, setup=setup, person=lambda app, window: until(lambda: window.destroyed, 10))
    assert opened.window.destroyed and opened.companion.should_exit and consoles == [""]


def test_a_web_view_that_does_not_start_gives_way_to_the_browser_and_says_why(frozen, monkeypatch, tmp_path):
    consoles = []
    setup = lambda app: monkeypatch.setattr(app, "console", lambda why="": consoles.append(why) or 0)  # noqa: E731
    opened = open_app(monkeypatch, tmp_path, platform="win32", fails=RuntimeError("no WebView2 environment"), setup=setup)
    assert opened.companion.should_exit and consoles == ["Why: RuntimeError('no WebView2 environment')"]


def mac_delegate(monkeypatch, panel=None):
    """The Mac window's delegate, over a stand-in for pywebview's, whose file panel chooses files."""
    app = load()

    class BrowserDelegate:
        def webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler_(self, webview, parameters, frame, handler):
            handler(["pywebview's panel"])

    cocoa = SimpleNamespace(BrowserView=SimpleNamespace(BrowserDelegate=BrowserDelegate))
    monkeypatch.setitem(sys.modules, "webview.platforms.cocoa", cocoa)
    monkeypatch.setitem(sys.modules, "AppKit", SimpleNamespace(NSOpenPanel=SimpleNamespace(openPanel=lambda: panel), NSModalResponseOK=1))
    monkeypatch.setitem(sys.modules, "objc", SimpleNamespace(super=super))
    app.mac_delegate()
    return cocoa.BrowserView.BrowserDelegate()


def test_on_a_mac_a_page_whose_web_process_ended_loads_again(monkeypatch):
    view = SimpleNamespace(reloaded=0)
    view.reload = lambda: setattr(view, "reloaded", view.reloaded + 1)
    mac_delegate(monkeypatch).webViewWebContentProcessDidTerminate_(view)
    assert view.reloaded == 1


def test_on_a_mac_choose_a_folder_chooses_a_folder_and_a_file_input_keeps_its_own_panel(monkeypatch):
    panel = SimpleNamespace(runModal=lambda: 1, URLs=lambda: ["file:///Users/a/Lectures/"])
    panel.setCanChooseDirectories_ = lambda on: setattr(panel, "folders", on)
    panel.setCanChooseFiles_ = lambda on: setattr(panel, "files", on)
    delegate, chosen = mac_delegate(monkeypatch, panel), []
    run = delegate.webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler_
    run(None, SimpleNamespace(allowsDirectories=lambda: True), None, chosen.append)
    assert chosen == [["file:///Users/a/Lectures/"]] and (panel.folders, panel.files) == (True, False)
    run(None, SimpleNamespace(allowsDirectories=lambda: False), None, chosen.append)
    assert chosen[-1] == ["pywebview's panel"]
    panel.runModal = lambda: 0  # Cancel
    run(None, SimpleNamespace(allowsDirectories=lambda: True), None, chosen.append)
    assert chosen[-1] is None
