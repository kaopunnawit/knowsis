"""The PDFs the Knowsis App makes on a Mac (mac_pdf.py) hold what the page holds, on the paper its @page rule names."""

import base64
import json
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from knowsis_companion.mac_pdf import footer, margins

REPO = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize(
    "css, sides",
    [
        ("@page { size: A4; margin: 0 }", (0, 0, 0, 0)),
        ("@page {\n  size: A4;\n  margin: 12mm 12mm 13mm;\n  @bottom-left { content: 'x' }\n}", (34.0, 34.0, 36.9, 34.0)),
        ("@page { margin: 16mm }", (45.4, 45.4, 45.4, 45.4)),
        ("@page { margin: 10px 20px }", (7.5, 15.0, 7.5, 15.0)),
        ("@page { margin: 1in 2in 3in 4in }", (72.0, 144.0, 216.0, 288.0)),
        ("@page { size: A4 }", (0, 0, 0, 0)),
    ],
)
def test_a_pdf_page_has_the_margins_its_page_s_own_page_rule_names(css, sides):
    assert tuple(round(n, 1) for n in margins(f"<style>{css}</style><p>x")) == sides


def test_the_running_footer_says_what_the_page_rule_s_bottom_boxes_say_on_each_page():
    deck = '@page { size: A4; @bottom-left { content: "Heme \\22 I\\22  \\3c 1; } · AC"; font: 7.5pt "IBM Plex Mono"; color: #6b7385; }\n'
    deck += '@bottom-right { content: counter(page) " / " counter(pages); font: 7.5pt "IBM Plex Mono"; } }'
    sides, styles = footer(f"<style>{deck}</style>", 3)
    assert sides == [['Heme "I" <1; } · AC', f"{n} / 3"] for n in (1, 2, 3)]
    assert [style.split() for style in styles] == [['font:', '7.5pt', '"IBM', 'Plex', 'Mono";', 'color:', '#6b7385;'], ['font:', '7.5pt', '"IBM', 'Plex', 'Mono";']]
    assert footer("<style>@page { size: A4; margin: 0 }</style>", 3) is None


# Where each page box is, and the questions and answer-key entries in it, once the deck's own fit step has run.
PAGES = """JSON.stringify([...document.querySelectorAll('.pg')].map(pg => ({
  questions: [...pg.querySelectorAll('.pq .pqh b')].map(b => b.textContent),
  answers: [...pg.querySelectorAll('.ak .akq b')].map(b => b.textContent) })))"""
# The page the Studio sends to the App to print: its scripts left out (files.ts madeByTheApp).
SENT = "(() => { const page = document.documentElement.cloneNode(true); for (const s of page.querySelectorAll('script')) s.remove(); return '<!doctype html>' + page.outerHTML; })()"


def on_the_main_loop(work):
    """Runs `work` on a thread while AppKit's loop runs on this, the main, thread, as in the App, with no window on screen."""
    import AppKit
    from PyObjCTools import AppHelper

    app = AppKit.NSApplication.sharedApplication()
    app.setActivationPolicy_(AppKit.NSApplicationActivationPolicyAccessory)
    box = {}

    def stop():
        app.stop_(None)  # takes effect once the loop has handled one more event
        app.postEvent_atStart_(
            AppKit.NSEvent.otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2_(
                AppKit.NSEventTypeApplicationDefined, (0, 0), 0, 0, 0, None, 0, 0, 0
            ),
            True,
        )

    def run():
        try:
            box["value"] = work()
        except BaseException as error:  # raised again on the test's thread
            box["error"] = error
        finally:
            AppHelper.callAfter(stop)

    threading.Thread(target=run, daemon=True).start()
    app.run()
    if "error" in box:
        raise box["error"]
    return box["value"]


