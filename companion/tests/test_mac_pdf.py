"""The PDFs the Knowsis App makes on a Mac (mac_pdf.py) hold what the page holds, on the paper its @page rule names."""

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import unicodedata
from collections import Counter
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


# Each page box once the page's own fit step has run (the deck's .pg, the spot test's .page): its text as printed, its
# figures (this test's pictures, by their alt text) and whether the fit could not place it; and the page's whole text.
PAGES = """JSON.stringify([[...document.querySelectorAll('.pg, .page')].map(pg => ({ text: pg.innerText, overflow: pg.hasAttribute('data-overflow'),
  figures: [...pg.querySelectorAll('img[alt^="Figure "]')].map(i => i.alt) })), document.body.innerText])"""
# The page the Studio sends to the App to print: its scripts left out (files.ts madeByTheApp).
SENT = "(() => { const page = document.documentElement.cloneNode(true); for (const s of page.querySelectorAll('script')) s.remove(); return '<!doctype html>' + page.outerHTML; })()"
# The colours of this test's pictures, and how a dot of a PDF page drawn small (colour managed) shows each: in bands
# where no colour of the templates falls.
COLORS = {"magenta": (230, 20, 230), "cyan": (20, 220, 230), "yellow": (250, 240, 20)}
LOOKS = {
    "magenta": lambda r, g, b: r > 150 and g < 90 and b > 150,
    "cyan": lambda r, g, b: r < 110 and g > 150 and b > 180,
    "yellow": lambda r, g, b: r > 190 and g > 215 and b < 110,
}


def jpeg(rgb: tuple[int, int, int], width: int = 2400, height: int = 1600) -> str:
    """A picture of one colour, as a data address, as the Studio inlines a page's pictures before it sends the page."""
    import AppKit

    picture = AppKit.NSBitmapImageRep.alloc().initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel_(
        None, width, height, 8, 3, False, False, AppKit.NSDeviceRGBColorSpace, width * 3, 24
    )
    picture.bitmapData()[:] = bytes(rgb) * (width * height)
    return f"data:image/jpeg;base64,{base64.b64encode(bytes(picture.representationUsingType_properties_(AppKit.NSBitmapImageFileTypeJPEG, {}))).decode()}"


def png(rgba: tuple[int, int, int, int], width: int, height: int) -> str:
    """A picture of one colour with transparency, as a data address."""
    import AppKit

    picture = AppKit.NSBitmapImageRep.alloc().initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel_(
        None, width, height, 8, 4, True, False, AppKit.NSDeviceRGBColorSpace, width * 4, 32
    )
    picture.bitmapData()[:] = bytes(rgba) * (width * height)
    return f"data:image/png;base64,{base64.b64encode(bytes(picture.representationUsingType_properties_(AppKit.NSBitmapImageFileTypePNG, {}))).decode()}"


def chars(text: str) -> Counter:
    """A text's letters, digits and signs as a PDF's text gives them back: no white space, invisible characters or
    combining marks (Thai vowel and tone marks among them), and ligatures undone."""
    return Counter(c for c in unicodedata.normalize("NFKC", text) if not c.isspace() and unicodedata.category(c) not in ("Mn", "Me", "Cf", "Cc"))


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


def laid_out(html: str, ready: str = "data-fitted") -> tuple[str, list[dict], str]:
    """The page as the Studio's hidden frame lays it out (scripts on, 1px wide) until its root has the attribute
    `ready`, what the Studio sends of it, and its boxes and text as printed (PAGES)."""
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
        web._setWindowOcclusionDetectionEnabled_(False)  # at the priority of the Studio's window, which is shown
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
        while not js(f"document.documentElement.hasAttribute('{ready}')"):
            assert time.monotonic() < end, "the page never laid itself out"
            time.sleep(0.2)
        sent = js(SENT)
        on_main(lambda: view["web"].setMediaType_("print"))
        return sent, *json.loads(js(PAGES))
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


