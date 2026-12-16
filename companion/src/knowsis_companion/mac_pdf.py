"""PDFs of the Studio's pages in the Knowsis App on a Mac. The App's window (WKWebView) prints no page in a frame, which
is how the Studio prints, so the Studio sends the page it laid out and the App prints it here: in a web view of its
own, off screen, with the page's scripts off and storage of its own, at the size the page's @page rule names. The
Studio downloads the PDF like any other file. Runs on any thread but the main one, which must run AppKit's loop (the
App's window does)."""

from __future__ import annotations

import itertools
import json
import re
import shutil
import tempfile
import threading
from collections import Counter
from pathlib import Path

PT = {"mm": 72 / 25.4, "cm": 72 / 2.54, "in": 72.0, "px": 0.75, "pt": 1.0}
A4 = (210 * PT["mm"], 297 * PT["mm"])
WAIT = 120  # seconds a page has to load and print
# A picture that did not load: Chrome prints its alt text, or nothing, where WebKit draws a "?" icon. The picture stays
# in the page, hidden, so that a rule such as the handout's `.slide:not(:has(img))` still sees it. Only decoding tells
# a broken picture from one still being read: both can say they are complete and have no width yet.
BROKEN = """await Promise.all([...document.images].map(p => p.decode().catch(() => { p.after(p.alt); p.style.display = 'none'; })));
  return true"""
# The pictures a part of the page draws, between `top` and `bottom` and `left` and `right`: its PDF must hold each, at its
# size in pixels, the shorter side first. A picture shown twice, or under two addresses, is one; one drawn at no size or
# out of the part is none; an SVG picture draws as shapes.
PICTURES = """(e, top, bottom, left, right) => [...new Map([...e.querySelectorAll('img')].filter(i => { const p = i.getBoundingClientRect();
  return i.naturalWidth && p.width && p.height && p.bottom > top && p.top < bottom && p.right > left && p.left < right
    && i.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !/^data:image\\/svg|\\.svg([?#]|$)/i.test(i.currentSrc); })
  .map(i => [i.currentSrc.replace(/^data:[^,]*,/, ''), [i.naturalWidth, i.naturalHeight].sort((a, b) => a - b)])).values()]"""
# Where each page box of a page cut into pages (the deck's .pg, the handout's and the spot test's .page) is, in CSS
# pixels, the links in it, from the box's corner, its pictures, and whether it holds more than it shows although the
# Studio's fit placed it (the fit marks a box it could not place with data-overflow).
BOXES = f"""JSON.stringify([...document.querySelectorAll('.pg, .page')].map(e => {{ const r = e.getBoundingClientRect();
  return [r.left + scrollX, r.top + scrollY, r.width, r.height, [...e.querySelectorAll('a[href^="http"]')].map(a => {{
    const l = a.getBoundingClientRect(); return [l.left - r.left, l.top - r.top, l.width, l.height, a.href]; }}),
    ({PICTURES})(e, r.top, r.bottom, r.left, r.right), e.scrollHeight > e.clientHeight + 1 && !e.hasAttribute('data-overflow')]; }}))"""
# The running footer that Chrome draws in an @page rule's bottom margin boxes (the deck's course line and "n / N") and
# WebKit leaves out: a strip per page below the page's own, laid out by the page, each strip's two sides styled as the
# rule's @bottom-left and @bottom-right boxes say.
FEET = """(([sides, styles, width, height]) => { const top = document.documentElement.scrollHeight;
  return JSON.stringify(sides.map((texts, i) => { const strip = document.createElement('div');
    strip.style.cssText = `position:absolute;left:0;top:${top + i * height}px;width:${width}px;height:${height}px;display:flex;align-items:center`;
    texts.forEach((text, k) => { const side = strip.appendChild(document.createElement('span')); side.style.cssText = styles[k]; side.textContent = text; });
    strip.lastChild.style.marginLeft = 'auto'; document.documentElement.append(strip); return [0, top + i * height, width, height]; })); })"""
# Loaded once its document, fonts and pictures are: the Studio sends a page that has laid itself out already. The view
# holds the page before until this one, loaded at an address of its own ({}), replaces it.
LOADED = (
    "location.href === {} && document.readyState === 'complete' && document.fonts.status === 'loaded' "
    "&& [...document.images].every(i => i.complete)"
)
# The maker's one web view and its window, made by the first PDF and kept, with one page in it at a time. A view for each
# PDF started a WebKit process for each, took twice as long, and once, on a busy Mac, left the 64th view's page unloaded.
_view: dict = {}
_making, _pdfs = threading.Lock(), itertools.count()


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


_ended, _defining, _printing = None, threading.Lock(), set()