def laid_out(html: str) -> tuple[str, list[dict]]:
    """The deck page as the Studio's hidden frame lays it out (scripts on, 1px wide), what it sends, and its pages."""
    import AppKit
    import Foundation
    import WebKit

    from knowsis_companion.mac_pdf import on_main

    view = {}

    def load():
        config = WebKit.WKWebViewConfiguration.alloc().init()
        config.setWebsiteDataStore_(WebKit.WKWebsiteDataStore.nonPersistentDataStore())
        frame = Foundation.NSMakeRect(0, 0, 1, 1)
        holder = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
            Foundation.NSOffsetRect(frame, -20000, -20000), AppKit.NSWindowStyleMaskBorderless, AppKit.NSBackingStoreBuffered, False
        )
        holder.setReleasedWhenClosed_(False)
        web = WebKit.WKWebView.alloc().initWithFrame_configuration_(frame, config)
        holder.setContentView_(web)
        holder.orderBack_(None)
        web.loadHTMLString_baseURL_(html, None)
        view.update(holder=holder, web=web)

    def js(script):
        got, box = threading.Event(), {}
        on_main(lambda: view["web"].evaluateJavaScript_completionHandler_(script, lambda value, error: box.update(value=value) or got.set()))
        got.wait(10)
        return box.get("value")

    on_main(load)
    try:
        end = time.monotonic() + 90
        while not js("document.documentElement.hasAttribute('data-fitted')"):
            assert time.monotonic() < end, "the deck never laid itself out"
            time.sleep(0.2)
        return js(SENT), json.loads(js(PAGES))
    finally:
        on_main(lambda: view["holder"].close())


def pdf_pages(pdf: bytes) -> tuple[list[str], tuple[float, float], list[str]]:
    """Each page's text, the paper, and the addresses the first page's links open."""
    import Foundation
    import Quartz

    doc = Quartz.PDFDocument.alloc().initWithData_(Foundation.NSData.dataWithBytes_length_(pdf, len(pdf)))
    paper = doc.pageAtIndex_(0).boundsForBox_(Quartz.kPDFDisplayBoxMediaBox).size
    links = [str(link.URL().absoluteString()) for link in doc.pageAtIndex_(0).annotations() if link.URL()]
    return [doc.pageAtIndex_(i).string() or "" for i in range(doc.pageCount())], (round(paper.width, 1), round(paper.height, 1)), links


@pytest.fixture(scope="module")
def mac():
    if sys.platform != "darwin":
        pytest.skip("the App makes PDFs itself only on a Mac (CI's pytest runs on Linux)")
    pytest.importorskip("WebKit", reason="needs the app extra (pywebview's PyObjC): uv sync --extra app")


@pytest.fixture(scope="module")
def decks(mac, tmp_path_factory):
    if not shutil.which("node") or not (REPO / "apps" / "web" / "node_modules").is_dir():
        pytest.skip("needs node and the repository's packages (pnpm install) to render the deck")
    folder = tmp_path_factory.mktemp("decks")
    subprocess.run(["node", str(Path(__file__).with_name("deck_pdf_pages.mjs")), str(folder)], check=True)
    return folder


@pytest.mark.parametrize("kind", ["ac", "tutor"])
def test_a_long_deck_s_pdf_holds_every_question_and_answer_on_the_page_the_studio_laid_it_out_on(decks, kind):
    from knowsis_companion.mac_pdf import make_pdf

    sent, pages = on_the_main_loop(lambda: laid_out((decks / f"{kind}.html").read_text()))
    texts, paper, links = pdf_pages(on_the_main_loop(lambda: make_pdf(sent, "http://127.0.0.1:9/")))
    assert len(texts) == len(pages)
    assert sum(len(page["questions"]) for page in pages) == 58  # the Tutor PDF shows each answer beside its question
    assert sum(len(page["answers"]) for page in pages) == (58 if kind == "ac" else 0)
    for n, (page, text) in enumerate(zip(pages, texts), 1):
        missing = [label for label in page["questions"] + page["answers"] if not re.search(rf"(?<![A-Z0-9]){label}(?!\d)", text)]
        assert not missing, f"page {n} of the {kind} PDF lacks {missing}"
        # The running footer Chrome draws: the deck's title and kind, and the page number the contents table points to.
        assert f"{n} / {len(pages)}" in text and f"the long deck · {'AC-based learning' if kind == 'ac' else 'Tutor guide'}" in text
    assert links == ["https://example.github.io/cvs1-deck/"]  # the cover's QR code opens the published deck, as in Chrome
    assert paper == (595.3, 841.9)  # A4 exactly, as Chrome's: AppKit's print rounds it to 595 x 842 and cuts the right edge