def colored_dots(pdf: bytes, page: int = 0) -> int:
    """How many dots of a page of the PDF, drawn small, have a colour (not black, grey or white)."""
    return sum(1 for r, g, b in dots(pdf, page) if abs(r - b) > 40)


def dots(pdf: bytes, page: int, size: tuple[int, int] = (298, 421)) -> list[tuple[int, int, int]]:
    """The dots of a page of the PDF drawn small, as a screen shows it."""
    import AppKit
    import Foundation
    import Quartz

    page = Quartz.PDFDocument.alloc().initWithData_(Foundation.NSData.dataWithBytes_length_(pdf, len(pdf))).pageAtIndex_(page)
    image = page.thumbnailOfSize_forBox_(Foundation.NSMakeSize(*size), Quartz.kPDFDisplayBoxMediaBox)
    picture = AppKit.NSBitmapImageRep.imageRepWithData_(image.TIFFRepresentation())
    data, step = bytes(picture.bitmapData()), picture.samplesPerPixel()
    return [tuple(data[i : i + 3]) for i in range(0, len(data) - 2, step)]


def with_pictures(html: str) -> str:
    """The page with its figures (FIGURE<n>, deck_pdf_pages.mjs) as large pictures, each of its own: one colour of three."""
    return re.sub(r"data:image/jpeg;base64,FIGURE(\d+)", lambda m: jpeg(list(COLORS.values())[int(m[1]) % 3], 1600, 900 + int(m[1])), html)


def assert_whole(pdf: bytes, pages: list[dict], kind: str, run: int = 1) -> None:
    """The deck's PDF has a page for each page box, each with its every word and figure, the running footer Chrome
    draws, the cover's link, on A4."""
    texts, paper, links = pdf_pages(pdf)
    assert len(texts) == len(pages) and paper == (595.3, 841.9)  # A4 exactly, as Chrome's
    assert links == ["https://example.github.io/cvs1-deck/"]  # the cover's QR code opens the published deck
    for n, (page, text) in enumerate(zip(pages, texts), 1):
        # The running footer: the deck's title and kind, and the page number the contents point to.
        assert f"{n} / {len(pages)}" in text and f"the long deck · {'AC-based learning' if kind == 'ac' else 'Tutor guide'}" in text
        missing = chars(page["text"]) - chars(text)
        assert page["overflow"] or not missing, f"PDF {run}, page {n} lacks {''.join(sorted(missing.elements()))[:60]!r}"
        if page["figures"]:  # each covers some 1,800 dots of the page drawn this small
            shown = Counter(name for dot in dots(pdf, n - 1, (149, 210)) for name, looks in LOOKS.items() if looks(*dot))
            lost = [alt for alt in page["figures"] if shown[list(LOOKS)[int(alt.split()[1]) % 3]] < 500]
            assert not lost, f"PDF {run}, page {n} lacks {lost}"


@pytest.mark.parametrize("kind, runs", [("ac", 20), ("tutor", 5)])
def test_a_long_deck_s_pdf_holds_its_every_word_and_picture_on_the_page_the_studio_laid_it_out_on_every_time(decks, kind, runs):
    """The PDF of the same page, made many times in one App: once WebKit had not yet decoded the pictures a page box
    shows (the box came out without them), once a box was laid out longer than the Studio's fit and lost its last lines."""
    from knowsis_companion.mac_pdf import make_pdf

    sent, pages, _ = on_the_main_loop(lambda: laid_out(with_pictures((decks / f"{kind}.html").read_text())))
    assert sum(len(page["figures"]) for page in pages) > 20
    # The back matter, which comes last: the answer key, the blanks of the concepts and the questions' explanations.
    assert any("Concept blanks" in page["text"] for page in pages) == (kind == "ac")
    pdfs = on_the_main_loop(lambda: [make_pdf(sent, "http://127.0.0.1:9/") for _ in range(runs)])
    for run, pdf in enumerate(pdfs, 1):
        assert_whole(pdf, pages, kind, run)