def ended_delegate(folder: str):
    """A print operation's delegate that sets its `event` once the operation has run to its end (AppKit's own
    callback): the file is whole then, and the operation has let go of its window. A print its PDF has `left`, cut off
    by the time limit, runs on: the delegate removes its `folder` then."""
    global _ended
    with _defining:  # Objective-C refuses a second class of the same name: two first PDFs at once would define two
        if _ended is None:
            import Foundation
            import objc

            class KnowsisPrintEnded(Foundation.NSObject):
                @objc.typedSelector(b"v@:@Z^v")
                def printOperationDidRun_success_contextInfo_(self, operation, success, context):
                    self.success = bool(success)
                    self.event.set()
                    _printing.discard(self)
                    if self.left:
                        shutil.rmtree(self.folder, ignore_errors=True)

            _ended = KnowsisPrintEnded
    delegate = _ended.alloc().init()
    delegate.event, delegate.success, delegate.folder, delegate.left = threading.Event(), False, folder, False
    _printing.add(delegate)  # AppKit does not keep it, and a print cut off by the time limit calls it after the refusal
    return delegate


def margins(html: str) -> tuple[float, float, float, float]:
    """The page's @page margins in points, top, right, bottom and left, from the rule's `margin` shorthand."""
    rule = re.search(r"@page\s*\{([^{}]*)", html)
    margin = re.search(r"(?:^|;)\s*margin\s*:\s*([^;]+)", rule[1]) if rule else None
    lengths = [re.fullmatch(r"([\d.]+)(mm|cm|in|px|pt)?", w) for w in (margin[1].split() if margin else [])] or [None]
    sides = [float(m[1]) * PT[m[2] or "px"] if m else 0.0 for m in lengths]
    top, right = sides[0], sides[1 % len(sides)]
    return top, right, sides[2] if len(sides) > 2 else top, sides[3] if len(sides) > 3 else right


def footer(html: str, pages: int) -> tuple[list[list[str]], list[str]] | None:
    """What each page's @bottom-left and @bottom-right boxes say (their `content` of strings, counter(page) and
    counter(pages)), and each box's other declarations; None when the page's @page rule has neither box."""
    text = r'"(?:[^"\\]|\\.)*"'  # a CSS string, which may hold ; or }
    boxes = [re.search(rf"@bottom-{side}\s*\{{((?:{text}|[^}}\"])*)\}}", html) for side in ("left", "right")]
    if not any(boxes):
        return None
    contents = [re.search(rf"content\s*:\s*((?:{text}|[^;\"])*);?", box[1]) if box else None for box in boxes]
    styles = [box[1].replace(content[0], "") if content else box[1] if box else "" for box, content in zip(boxes, contents)]
    words = [re.findall(r'"((?:[^"\\]|\\.)*)"|counter\((pages?)\)', content[1]) if content else [] for content in contents]

    def said(word: tuple[str, str], page: int) -> str:
        string, counter = word
        if counter:
            return str(page if counter == "page" else pages)
        return re.sub(r"\\([0-9a-fA-F]{1,6}) ?|\\(.)", lambda m: chr(int(m[1], 16)) if m[1] else m[2], string)

    return [["".join(said(word, page) for word in side) for side in words] for page in range(1, pages + 1)], styles