def colored_dots(pdf: bytes, page: int = 0) -> int:
    """How many dots of a page of the PDF, drawn small, have a colour (not black, grey or white)."""
    import AppKit
    import Foundation
    import Quartz

    page = Quartz.PDFDocument.alloc().initWithData_(Foundation.NSData.dataWithBytes_length_(pdf, len(pdf))).pageAtIndex_(page)
    image = page.thumbnailOfSize_forBox_(Foundation.NSMakeSize(298, 421), Quartz.kPDFDisplayBoxMediaBox)
    picture = AppKit.NSBitmapImageRep.imageRepWithData_(image.TIFFRepresentation())
    dots, step = bytes(picture.bitmapData()), picture.samplesPerPixel()
    return sum(1 for i in range(0, len(dots) - 2, step) if abs(dots[i] - dots[i + 2]) > 40)


@pytest.mark.parametrize("page", ['<div class="page" style="height:297mm">{}</div>', "{}"], ids=["page boxes", "no page boxes"])
def test_a_picture_that_did_not_load_prints_its_alt_text_or_nothing_as_in_chrome(mac, page):
    from knowsis_companion.mac_pdf import make_pdf

    pictures = '<img src="/gone.png" alt="" style="width:200px;height:100px"> <img src="https://x.invalid/a.png" alt="Normal JVP." style="width:200px;height:100px">'
    pdf = on_the_main_loop(lambda: make_pdf(f"<style>@page {{ size: A4; margin: 0 }}</style>{page.format(f'<p>before {pictures} after')}", "http://127.0.0.1:9/"))
    assert colored_dots(pdf) == 0, "WebKit's blue question mark is on the page"
    assert "before Normal JVP. after" in pdf_pages(pdf)[0][0]


def test_a_page_with_no_page_boxes_prints_its_text_at_the_size_chrome_does_as_a_page_cut_into_boxes_does(mac):
    """Lecture notes are such a page: WebKit's print operation paginates them, and its text came out 6.7% larger."""
    from knowsis_companion.mac_pdf import make_pdf

    line = '<p style="font: 20pt Helvetica; margin: 0">WWWWWWWWWW</p>'
    rule = "<style>@page { size: A4; margin: 16mm }</style>"

    def width(pdf: bytes) -> float:
        import Foundation
        import Quartz

        page = Quartz.PDFDocument.alloc().initWithData_(Foundation.NSData.dataWithBytes_length_(pdf, len(pdf))).pageAtIndex_(0)
        return page.selectionForRange_((page.string().index("W"), 10)).boundsForPage_(page).size.width

    flowing, boxed = on_the_main_loop(lambda: [make_pdf(f"{rule}{page}", "http://127.0.0.1:9/") for page in (line, f'<div class="page">{line}</div>')])
    assert width(flowing) == pytest.approx(width(boxed), rel=0.01)