def test_the_studio_in_the_app_prints_the_long_tutor_deck(decks):
    """WebKit keeps zoomed text at 9 px or more, so the deck's fit by CSS zoom left pages over A4 and the Studio in the
    App refused the PDF; the fit scales with a transform since #485 (53 pages in WebKit, Chrome's 52)."""
    _, pages, _ = on_the_main_loop(lambda: laid_out(with_pictures((decks / "tutor.html").read_text())))
    assert [n for n, page in enumerate(pages, 1) if page["overflow"]] == []  # what DeckView refuses a PDF for


def test_a_case_prints_each_slide_on_a_landscape_page_of_its_own_with_its_pictures(decks):
    """The case's slides are 1280 x 720 px: WebKit's print operation paginates them, on paper turned as its @page says.
    The case sizes its pictures in vh, and in a view one pixel tall they had no height: the PDF had none. A slide cuts
    off what it cannot fit, in Chrome's print too, so the text each page must hold is what its slide always shows: its
    place in the case, at its foot."""
    from knowsis_companion.mac_pdf import make_pdf

    case, colors = (decks / "case.html").read_text(), {}
    for n, name in enumerate(sorted(set(re.findall(r"img/[\w.-]+\.(?:png|jpg)", case)))):
        colors[picture := jpeg(list(COLORS.values())[n % 3], 1600, 900 + n)] = list(COLORS)[n % 3]
        case = case.replace(name, picture)  # as the Studio inlines them
    sent, _, _ = on_the_main_loop(lambda: laid_out(case, "data-ready"))
    slides = sent.split('<div class="pdf-page"')[1:]
    pdf = on_the_main_loop(lambda: make_pdf(sent, "http://127.0.0.1:9/"))
    texts, paper, _ = pdf_pages(pdf)
    assert paper == (960.0, 540.0) and len(texts) == len(slides) == 13
    assert sum(len(re.findall(r"<img ", slide)) for slide in slides) == 4
    for n, (slide, text) in enumerate(zip(slides, texts)):
        place = re.sub(r"<[^>]+>|\s", "", re.search(r'class="pos"[^>]*>(.*?)</div>', slide)[1])  # "Clot source · 3 / 11"
        assert place in re.sub(r"\s", "", text), f"page {n + 1} lacks {place!r}"
        shown = Counter(name for dot in dots(pdf, n, (480, 270)) for name, looks in LOOKS.items() if looks(*dot))
        lost = [colors[src] for src in re.findall(r'<img src="([^"]+)"', slide) if shown[colors[src]] < 1000]
        assert not lost, f"page {n + 1} lacks its {lost} picture"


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
        "def made():\n    start.wait()\n    try:\n        ended_delegate('')\n    except Exception as error:\n        errors.append(repr(error))\n"
        "both = [threading.Thread(target=made) for _ in range(2)]\nfor t in both: t.start()\nfor t in both: t.join()\nprint(errors)"
    )
    assert subprocess.run([sys.executable, "-c", first], capture_output=True, text=True, check=True).stdout.strip() == "[]"


@pytest.mark.parametrize("each", ['<div class="page">{}</div>', '<div style="break-after: page">{}</div>'], ids=["page boxes", "no page boxes"])
def test_every_large_picture_is_in_the_pdf_every_time(mac, each):
    """WebKit draws a large picture only from a copy it decoded at the size it draws it at: a PDF made meanwhile lacked it."""
    from knowsis_companion.mac_pdf import make_pdf

    page = "<style>@page { size: A4; margin: 0 } .page { height: 297mm }</style>"
    pictures = [f'<img src="{jpeg((220, 40, 40), 2400, 1600 + n)}" style="width: 100%">' for n in range(3)]
    page += "".join(each.format(picture * (2 if n == 0 else 1)) for n, picture in enumerate(pictures))  # one shown twice
    # In the App the window's web view has started WebKit before any PDF; a process's very first web view lost them all.
    pdfs = on_the_main_loop(lambda: [make_pdf(page, "http://127.0.0.1:9/") for page in ("<p>x", page, page, page)][1:])
    assert [[colored_dots(pdf, n) > 1000 for n in range(3)] for pdf in pdfs] == [[True] * 3] * 3


