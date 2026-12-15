"""PDFs of the Studio's pages in the Knowsis App on a Mac. The App's window (WKWebView) prints no page in a frame, which
is how the Studio prints, so the Studio sends the page it laid out and the App prints it here: in a web view of its
own, off screen, with the page's scripts off and storage of its own, at the size the page's @page rule names. The
Studio downloads the PDF like any other file. Runs on any thread but the main one, which must run AppKit's loop (the
App's window does)."""

from __future__ import annotations

import re
import tempfile
import threading
from pathlib import Path

PT = {"mm": 72 / 25.4, "cm": 72 / 2.54, "in": 72.0, "px": 0.75, "pt": 1.0}
A4 = (210 * PT["mm"], 297 * PT["mm"])
WAIT = 120  # seconds a page has to load and print
# Loaded once its document, fonts and pictures are: the Studio sends a page that has laid itself out already. A new web
# view holds an empty page (about:blank) until the page given to it replaces that one.
LOADED = (
    "location.href !== 'about:blank' && document.readyState === 'complete' && document.fonts.status === 'loaded' "
    "&& [...document.images].every(i => i.complete)"
)


class PdfError(Exception):
    """Why no PDF was made, as a sentence for the person."""


def page_size(html: str) -> tuple[float, float]:
    """The page's paper in points, from its first @page rule's size: A4 (the default), "A4 landscape", or two lengths
    such as the case PDF's "1280px 720px". The rule is read from the page's own text, as WebKit keeps no size."""
    rule = re.search(r"@page\s*\{([^{}]*)", html)
    size = re.search(r"(?:^|;)\s*size\s*:\s*([^;]+)", rule[1]) if rule else None
    words = size[1].strip().lower().split() if size else []
    lengths = [re.fullmatch(r"([\d.]+)(mm|cm|in|px|pt)", w) for w in words]
    if len(words) == 2 and all(lengths):
        return tuple(float(m[1]) * PT[m[2]] for m in lengths)  # type: ignore[return-value]
    return (A4[1], A4[0]) if "landscape" in words else A4


def on_main(act, wait: float = 30):
    """Runs `act` on the main thread and answers what it returns."""
    from PyObjCTools import AppHelper

    box, done = {}, threading.Event()

    def run():
        try:
            box["value"] = act()
        except Exception as error:  # raised again on the caller's thread
            box["error"] = error
        done.set()

    AppHelper.callAfter(run)
    if not done.wait(wait):
        raise PdfError("The Knowsis App did not answer in time, so no PDF was made. Try again.")
    if "error" in box:
        raise box["error"]
    return box.get("value")


_ended = None


def ended_delegate():
    """A print operation's delegate that sets its `event` once the operation has run to its end (AppKit's own
    callback): the file is whole then, and the operation has let go of its window."""
    global _ended
    if _ended is None:
        import Foundation
        import objc

        class KnowsisPrintEnded(Foundation.NSObject):
            @objc.typedSelector(b"v@:@Z^v")
            def printOperationDidRun_success_contextInfo_(self, operation, success, context):
                self.success = bool(success)
                self.event.set()

        _ended = KnowsisPrintEnded
    delegate = _ended.alloc().init()
    delegate.event, delegate.success = threading.Event(), False
    return delegate


def make_pdf(html: str, base: str) -> bytes:
    """The PDF of a laid-out page; `base` is the App's own address, for any file the page names by a relative path."""
    import time

    import AppKit
    import Foundation
    import WebKit

    width, height = page_size(html)
    view: dict = {}

    def load():
        config = WebKit.WKWebViewConfiguration.alloc().init()
        config.setWebsiteDataStore_(WebKit.WKWebsiteDataStore.nonPersistentDataStore())
        config.defaultWebpagePreferences().setAllowsContentJavaScript_(False)
        frame = Foundation.NSMakeRect(0, 0, width / PT["px"], height / PT["px"])
        holder = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
            Foundation.NSOffsetRect(frame, -20000, -20000), AppKit.NSWindowStyleMaskBorderless, AppKit.NSBackingStoreBuffered, False
        )
        holder.setReleasedWhenClosed_(False)  # Python holds it: AppKit's own release at close would be one too many
        web = WebKit.WKWebView.alloc().initWithFrame_configuration_(frame, config)
        holder.setContentView_(web)
        holder.orderBack_(None)  # a web view in no window on screen lays nothing out
        web.loadHTMLString_baseURL_(html, Foundation.NSURL.URLWithString_(base))
        view.update(holder=holder, web=web)

    def loaded() -> bool:
        answer = threading.Event()
        box = {}

        def ask():
            view["web"].evaluateJavaScript_completionHandler_(LOADED, lambda value, error: box.update(value=value) or answer.set())

        on_main(ask)
        answer.wait(5)
        return bool(box.get("value"))

    on_main(load)
    try:
        end = time.monotonic() + WAIT
        while not loaded():
            if time.monotonic() > end:
                raise PdfError("The page did not finish loading, so no PDF was made. Try again.")
            time.sleep(0.1)
        with tempfile.TemporaryDirectory(prefix="knowsis-pdf-") as folder:
            out = Path(folder, "page.pdf")
            ended = ended_delegate()

            def print_it():
                info = AppKit.NSPrintInfo.sharedPrintInfo().copy()
                # AppKit keeps a paper's width and height in the order its orientation names.
                landscape = width > height
                info.setOrientation_(AppKit.NSPaperOrientationLandscape if landscape else AppKit.NSPaperOrientationPortrait)
                info.setPaperSize_(Foundation.NSMakeSize(width, height))
                for side in ("Top", "Bottom", "Left", "Right"):
                    getattr(info, f"set{side}Margin_")(0)  # the page's own @page margins, which WebKit applies
                info.setHorizontalPagination_(AppKit.NSPrintingPaginationModeAutomatic)
                info.setVerticalPagination_(AppKit.NSPrintingPaginationModeAutomatic)
                info.setJobDisposition_(AppKit.NSPrintSaveJob)
                info.dictionary()[AppKit.NSPrintJobSavingURL] = Foundation.NSURL.fileURLWithPath_(str(out))
                operation = view["web"].printOperationWithPrintInfo_(info)
                operation.setShowsPrintPanel_(False)
                operation.setShowsProgressPanel_(False)
                operation.view().setFrame_(Foundation.NSMakeRect(0, 0, width, height))
                operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo_(
                    view["holder"], ended, b"printOperationDidRun:success:contextInfo:", None
                )

            on_main(print_it)
            if not ended.event.wait(max(1, end - time.monotonic())) or not ended.success or not out.exists():
                raise PdfError("The PDF was not written. Try again.")
            return out.read_bytes()
    finally:
        on_main(lambda: view["holder"].close() if "holder" in view else None)