def test_a_pdf_is_made_while_a_save_panel_holds_the_app_in_a_modal_session(mac):
    """The Save panel of the PDF before (pywebview runs it with runModal) must not hold up the next PDF."""
    import AppKit
    import Foundation
    from PyObjCTools import AppHelper

    from knowsis_companion.mac_pdf import make_pdf, on_main

    app, opened = AppKit.NSApplication.sharedApplication(), threading.Event()

    def save_panel():  # a stand-in, off screen: the same app-modal session as the real panel's
        window = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
            Foundation.NSMakeRect(-20000, -20000, 200, 100), AppKit.NSWindowStyleMaskBorderless, AppKit.NSBackingStoreBuffered, False
        )
        window.setReleasedWhenClosed_(False)
        AppHelper.callAfter(opened.set)
        app.runModalForWindow_(window)
        window.close()

    def work():
        AppHelper.callAfter(save_panel)
        assert opened.wait(5)
        try:
            started = time.monotonic()
            pdfs = [make_pdf(f"<style>@page {{ size: A4 }}</style>{page}", "http://127.0.0.1:9/") for page in ('<div class="page">x</div>', "<p>x")]
            return pdfs, time.monotonic() - started
        finally:
            on_main(app.stopModal)

    pdfs, seconds = on_the_main_loop(work)
    assert all(pdf.startswith(b"%PDF") for pdf in pdfs) and seconds < 10


def test_two_first_pdfs_at_once_each_get_the_print_operation_s_delegate(mac):
    """The App's first two PDFs of pages with no boxes (lecture notes and a case) may start together, on two threads."""
    first = (
        "import threading\nfrom knowsis_companion.mac_pdf import ended_delegate\nstart, errors = threading.Barrier(2), []\n"
        "def made():\n    start.wait()\n    try:\n        ended_delegate()\n    except Exception as error:\n        errors.append(repr(error))\n"
        "both = [threading.Thread(target=made) for _ in range(2)]\nfor t in both: t.start()\nfor t in both: t.join()\nprint(errors)"
    )
    assert subprocess.run([sys.executable, "-c", first], capture_output=True, text=True, check=True).stdout.strip() == "[]"


def test_every_page_box_s_large_picture_is_in_the_pdf(mac):
    """WebKit decodes a large picture on the side for the part of the page it shows: a page box taken meanwhile lost it."""
    import AppKit

    from knowsis_companion.mac_pdf import make_pdf

    def red(width: int, height: int) -> str:
        picture = AppKit.NSBitmapImageRep.alloc().initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel_(
            None, width, height, 8, 3, False, False, AppKit.NSDeviceRGBColorSpace, 0, 0
        )
        picture.bitmapData()[:] = bytes([220, 40, 40]) * (len(picture.bitmapData()) // 3)
        return f"data:image/jpeg;base64,{base64.b64encode(bytes(picture.representationUsingType_properties_(AppKit.NSBitmapImageFileTypeJPEG, {}))).decode()}"

    pages = "".join(f'<div class="page"><img src="{red(2400, 1600)}" style="width: 100%"></div>' for _ in range(3))
    page = f"<style>@page {{ size: A4; margin: 0 }} .page {{ height: 297mm }}</style>{pages}"
    # In the App the window's web view has started WebKit before any PDF; a process's very first web view lost them all.
    pdfs = on_the_main_loop(lambda: [make_pdf(page, "http://127.0.0.1:9/") for page in ("<p>x", page, page, page)][1:])
    assert [[colored_dots(pdf, n) > 1000 for n in range(3)] for pdf in pdfs] == [[True] * 3] * 3


def test_a_page_box_as_wide_as_its_page_stays_inside_the_page_rule_s_margins(mac):
    """Chrome lays a page out as wide as the paper inside its @page margins, so a box of width 100% ends at the right one."""
    import Foundation
    import Quartz

    from knowsis_companion.mac_pdf import make_pdf

    page = '<style>@page { size: A4; margin: 20mm } .page { height: 50mm; text-align: right; font: 12pt Helvetica }</style><div class="page">END</div>'
    pdf = on_the_main_loop(lambda: make_pdf(page, "http://127.0.0.1:9/"))
    first = Quartz.PDFDocument.alloc().initWithData_(Foundation.NSData.dataWithBytes_length_(pdf, len(pdf))).pageAtIndex_(0)
    end = first.selectionForRange_((first.string().index("END"), 3)).boundsForPage_(first)
    assert 595.3 - 20 * 72 / 25.4 - 30 < end.origin.x + end.size.width <= 595.3 - 20 * 72 / 25.4 + 1