@pytest.mark.parametrize("each", ['<div class="page">{}</div>', '<div style="break-after: page">{}</div>'], ids=["page boxes", "no page boxes"])
def test_a_pdf_found_short_of_a_picture_is_made_again(mac, monkeypatch, each):
    """WebKit's race above does not come on demand: here the maker's first look at what it made finds no picture, as
    it finds in a PDF made before WebKit decoded it."""
    from knowsis_companion import mac_pdf

    real, looks = mac_pdf.pictures_in, []

    def first_short(pdf):
        looks.append(pdf)
        return Counter() if len(looks) == 1 else real(pdf)

    monkeypatch.setattr(mac_pdf, "pictures_in", first_short)
    page = f'<style>@page {{ size: A4; margin: 0 }} .page {{ height: 297mm }}</style>{each.format(f"<img src={jpeg((220, 40, 40), 800, 450)!r} style=width:50%>")}'
    pdf = on_the_main_loop(lambda: mac_pdf.make_pdf(page, "http://127.0.0.1:9/"))
    assert len(looks) >= 2 and colored_dots(pdf) > 1000


def test_the_maker_s_page_counts_as_shown_after_it_loaded(mac):
    """Hidden, the maker's page dropped to background priority some 2 s after it loaded, and a busy Mac then gave it no
    time. WebKit tells the page whether it counts as shown."""
    from knowsis_companion import mac_pdf

    def work():
        mac_pdf.make_pdf('<div class="page">x</div>', "http://127.0.0.1:9/")
        time.sleep(3)
        got, box = threading.Event(), {}
        mac_pdf.on_main(lambda: mac_pdf._view["web"].evaluateJavaScript_completionHandler_("document.visibilityState", lambda v, e: box.update(v=v) or got.set()))
        got.wait(5)
        return box.get("v")

    assert on_the_main_loop(work) == "visible"


def test_after_webkit_hung_on_a_pdf_the_next_pdf_is_made(mac, monkeypatch):
    """A PDF that failed may leave the maker's view mid-way: with its web process hung (stopped here), a view kept
    refused every PDF after it, so the maker makes a view of its own after a failure."""
    import os
    import signal

    from knowsis_companion import mac_pdf

    monkeypatch.setattr(mac_pdf, "WAIT", 3)

    def work():
        mac_pdf.make_pdf("<p>x", "http://127.0.0.1:9/")
        hung = mac_pdf.on_main(lambda: mac_pdf._view["web"]._webProcessIdentifier())
        os.kill(hung, signal.SIGSTOP)
        try:
            with pytest.raises(mac_pdf.PdfError):
                mac_pdf.make_pdf('<div class="page">A</div>', "http://127.0.0.1:9/")
            return [mac_pdf.make_pdf(f'<div class="page">{n}</div>', "http://127.0.0.1:9/") for n in "BC"]
        finally:
            os.kill(hung, signal.SIGCONT)

    assert [pdf_pages(pdf)[0][0].strip() for pdf in on_the_main_loop(work)] == ["B", "C"]


def test_a_page_box_s_pictures_are_those_it_shows_and_a_transparent_one_is_one(mac):
    """The maker makes a page box's shot again until it holds the box's pictures: counting a transparent picture's mask as
    a picture would let a shot that lost another pass, and counting a hidden picture would refuse the PDF."""
    from knowsis_companion.mac_pdf import make_pdf, pictures_in

    page = f'<style>@page {{ size: A4; margin: 0 }}</style><div class="page"><img src="{png((40, 40, 220, 128), 600, 400)}"><img src="{jpeg((220, 40, 40), 600, 400)}"><img src="{jpeg((20, 220, 230), 600, 400)}" style="visibility: hidden"></div>'
    assert pictures_in(on_the_main_loop(lambda: make_pdf(page, "http://127.0.0.1:9/"))) == Counter({(400, 600): 2})