def make_pdf(html: str, base: str) -> bytes:
    """The PDF of a laid-out page; `base` is the App's own address, for any file the page names by a relative path.
    A page cut into page boxes (`.pg`, `.page`) is laid out as on screen, and each box becomes a page at the @page
    margins: WebKit's print layout draws `columns:` as one column, and a box's overflow would hide the rest. A page
    with no boxes (the case's slides, lecture notes) goes through WebKit's print operation, which paginates it."""
    import time

    import AppKit
    import Foundation
    import objc
    import WebKit

    width, height = page_size(html)
    top, right, bottom, left = margins(html)

    def load():
        if not _view:
            make_view()
        # As wide as the paper inside its margins, in print media: as Chrome lays out a page to print it. One pixel
        # tall, as the Studio's frame that fitted the page.
        _view["holder"].setContentSize_(Foundation.NSMakeSize((width - left - right) / PT["px"], 1))
        _view["web"].loadHTMLString_baseURL_(html, Foundation.NSURL.URLWithString_(address))

    def make_view():
        config = WebKit.WKWebViewConfiguration.alloc().init()
        config.setWebsiteDataStore_(WebKit.WKWebsiteDataStore.nonPersistentDataStore())
        config.defaultWebpagePreferences().setAllowsContentJavaScript_(False)
        frame = Foundation.NSMakeRect(0, 0, 1, 1)
        holder = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
            Foundation.NSOffsetRect(frame, -20000, -20000), AppKit.NSWindowStyleMaskBorderless, AppKit.NSBackingStoreBuffered, False
        )
        holder.setReleasedWhenClosed_(False)  # Python holds it: AppKit's own release at close would be one too many
        web = WebKit.WKWebView.alloc().initWithFrame_configuration_(frame, config)
        web.setMediaType_("print")
        # Hidden, its page drops to background priority some 2 s after it loads, and a Mac busy with other work then
        # gives it no time: a shot never came back. WebKit's own switch (SPI) counts it as shown in its window.
        if web.respondsToSelector_("_setWindowOcclusionDetectionEnabled:"):
            web._setWindowOcclusionDetectionEnabled_(False)
        holder.setContentView_(web)
        holder.orderBack_(None)  # a web view in no window on screen lays nothing out
        _view.update(holder=holder, web=web)

    def answer(call, wait: float = 5):
        """What a call of the web view answers through its completion handler, or None after `wait` seconds."""
        got, box = threading.Event(), {}
        on_main(lambda: call(_view["web"], lambda value, error: box.update(value=value) or got.set()))
        got.wait(wait)
        return box.get("value")

    def ask(script: str):
        return answer(lambda web, done: web.evaluateJavaScript_completionHandler_(script, done))

    def wait_for(body: str):
        """What the body of an async function answers, run in the page (WebKit's callAsyncJavaScript)."""
        world = WebKit.WKContentWorld.pageWorld()
        return answer(lambda web, done: web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler_(body, {}, None, world, done), 30)

    def shot(x: float, y: float, w: float, h: float) -> bytes:
        def call(web, done):
            config = WebKit.WKPDFConfiguration.alloc().init()
            config.setRect_(Foundation.NSMakeRect(x, y, w, h))
            web.createPDFWithConfiguration_completionHandler_(config, done)

        if not (pdf := answer(call, 30)):
            raise PdfError("The PDF was not written. Try again.")
        return bytes(pdf)

    def until_loaded():
        while not ask(LOADED.format(json.dumps(address))):
            if time.monotonic() > end:
                raise PdfError("The page did not finish loading, so no PDF was made. Try again.")
            time.sleep(0.1)

    def printed() -> bytes:
        """The page through WebKit's print operation, which paginates it."""
        ended = ended_delegate(folder := tempfile.mkdtemp(prefix="knowsis-pdf-"))
        try:
            out = Path(folder, "page.pdf")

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
                operation = _view["web"].printOperationWithPrintInfo_(info)
                operation.setShowsPrintPanel_(False)
                operation.setShowsProgressPanel_(False)
                operation.view().setFrame_(Foundation.NSMakeRect(0, 0, width, height))
                operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo_(
                    _view["holder"], ended, b"printOperationDidRun:success:contextInfo:", None
                )

            on_main(print_it)
            if not ended.event.wait(max(1, end - time.monotonic())) or not ended.success or not out.exists():
                raise PdfError("The PDF was not written. Try again.")
            return out.read_bytes()
        finally:
            # With its folder gone, a print that runs on fails, and AppKit shows "Print: Error while printing." over the App.
            # `left` is set before the event is read, as the delegate sets the event before it reads `left`: one removes it.
            ended.left = True
            if ended.event.is_set():
                shutil.rmtree(folder, ignore_errors=True)

    def whole(make, pictures: list) -> bytes:
        """What `make` answers once it holds the page's pictures. WebKit draws a large picture only from a copy decoded
        at the size it draws it at, and leaves out one that has none yet, which it decodes then: so a PDF short of a
        picture is made again."""
        while Counter(map(tuple, pictures)) - pictures_in(pdf := make()):
            if time.monotonic() > end:
                raise PdfError("A picture of the page did not come out in the PDF, so no PDF was made. Try again.")
            time.sleep(0.05)
        return pdf

    with _making, objc.autorelease_pool():  # the server's threads have none: each PDF kept its Cocoa objects
        try:
            address = f"{base}#pdf-{next(_pdfs)}"
            on_main(load)
            end = time.monotonic() + WAIT
            until_loaded()
            wait_for(BROKEN)
            # A web font that came after the first layout can leave a `columns:` box balanced for the font before it, as
            # WebKit lays the box out again only in part: the page is laid out anew before its boxes are read.
            ask("(r => { const d = r.style.display; r.style.display = 'none'; r.offsetHeight; r.style.display = d; return true; })(document.documentElement)")
            if (boxes := json.loads(ask(BOXES) or "null")) is None:  # unread, a deck would go to the print operation
                raise PdfError("The Knowsis App could not read the page, so no PDF was made. Try again.")
            if over := [n for n, box in enumerate(boxes, 1) if box[6]]:  # the shot would cut it off
                raise PdfError(f"Page {over[0]} of the PDF came out longer than the Studio laid it out, so no PDF was made. Try again.")
            if boxes:
                feet = footer(html, len(boxes))
                strips = json.loads(ask(f"{FEET}({json.dumps([*feet, (width - left - right) / PT['px'], bottom / PT['px']])})")) if feet else []
                until_loaded()  # the strips' own fonts
                sheets = []
                for n, (x, y, w, h, links, pictures, _) in enumerate(boxes):
                    if time.monotonic() > end:  # a shot may wait 30 s for WebKit
                        raise PdfError("The PDF did not finish in time, so no PDF was made. Try again.")
                    pieces = [(whole(lambda: shot(x, y, w, h), pictures), left, top), *([(shot(*strips[n]), left, height - bottom)] if strips else [])]
                    px = PT["px"]
                    sheets.append((pieces, [(left + lx * px, top + ly * px, lw * px, lh * px, url) for lx, ly, lw, lh, url in links]))
                return composed(sheets, width, height)
            # WebKit prints a page that has no box wider than the paper at 1.25 times the paper's width in CSS pixels, then
            # shrinks it to the paper: 1px prints as 0.8pt, where Chrome prints 0.75pt. A zoom of the page makes up for it.
            # Chrome's viewport for it is the paper inside its margins: the case sizes its pictures in vh.
            on_main(lambda: _view["holder"].setContentSize_(Foundation.NSMakeSize((width - left - right) / PT["px"], (height - top - bottom) / PT["px"])))
            ask(f"document.documentElement.style.zoom = {0.75 / 0.8}; true")
            return whole(printed, json.loads(ask(f"JSON.stringify(({PICTURES})(document.documentElement, -Infinity, Infinity, 0, innerWidth))")))
        except BaseException:
            if _view:  # a PDF that failed may leave its page or print operation mid-way: the next PDF makes a view of its own
                from PyObjCTools import AppHelper

                AppHelper.callAfter(_view.pop("holder").close)
                _view.clear()
            raise