def test_a_shot_that_lost_its_one_picture_is_made_again_though_a_background_pattern_is_an_image_too(mac, monkeypatch):
    """WebKit writes a background's pattern as an image of the PDF (the handout's dotted notes, the spot test's dashes),
    so a shot that lost a box's one picture held as many images as the box shows pictures, and passed."""
    from knowsis_companion import mac_pdf

    notes = '<div style="height: 20mm; background: radial-gradient(circle, #d4dbe4 .42pt, transparent .52pt) 2.5mm 4.5mm / 5mm 5mm"></div>'
    page = f'<style>@page {{ size: A4; margin: 0 }} .page {{ height: 297mm }}</style><div class="page">{notes}PICTURE</div>'
    real, looks = mac_pdf.pictures_in, []

    def work():
        lost = mac_pdf.make_pdf(page.replace("PICTURE", ""), "http://127.0.0.1:9/")  # what a shot that lost the picture holds

        def first_lost(pdf):
            looks.append(pdf)
            return real(lost if len(looks) == 1 else pdf)

        monkeypatch.setattr(mac_pdf, "pictures_in", first_lost)
        return lost, mac_pdf.make_pdf(page.replace("PICTURE", f'<img src="{jpeg((220, 40, 40), 800, 450)}" style="width: 50%">'), "http://127.0.0.1:9/")

    lost, pdf = on_the_main_loop(work)
    assert re.search(rb"/Subtype\s*/Image\b", lost), "the pattern is no image of the PDF: this test shows nothing"
    assert len(looks) >= 2 and colored_dots(pdf) > 1000


@pytest.mark.parametrize("each", ['<div class="page">{}</div>', '<div style="break-after: page">{}</div>'], ids=["page boxes", "no page boxes"])
@pytest.mark.parametrize("odd", ["two transparent pictures of one size", "the same bytes at two addresses", "no width", "scale(0)", "out of the page sideways"])
def test_a_page_whose_pictures_coregraphics_writes_its_own_way_is_made(mac, monkeypatch, each, odd):
    """These were refused every time, after the whole wait. CoreGraphics writes two transparent pictures of one size with
    one mask between them (in a page box), and the same bytes once; a picture drawn at no size or out of the page draws
    nothing. Each page also shows a picture of its own colour, which its PDF must hold."""
    from knowsis_companion import mac_pdf

    monkeypatch.setattr(mac_pdf, "WAIT", 5)
    cyan = jpeg(COLORS["cyan"], 640, 400)
    pictures, drawn = {
        "two transparent pictures of one size": ([(png((*COLORS["magenta"], 255), 800, 450), ""), (png((*COLORS["cyan"], 255), 800, 450), "")], {"magenta", "cyan"}),
        "the same bytes at two addresses": ([(cyan, ""), (cyan.replace("image/jpeg;", "image/jpeg;name=b;"), "")], {"cyan"}),
        "no width": ([(cyan, "width: 0")], set()),
        "scale(0)": ([(cyan, "transform: scale(0)")], set()),
        "out of the page sideways": ([(cyan, "position: relative; left: 2000px")], set()),
    }[odd]
    shown = "".join(f'<div style="overflow: hidden"><img src="{src}" style="width: 30%; {style}"></div>' for src, style in pictures)
    page = f'<style>@page {{ size: A4; margin: 0 }} .page {{ height: 297mm }}</style>{each.format(f"<p>x</p><img src={jpeg((220, 40, 40), 800, 450)!r} style=width:30%>{shown}")}'
    pdf = on_the_main_loop(lambda: mac_pdf.make_pdf(page, "http://127.0.0.1:9/"))
    colours = Counter(name for dot in dots(pdf, 0) for name, looks in LOOKS.items() if looks(*dot))
    assert colored_dots(pdf) > 1000 and {name for name in ("magenta", "cyan") if colours[name] > 300} == drawn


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


def test_a_link_and_the_running_footer_are_where_chrome_puts_them_on_the_paper(mac):
    """A link's box on the paper is where its words are, inside the @page margins; the footer is in the bottom margin."""
    import Foundation
    import Quartz

    from knowsis_companion.mac_pdf import make_pdf

    page = '<style>@page { size: A4; margin: 20mm 15mm 25mm; @bottom-left { content: "FOOT"; font: 10pt Helvetica } } .page { height: 50mm }</style>'
    page += '<div class="page"><a href="https://example.org/" style="display: block; width: 40px; height: 20px">x</a></div>'
    pdf = on_the_main_loop(lambda: make_pdf(page, "http://127.0.0.1:9/"))
    first = Quartz.PDFDocument.alloc().initWithData_(Foundation.NSData.dataWithBytes_length_(pdf, len(pdf))).pageAtIndex_(0)
    link, mm = first.annotations()[0].bounds(), 72 / 25.4
    assert (round(link.origin.x, 1), round(link.origin.y + link.size.height, 1), round(link.size.width), round(link.size.height)) == (round(15 * mm, 1), round(841.9 - 20 * mm, 1), 30, 15)
    foot = first.selectionForRange_((first.string().index("FOOT"), 4)).boundsForPage_(first)
    assert 0 < foot.origin.y and foot.origin.y + foot.size.height < 25 * mm


def test_a_page_box_laid_out_longer_than_the_studio_s_fit_is_refused_and_not_cut_off(mac):
    """Once, a box of the long deck came out longer in the App's layout than in the Studio's and lost its last entry."""
    from knowsis_companion.mac_pdf import PdfError, make_pdf

    page = '<style>@page { size: A4; margin: 0 } .page { height: 50mm; overflow: hidden }</style><div class="page">A</div><div class="page"FIT>B<div style="height: 80mm"></div>LAST</div>'
    with pytest.raises(PdfError, match="^Page 2 of the PDF came out longer than the Studio laid it out, so no PDF was made. Try again.$"):
        on_the_main_loop(lambda: make_pdf(page.replace("FIT", ""), "http://127.0.0.1:9/"))
    # A box the Studio's own fit could not place (the handout's "TOO LONG" page) prints cut off, as in Chrome.
    assert len(pdf_pages(on_the_main_loop(lambda: make_pdf(page.replace("FIT", " data-overflow"), "http://127.0.0.1:9/")))[0]) == 2


def test_a_page_whose_boxes_go_unread_is_refused_and_not_sent_to_the_print_operation(mac, monkeypatch):
    """Unread, a deck's page boxes sent it to WebKit's print operation, which lays `columns:` out as one column: a PDF
    short of its text and no refusal."""
    from knowsis_companion import mac_pdf

    monkeypatch.setattr(mac_pdf, "BOXES", "(() => { throw new Error() })()")  # WebKit answers nothing, as after its 5 s
    with pytest.raises(mac_pdf.PdfError, match="^The Knowsis App could not read the page, so no PDF was made. Try again.$"):
        on_the_main_loop(lambda: mac_pdf.make_pdf('<div class="page">x</div>', "http://127.0.0.1:9/"))