def pictures_in(pdf: bytes) -> Counter:
    """The pictures a PDF that CoreGraphics wrote holds, by size in pixels, the shorter side first. It writes a picture
    once, at its own size whatever the size it is drawn at, and its transparency as an image the picture names as its
    /SMask, which is no picture; WebKit's own images (a background's pattern, a shadow) are rarely a picture's size."""
    objects = re.findall(rb"(\d+) 0 obj\s*<<(.*?)>>\s*(?:stream|endobj)", pdf, re.S)
    masks = set(re.findall(rb"/SMask\s+(\d+)\s+0\s+R", pdf))
    return Counter(tuple(sorted(int(re.search(rb"/%s\s+(\d+)" % side, d)[1]) for side in (b"Width", b"Height"))) for n, d in objects if n not in masks and re.search(rb"/Subtype\s*/Image\b", d))


def composed(sheets, width: float, height: float) -> bytes:
    """One PDF of paper-size pages. Each sheet is its pieces, a PDF of part of the page in CSS pixels and where its
    top-left corner goes, and its links, each a box and the address it opens; in points from the paper's top-left."""
    import Foundation
    import Quartz

    data = Foundation.NSMutableData.data()
    context = Quartz.CGPDFContextCreate(Quartz.CGDataConsumerCreateWithCFData(data), Quartz.CGRectMake(0, 0, width, height), None)
    for pieces, links in sheets:
        Quartz.CGPDFContextBeginPage(context, None)
        for pdf, x, y in pieces:
            page = Quartz.CGPDFDocumentGetPage(Quartz.CGPDFDocumentCreateWithProvider(Quartz.CGDataProviderCreateWithCFData(pdf)), 1)
            Quartz.CGContextSaveGState(context)
            Quartz.CGContextTranslateCTM(context, x, height - y - Quartz.CGPDFPageGetBoxRect(page, Quartz.kCGPDFMediaBox).size.height * PT["px"])
            Quartz.CGContextScaleCTM(context, PT["px"], PT["px"])
            Quartz.CGContextDrawPDFPage(context, page)
            Quartz.CGContextRestoreGState(context)
        for x, y, w, h, url in links:
            Quartz.CGPDFContextSetURLForRect(context, Foundation.NSURL.URLWithString_(url), Quartz.CGRectMake(x, height - y - h, w, h))
        Quartz.CGPDFContextEndPage(context)
    Quartz.CGPDFContextClose(context)
    return bytes(data)