def test_a_pdf_is_made_or_refused_within_its_time_however_many_page_boxes_it_has(mac, monkeypatch):
    """Each box's shot may wait 30 s for WebKit, so on a slow Mac a long deck took many minutes while no other PDF could
    start. Here each look at the clock takes a second."""
    import itertools

    from knowsis_companion import mac_pdf

    def work():
        mac_pdf.make_pdf("<p>x", "http://127.0.0.1:9/")  # WebKit started, as by the App's window
        monkeypatch.setattr(time, "monotonic", itertools.count().__next__)
        mac_pdf.make_pdf('<style>.page { height: 50mm }</style>' + '<div class="page">x</div>' * 200, "http://127.0.0.1:9/")

    with pytest.raises(mac_pdf.PdfError, match="^The PDF did not finish in time, so no PDF was made. Try again.$"):
        on_the_main_loop(work)


def test_the_app_makes_pdf_after_pdf_each_of_its_own_page(mac):
    """Each PDF holds its own page, made in the one web view the maker keeps; with a view for each PDF, one run of the
    maker on a busy Mac refused every PDF after its 63rd (the 64th view's page never loaded)."""
    from knowsis_companion.mac_pdf import make_pdf

    pdfs = on_the_main_loop(lambda: [make_pdf(f'<div class="page">PAGE {n}</div>', "http://127.0.0.1:9/") for n in range(70)])
    assert [pdf_pages(pdf)[0][0].strip() for pdf in pdfs] == [f"PAGE {n}" for n in range(70)]


CUT_OFF = """
import sys, time
sys.path.insert(0, "tests")
import AppKit
from test_mac_pdf import jpeg, on_the_main_loop
from knowsis_companion import mac_pdf
AppKit.NSAlert.runModal = lambda alert: print("alert:", alert.informativeText()) or 1000  # said here, never shown
in_time = mac_pdf.ended_delegate
picture = jpeg((230, 20, 230), 1600, 900)
long = "<style>@page { size: A4; margin: 10mm }</style>" + "".join(f"<h2>{n}</h2><p>{'Lorem ipsum dolor sit amet. ' * 120}</p><img src='{picture}' style='width: 80%'>" for n in range(700))
class OutOfTime:  # a print's event whose wait gives up at once: the print is cut off as it starts, on a Mac of any speed
    def __init__(self, event):
        self.set, self.is_set, self.wait = event.set, event.is_set, lambda timeout=None: False
def out_of_time(folder):
    delegate = in_time(folder)
    delegate.event = OutOfTime(delegate.event)
    return delegate
def work():
    mac_pdf.make_pdf("<p>first</p>", "http://127.0.0.1:9/")
    mac_pdf.ended_delegate = out_of_time
    try:
        mac_pdf.make_pdf(long, "http://127.0.0.1:9/")
        print("not cut off")
    except mac_pdf.PdfError as error:
        print("refused:", error, "| prints held", len(mac_pdf._printing))
    mac_pdf.ended_delegate = in_time
    for _ in range(2):
        mac_pdf.make_pdf("<p>next</p>", "http://127.0.0.1:9/")
    end = time.monotonic() + 60
    while mac_pdf._printing and time.monotonic() < end:  # the cut-off print runs on to its end
        time.sleep(0.1)
    time.sleep(1)
    print("held", len(mac_pdf._printing), "alerts", mac_pdf.on_main(lambda: sum("Alert" in w.className() for w in AppKit.NSApp.windows())))
on_the_main_loop(work)
print("lived")
"""


def test_a_print_cut_off_by_the_time_limit_is_refused_and_the_app_lives_on_with_no_alert(mac, tmp_path):
    """A print cut off by the time limit runs on. AppKit calls its delegate when it ends and does not keep it: a freed
    one crashed the App, so the maker holds it until then. With the print's folder gone by then, AppKit showed "Print:
    Error while printing." over the App. In a process of its own, so that a crash is an exit code; an alert is printed
    there, not shown."""
    run = subprocess.run(
        [sys.executable, "-c", CUT_OFF], capture_output=True, text=True, timeout=300, cwd=REPO / "companion", env={**os.environ, "TMPDIR": str(tmp_path)}
    )
    assert run.returncode == 0, f"the process died ({run.returncode}): {run.stderr[-500:]}"
    assert run.stdout.splitlines() == ["refused: The PDF was not written. Try again. | prints held 1", "held 0 alerts 0", "lived"]
    assert not list(tmp_path.glob("knowsis-pdf-*"))


@pytest.mark.parametrize("left", [False, True], ids=["its PDF still reads it", "its PDF was refused"])
def test_a_print_that_ended_removes_its_folder_only_when_its_pdf_has_left_it(mac, tmp_path, left):
    """AppKit's call of the delegate, made here: a print that ended in time leaves its folder to the maker, which reads
    the file next; one whose PDF was refused removes it."""
    from knowsis_companion.mac_pdf import _printing, ended_delegate

    (tmp_path / "page.pdf").write_bytes(b"%PDF")
    delegate = ended_delegate(str(tmp_path))
    delegate.left = left
    delegate.printOperationDidRun_success_contextInfo_(None, True, None)
    assert delegate.event.is_set() and delegate not in _printing and (tmp_path / "page.pdf").exists() is not left


def test_a_printed_pdf_leaves_no_folder_behind(mac, monkeypatch, tmp_path):
    import tempfile

    from knowsis_companion.mac_pdf import make_pdf

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    assert on_the_main_loop(lambda: make_pdf("<p>notes</p>", "http://127.0.0.1:9/")).startswith(b"%PDF")
    assert not list(tmp_path.glob("knowsis-pdf-*"))


def test_pdfs_asked_at_once_each_hold_their_own_page(mac):
    """The maker has one web view: requests at once take turns."""
    from knowsis_companion.mac_pdf import PdfError, make_pdf

    def work():
        make_pdf("<p>first</p>", "http://127.0.0.1:9/")
        first_words = {}

        def one(word: str):
            try:
                first_words[word] = pdf_pages(make_pdf(f'<div class="page">{word}</div>' * 30, "http://127.0.0.1:9/"))[0][0].strip()
            except PdfError as error:
                first_words[word] = str(error)

        asked = [threading.Thread(target=one, args=(word,)) for word in ("ALPHA", "BRAVO", "CHARLIE")]
        for thread in asked:
            thread.start()
        for thread in asked:
            thread.join(120)
        return first_words

    assert on_the_main_loop(work) == {"ALPHA": "ALPHA", "BRAVO": "BRAVO", "CHARLIE": "CHARLIE"}


@pytest.mark.parametrize("each", ['<div class="page">{}</div>', "{}"], ids=["page boxes", "no page boxes"])
def test_a_picture_turned_by_its_exif_is_made(mac, monkeypatch, each):
    """The page says an EXIF-turned picture's size as it is shown; CoreGraphics writes it as it is stored."""
    import Foundation
    import Quartz

    from knowsis_companion import mac_pdf

    stored = base64.b64decode(jpeg(COLORS["magenta"], 1200, 800).split(",", 1)[1])
    source = Quartz.CGImageSourceCreateWithData(Foundation.NSData.dataWithBytes_length_(stored, len(stored)), None)
    out = Foundation.NSMutableData.data()
    turned = Quartz.CGImageDestinationCreateWithData(out, "public.jpeg", 1, None)
    Quartz.CGImageDestinationAddImageFromSource(turned, source, 0, {Quartz.kCGImagePropertyOrientation: 6})
    Quartz.CGImageDestinationFinalize(turned)
    picture = "data:image/jpeg;base64," + base64.b64encode(bytes(out)).decode()
    monkeypatch.setattr(mac_pdf, "WAIT", 5)
    page = "<style>@page { size: A4; margin: 0 } .page { height: 297mm }</style>" + each.format(f'<img src="{picture}" style="width: 200px">')
    pdf = on_the_main_loop(lambda: mac_pdf.make_pdf(page, "http://127.0.0.1:9/"))
    assert sum(1 for dot in dots(pdf, 0) if LOOKS["magenta"](*dot)) > 300
