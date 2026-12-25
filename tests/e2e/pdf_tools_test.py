from __future__ import annotations

import json
import os
import re
import subprocess
import zipfile
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Browser, ConsoleMessage, Locator, Page, Request, expect, sync_playwright

BASE_URL = (
    os.environ.get("VITE_FILE_BASE_URL")
    or os.environ.get("VITEFILE_BASE_URL")
    or os.environ.get("FILEBOP_BASE_URL")
    or "http://127.0.0.1:4173"
)
FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"

PDF_3 = FIXTURES / "sample-3page.pdf"
PDF_2 = FIXTURES / "sample-2page.pdf"
PDF_20 = FIXTURES / "sample-20page.pdf"
PDF_ACADEMIC = FIXTURES / "sample-academic-nonlatin.pdf"
PDF_ENCRYPTED = FIXTURES / "sample-encrypted.pdf"
PDF_CORRUPT = FIXTURES / "corrupt-document.pdf"
PDF_TEXTLESS = FIXTURES / "sample-textless.pdf"

IMG_LANDSCAPE = FIXTURES / "sample-landscape.png"
IMG_TRANSPARENT = FIXTURES / "sample-transparent.png"
IMG_EXIF6 = FIXTURES / "sample-portrait-exif6.jpg"


def attach_guards(page: Page, errors: list[str]) -> None:
    def on_pageerror(exc: Exception) -> None:
        errors.append(f"pageerror on {page.url}: {exc}")

    def on_console(msg: ConsoleMessage) -> None:
        if msg.type == "error":
            errors.append(f"console.error on {page.url}: {msg.text}")

    def on_request(req: Request) -> None:
        parsed = urlparse(req.url)
        if parsed.scheme in ("blob", "data"):
            return
        if parsed.hostname not in ("127.0.0.1", "localhost"):
            errors.append(f"Unexpected outbound request on {page.url}: {req.url}")

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)
    page.on("request", on_request)


def assert_no_horizontal_overflow(page: Page, label: str) -> None:
    overflow = page.evaluate(
        "() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })"
    )
    assert overflow["scrollWidth"] <= overflow["clientWidth"], (
        f"Horizontal overflow on {label} ({page.viewport_size}): {overflow}"
    )


def assert_no_3d_stage(page: Page) -> None:
    assert page.locator("[data-operation-stage-3d] canvas").count() == 0
    expect(page.locator("[data-operation-animation]")).to_be_hidden()


def verify_homepage_and_pdf_handoff(browser: Browser, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/", wait_until="networkidle")

    for href in (
        "/merge-pdf",
        "/split-pdf",
        "/reorder-pdf",
        "/pdf-to-images",
        "/pdf-to-markdown",
        "/images-to-pdf",
    ):
        expect(page.locator(f'#pdf-tools a[href="{href}"]')).to_be_visible()

    # Multi-PDF drag & drop via DataTransfer captures all PDFs and hands off to /merge-pdf
    pdf3_bytes = list(PDF_3.read_bytes())
    pdf2_bytes = list(PDF_2.read_bytes())
    page.evaluate(
        """([bytesA, bytesB]) => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(bytesA)], 'sample-3page.pdf', { type: 'application/pdf' }));
          dt.items.add(new File([new Uint8Array(bytesB)], 'sample-2page.pdf', { type: 'application/pdf' }));
          window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        }""",
        [pdf3_bytes, pdf2_bytes],
    )
    expect(page.locator("[data-homepage-file-item]")).to_have_count(2)
    expect(page.locator("[data-homepage-multi-note]")).to_be_visible()
    merge_handoff = page.locator('[data-homepage-dropzone] a[href="/merge-pdf"]')
    expect(merge_handoff).to_be_visible()
    merge_handoff.click()
    page.wait_for_url("**/merge-pdf")
    expect(page.locator("[data-merge-stats]")).to_contain_text("2 PDFs")
    expect(page.locator("[data-merge-stats]")).to_contain_text("5 pages")

    # Single-PDF selection hands off to /split-pdf
    page.goto(f"{BASE_URL}/", wait_until="networkidle")
    page.locator('[data-homepage-dropzone] input[type="file"]').set_input_files(str(PDF_3))
    handoff_link = page.locator('[data-homepage-dropzone] a[href="/split-pdf"]')
    expect(handoff_link).to_be_visible()
    handoff_link.click()
    page.wait_for_url("**/split-pdf")

    expect(page.locator("[data-split-stats]")).to_contain_text("3 pages")
    expect(page.locator("[data-pdf-page-card]")).to_have_count(3)
    assert_no_3d_stage(page)

    context.close()


def verify_merge_pdf(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/merge-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files([str(PDF_3), str(PDF_2)])

    expect(page.locator("[data-merge-stats]")).to_contain_text("2 PDFs")
    expect(page.locator("[data-merge-stats]")).to_contain_text("5 pages")
    expect(page.locator("img[data-file-thumbnail]")).to_have_count(0)
    assert_no_3d_stage(page)

    # Encrypted and corrupt PDFs fail gracefully without discarding existing files
    page.locator('[data-merge-add-more] input[type="file"]').set_input_files(str(PDF_ENCRYPTED))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("password-protected")
    expect(page.locator("[data-file-row]")).to_have_count(2)

    page.locator('[data-merge-add-more] input[type="file"]').set_input_files(str(PDF_CORRUPT))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("couldn't be read")
    expect(page.locator("[data-file-row]")).to_have_count(2)

    # Keyboard reorder Alt+ArrowUp on second row
    rows = page.locator("[data-file-row]")
    rows.nth(1).focus()
    page.keyboard.press("Alt+ArrowUp")
    expect(rows.nth(0)).to_have_attribute("data-file-name", "sample-2page.pdf")
    expect(rows.nth(1)).to_have_attribute("data-file-name", "sample-3page.pdf")

    page.locator("[data-merge-submit]").click()
    expect(page.locator("[data-merge-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("5 pages")

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    dl = dl_info.value
    assert dl.suggested_filename.endswith("-merged.pdf"), dl.suggested_filename
    out_path = tmp_dir / dl.suggested_filename
    dl.save_as(str(out_path))
    assert out_path.read_bytes()[:5] == b"%PDF-"
    expect(page.locator("[data-toast]")).to_be_visible()

    # Verify Start over popup on Merge PDF shows "Merge new files" & "Go to home screen"
    page.locator("[data-result-start-over]").click()
    expect(page.locator("[data-start-over-dialog]")).to_be_visible()
    expect(page.locator("[data-start-over-new-file]")).to_have_text("Merge new files")
    expect(page.locator("[data-start-over-home]")).to_have_text("Go to home screen")
    page.locator("[data-dialog-cancel]").click()
    expect(page.locator("[data-merge-result]")).to_be_visible()

    # Cross-tool handoff to /reorder-pdf
    page.locator('[data-handoff-tool="reorder-pdf"]').click()
    page.wait_for_url("**/reorder-pdf")
    expect(page.locator("[data-reorder-stats]")).to_contain_text("5 pages")
    expect(page.locator("[data-pdf-page-card]")).to_have_count(5)

    context.close()


def verify_split_pdf(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/split-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_3))
    expect(page.locator("[data-pdf-page-card]")).to_have_count(3)
    assert_no_3d_stage(page)

    # Multi-page PDF defaults to "every-page" with clear live output preview
    range_input = page.locator("[data-split-range-input]")
    output_preview = page.locator("[data-split-output-preview]")
    submit_btn = page.locator("[data-split-submit]")

    expect(page.locator('[data-segment-value="every-page"] input[type="radio"]')).to_be_checked()
    expect(output_preview).to_be_visible()
    expect(output_preview).to_contain_text("Output: 3 separate PDFs in a ZIP")
    expect(submit_btn).to_have_text("Split into 3 PDFs (ZIP)")
    expect(range_input).to_be_hidden()

    # Clicking a thumbnail card while in "every-page" switches cleanly to "single"
    page.locator("[data-pdf-page-card]").nth(1).click()
    expect(page.locator('[data-segment-value="single"] input[type="radio"]')).to_be_checked()
    expect(range_input).to_be_visible()
    expect(range_input).to_have_value("1, 3")
    expect(output_preview).to_contain_text("Output: 1 PDF with 2 pages")
    expect(submit_btn).to_have_text("Extract 2 pages (1 PDF)")

    # Switch back to every-page, then explicitly to single ("Extract into one PDF")
    page.locator('[data-segment-value="every-page"]').click()
    expect(range_input).to_be_hidden()
    page.locator('[data-segment-value="single"]').click()

    # Invalid range validation disables submit
    range_input.fill("99")
    expect(page.locator('[data-split-error] [data-inline-alert="error"]')).to_be_visible()
    expect(submit_btn).to_be_disabled()
    expect(output_preview).to_be_hidden()

    # Single PDF extraction
    range_input.fill("1, 3")
    expect(output_preview).to_contain_text("Output: 1 PDF with 2 pages")
    expect(submit_btn).to_be_enabled()
    expect(submit_btn).to_have_text("Extract 2 pages (1 PDF)")
    submit_btn.click()
    expect(page.locator("[data-split-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("2 pages")

    with page.expect_download() as pdf_dl_info:
        page.locator("[data-result-download]").click()
    pdf_dl = pdf_dl_info.value
    pdf_path = tmp_dir / pdf_dl.suggested_filename
    pdf_dl.save_as(str(pdf_path))
    assert pdf_path.read_bytes()[:5] == b"%PDF-"

    # Edit again -> Split by ranges: single range shows clarification notice
    page.locator("[data-result-edit-again]").click()
    page.locator('[data-segment-value="separate-ranges"]').click()
    range_input.fill("1-2")
    expect(output_preview).to_contain_text("1 range entered — will create 1 PDF")
    expect(output_preview).to_contain_text("Use commas")
    expect(submit_btn).to_have_text("Extract 2 pages (1 PDF)")

    # Split by ranges: multiple comma-separated ranges produce a 2-PDF ZIP
    range_input.fill("1-2, 3")
    expect(output_preview).to_contain_text("Output: 2 separate PDFs in a ZIP")
    expect(submit_btn).to_have_text("Split into 2 PDFs (ZIP)")
    submit_btn.click()
    expect(page.locator("[data-split-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_contain_text("2 PDFs in ZIP")

    with page.expect_download() as range_zip_dl_info:
        page.locator("[data-result-download]").click()
    range_zip_dl = range_zip_dl_info.value
    assert range_zip_dl.suggested_filename.endswith(".zip"), range_zip_dl.suggested_filename
    range_zip_path = tmp_dir / range_zip_dl.suggested_filename
    range_zip_dl.save_as(str(range_zip_path))
    with zipfile.ZipFile(range_zip_path, "r") as zf:
        names = zf.namelist()
        assert len(names) == 2
        for name in names:
            assert zf.read(name)[:5] == b"%PDF-"

    # Edit again -> Every page ZIP bundle
    page.locator("[data-result-edit-again]").click()
    page.locator('[data-segment-value="every-page"]').click()
    expect(output_preview).to_contain_text("Output: 3 separate PDFs in a ZIP")
    expect(submit_btn).to_have_text("Split into 3 PDFs (ZIP)")
    submit_btn.click()
    expect(page.locator("[data-split-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_contain_text("3 PDFs in ZIP")

    with page.expect_download() as zip_dl_info:
        page.locator("[data-result-download]").click()
    zip_dl = zip_dl_info.value
    assert zip_dl.suggested_filename.endswith(".zip"), zip_dl.suggested_filename
    zip_path = tmp_dir / zip_dl.suggested_filename
    zip_dl.save_as(str(zip_path))
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        assert len(names) == 3
        for name in names:
            assert zf.read(name)[:5] == b"%PDF-"

    # Start over popup on Split PDF -> "Split new file" resets tool to empty dropzone
    page.locator("[data-result-start-over]").click()
    expect(page.locator("[data-start-over-new-file]")).to_have_text("Split new file")
    page.locator("[data-start-over-new-file]").click()
    expect(page.locator("[data-tool-dropzone]")).to_be_visible()

    context.close()


def wait_for_rendered_thumb(page: Page, card: Locator, expected_rotation: int) -> dict[str, float]:
    img = card.locator(f'img[data-rendered-rotation="{expected_rotation}"]')
    expect(img).to_be_visible()
    handle = img.element_handle()
    assert handle is not None, f"Missing rendered img for rotation {expected_rotation}"
    page.wait_for_function(
        "(el) => el.complete && el.naturalWidth > 0 && el.naturalHeight > 0",
        arg=handle,
    )
    metrics = img.evaluate(
        """(el) => ({
          nw: el.naturalWidth,
          nh: el.naturalHeight,
          transform: getComputedStyle(el).transform,
        })"""
    )
    assert metrics["transform"] == "none", (
        f"Expected no CSS transform on rotation-accurate thumbnail, got {metrics['transform']}"
    )
    box = img.bounding_box()
    assert box is not None, f"Missing bounding box for rotation {expected_rotation}"
    return {
        "nw": float(metrics["nw"]),
        "nh": float(metrics["nh"]),
        "w": float(box["width"]),
        "h": float(box["height"]),
    }


def verify_reorder_pdf(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/reorder-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_3))
    assert_no_3d_stage(page)

    cards = page.locator("[data-pdf-page-card]")
    expect(cards).to_have_count(3)
    # Wait for PDF.js thumbnails to finish rendering into blob URLs; page 1 starts portrait
    before = wait_for_rendered_thumb(page, cards.nth(0), 0)
    assert before["nh"] > before["nw"], f"Expected portrait natural dims at 0°, got {before}"
    assert before["h"] > before["w"], f"Expected portrait box dims at 0°, got {before}"

    # Select page 1 and rotate right 90° -> landscape bitmap and bounding box
    cards.nth(0).click()
    expect(page.locator("[data-reorder-toolbar]")).to_be_visible()
    expect(page.locator("[data-reorder-selected-count]")).to_have_text("1 selected")
    page.locator('[data-reorder-op="rotate-right"]').click()
    expect(cards.nth(0)).to_contain_text("90°")
    rot90 = wait_for_rendered_thumb(page, cards.nth(0), 90)
    assert rot90["nw"] > rot90["nh"], f"Expected landscape natural dims at 90°, got {rot90}"
    assert rot90["w"] > rot90["h"], f"Expected landscape box dims at 90°, got {rot90}"

    # Rotate right to 180° -> portrait
    page.locator('[data-reorder-op="rotate-right"]').click()
    expect(cards.nth(0)).to_contain_text("180°")
    rot180 = wait_for_rendered_thumb(page, cards.nth(0), 180)
    assert rot180["nh"] > rot180["nw"], f"Expected portrait natural dims at 180°, got {rot180}"
    assert rot180["h"] > rot180["w"], f"Expected portrait box dims at 180°, got {rot180}"

    # Rotate right to 270° -> landscape
    page.locator('[data-reorder-op="rotate-right"]').click()
    expect(cards.nth(0)).to_contain_text("270°")
    rot270 = wait_for_rendered_thumb(page, cards.nth(0), 270)
    assert rot270["nw"] > rot270["nh"], f"Expected landscape natural dims at 270°, got {rot270}"
    assert rot270["w"] > rot270["h"], f"Expected landscape box dims at 270°, got {rot270}"

    # Rapidly click Rotate left twice (270° -> 180° -> 90°) to exercise cache reuse & queue
    rot_left = page.locator('[data-reorder-op="rotate-left"]')
    rot_left.click()
    rot_left.click()
    expect(cards.nth(0)).to_contain_text("90°")
    back90 = wait_for_rendered_thumb(page, cards.nth(0), 90)
    assert back90["nw"] > back90["nh"], f"Expected landscape natural dims back at 90°, got {back90}"
    assert back90["w"] > back90["h"], f"Expected landscape box dims back at 90°, got {back90}"

    # Rapidly double-rotate uncached page 2 (0° -> 90° -> 180°); page 2 is natively landscape (420x300)
    page.locator('[data-reorder-op="clear"]').click()
    cards.nth(1).click()
    rot_right = page.locator('[data-reorder-op="rotate-right"]')
    rot_right.click()
    rot_right.click()
    expect(cards.nth(1)).to_contain_text("180°")
    p2_rot180 = wait_for_rendered_thumb(page, cards.nth(1), 180)
    assert p2_rot180["nw"] > p2_rot180["nh"], f"Expected landscape natural dims at 180° on page 2, got {p2_rot180}"
    assert p2_rot180["w"] > p2_rot180["h"], f"Expected landscape box dims at 180° on page 2, got {p2_rot180}"
    rot_left.click()
    rot_left.click()
    expect(cards.nth(1)).not_to_contain_text("°")
    wait_for_rendered_thumb(page, cards.nth(1), 0)

    # Clear selection and keyboard-reorder page 1 right with Alt+ArrowRight
    page.locator('[data-reorder-op="clear"]').click()
    expect(page.locator("[data-reorder-toolbar]")).to_be_hidden()
    cards.nth(0).focus()
    page.keyboard.press("Alt+ArrowRight")
    expect(cards.nth(1)).to_have_attribute("data-page-number", "1")

    # Select page 2 (now at index 0) and delete with native <dialog> confirmation
    cards.nth(0).click()
    page.locator('[data-reorder-op="delete"]').click()
    expect(page.locator("[data-confirm-dialog]")).to_be_visible()
    page.locator("[data-dialog-confirm]").click()
    expect(cards).to_have_count(2)

    # Undo -> back to 3 cards; Redo -> back to 2 cards
    page.locator("[data-history-undo]").click()
    expect(cards).to_have_count(3)
    page.locator("[data-history-redo]").click()
    expect(cards).to_have_count(2)

    # Save PDF
    page.locator("[data-reorder-submit]").click()
    expect(page.locator("[data-reorder-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("3 → 2 pages")

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    dl = dl_info.value
    out_path = tmp_dir / dl.suggested_filename
    dl.save_as(str(out_path))
    assert out_path.read_bytes()[:5] == b"%PDF-"

    rotations_out = subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            (
                "import fs from 'node:fs'; import { PDFDocument } from 'pdf-lib'; "
                "const doc = await PDFDocument.load(fs.readFileSync(process.argv[1])); "
                "console.log(JSON.stringify(doc.getPages().map((p) => p.getRotation().angle)));"
            ),
            str(out_path),
        ],
        text=True,
    )
    saved_rotations = json.loads(rotations_out)
    assert saved_rotations == [90, 0], f"Expected saved PDF rotations [90, 0], got {saved_rotations}"

    # Start over popup -> "Go to home screen"
    page.locator("[data-result-start-over]").click()
    expect(page.locator("[data-start-over-new-file]")).to_have_text("Reorder new file")
    page.locator("[data-start-over-home]").click()
    page.wait_for_url(f"{BASE_URL}/")

    context.close()

    verify_reorder_sticky_toolbar_scroll(browser, errors)


def verify_reorder_sticky_toolbar_scroll(
    browser: Browser, errors: list[str]
) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/reorder-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_20))

    cards = page.locator("[data-pdf-page-card]")
    expect(cards).to_have_count(20)
    expect(cards.nth(0).locator("img")).to_be_visible()
    expect(page.locator("[data-reorder-sticky-bar]")).to_be_visible()

    # Select page 1 and rotate right once so Undo is enabled and selection row is visible
    cards.nth(0).click()
    expect(page.locator("[data-reorder-toolbar]")).to_be_visible()
    expect(page.locator("[data-reorder-selected-count]")).to_have_text("1 selected")
    page.locator('[data-reorder-op="rotate-right"]').click()
    expect(cards.nth(0)).to_contain_text("90°")
    expect(page.locator("[data-history-undo]")).to_be_enabled()

    # Verify explicit computed borders (UnoCSS runs without @unocss/reset)
    borders = page.evaluate(
        """() => {
          const sticky = getComputedStyle(document.querySelector('[data-reorder-sticky-bar]'));
          const toolbar = getComputedStyle(document.querySelector('[data-reorder-toolbar]'));
          return {
            sticky: {
              top: sticky.borderTopWidth, topStyle: sticky.borderTopStyle,
              right: sticky.borderRightWidth, rightStyle: sticky.borderRightStyle,
              bottom: sticky.borderBottomWidth, bottomStyle: sticky.borderBottomStyle,
              left: sticky.borderLeftWidth, leftStyle: sticky.borderLeftStyle,
            },
            toolbar: {
              top: toolbar.borderTopWidth, topStyle: toolbar.borderTopStyle,
              right: toolbar.borderRightWidth, bottom: toolbar.borderBottomWidth, left: toolbar.borderLeftWidth,
            },
          };
        }"""
    )
    for side in ("top", "right", "bottom", "left"):
        assert borders["sticky"][side] == "1px", f"stickyBar border-{side}-width: {borders}"
        assert borders["sticky"][f"{side}Style"] == "solid", f"stickyBar border-{side}-style: {borders}"
    assert borders["toolbar"]["top"] == "1px", f"selectionToolbar border-top-width: {borders}"
    assert borders["toolbar"]["topStyle"] == "solid", f"selectionToolbar border-top-style: {borders}"
    for side in ("right", "bottom", "left"):
        assert borders["toolbar"][side] == "0px", f"selectionToolbar border-{side}-width: {borders}"

    for offset in (350, 700):
        actual_scroll = page.evaluate(
            """async (y) => {
              window.scrollTo(0, y);
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
              return window.scrollY;
            }""",
            offset,
        )
        assert actual_scroll >= offset - 2, (
            f"Expected scrollY >= {offset - 2}, got {actual_scroll}"
        )

        metrics = page.evaluate(
            """() => {
              const box = (sel) => {
                const el = document.querySelector(sel);
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
              };
              const undoEl = document.querySelector('[data-history-undo]');
              const undoRect = undoEl.getBoundingClientRect();
              const hit = document.elementFromPoint(undoRect.left + undoRect.width / 2, undoRect.top + undoRect.height / 2);
              return {
                viewportHeight: window.innerHeight,
                sticky: box('[data-reorder-sticky-bar]'),
                undo: box('[data-history-undo]'),
                redo: box('[data-history-redo]'),
                toolbar: box('[data-reorder-toolbar]'),
                undoHit: Boolean(hit && (hit === undoEl || undoEl.contains(hit))),
              };
            }"""
        )
        vh = metrics["viewportHeight"]
        for key in ("sticky", "undo", "redo", "toolbar"):
            b = metrics[key]
            assert b is not None and b["width"] > 0 and b["height"] > 0, (
                f"Invalid bounding box for {key} at scroll {offset}: {metrics}"
            )
        undo_box = metrics["undo"]
        redo_box = metrics["redo"]
        toolbar_box = metrics["toolbar"]
        assert undo_box["bottom"] <= toolbar_box["top"] + 0.5, (
            f"Undo overlaps selection toolbar at scroll {offset}: {metrics}"
        )
        assert redo_box["bottom"] <= toolbar_box["top"] + 0.5, (
            f"Redo overlaps selection toolbar at scroll {offset}: {metrics}"
        )
        for name, b in (("undo", undo_box), ("redo", redo_box), ("toolbar", toolbar_box)):
            assert b["top"] >= 55.5 and b["bottom"] <= vh, (
                f"{name} clipped outside viewport at scroll {offset}: {metrics}"
            )
        assert metrics["undoHit"], f"Undo center hit-test occluded at scroll {offset}: {metrics}"

    # Undo and Redo succeed via standard hit-tested click while scrolled at 700px
    page.locator("[data-history-undo]").click()
    expect(cards.nth(0)).not_to_contain_text("90°")
    expect(page.locator("[data-history-undo]")).to_be_disabled()
    expect(page.locator("[data-history-redo]")).to_be_enabled()

    page.locator("[data-history-redo]").click()
    expect(cards.nth(0)).to_contain_text("90°")
    expect(page.locator("[data-history-undo]")).to_be_enabled()

    context.close()


def build_test_pdfs(tmp_dir: Path) -> dict[str, Path]:
    script = """
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, rgb } from 'pdf-lib';

const outDir = process.argv[1];
const pngBytes = fs.readFileSync(process.argv[2]);

async function writePdf(name, pages, opts = {}) {
  const doc = await PDFDocument.create();
  for (const [w, h] of pages) {
    const page = doc.addPage([w, h]);
    if (opts.image) {
      const img = await doc.embedPng(pngBytes);
      page.drawImage(img, { x: 40, y: 40, width: w - 80, height: h - 80 });
    } else {
      page.drawRectangle({ x: 40, y: 40, width: w - 80, height: h - 80, color: rgb(0.15, 0.35, 0.85) });
    }
  }
  fs.writeFileSync(path.join(outDir, name), await doc.save());
}

const A4 = [595.28, 841.89];
const A3 = [841.89, 1190.55];
await writePdf('vector-a4.pdf', [A4]);
await writePdf('scanned-a4.pdf', [A4], { image: true });
await writePdf('single-a3.pdf', [A3]);
await writePdf('mixed-a4-a3.pdf', [A4, A4, A3]);
await writePdf('ten-a4.pdf', Array.from({ length: 10 }, () => A4));
await writePdf('fifty-a4.pdf', Array.from({ length: 50 }, () => A4));
"""
    subprocess.run(
        ["node", "--input-type=module", "-e", script, str(tmp_dir), str(IMG_LANDSCAPE)],
        check=True,
    )
    return {
        "vector_a4": tmp_dir / "vector-a4.pdf",
        "scanned_a4": tmp_dir / "scanned-a4.pdf",
        "a3": tmp_dir / "single-a3.pdf",
        "mixed": tmp_dir / "mixed-a4-a3.pdf",
        "ten_a4": tmp_dir / "ten-a4.pdf",
        "fifty_a4": tmp_dir / "fifty-a4.pdf",
    }


def make_dirty_exif6_jpeg(page: Page, out_path: Path) -> None:
    raw = page.evaluate(
        """() => {
          const c = document.createElement('canvas');
          c.width = 120;
          c.height = 80;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#FF0000'; ctx.fillRect(0, 0, 60, 40);    // raw TL = red
          ctx.fillStyle = '#00FF00'; ctx.fillRect(60, 0, 60, 40);   // raw TR = green
          ctx.fillStyle = '#0000FF'; ctx.fillRect(0, 40, 60, 40);   // raw BL = blue
          ctx.fillStyle = '#FFFF00'; ctx.fillRect(60, 40, 60, 40);  // raw BR = yellow
          const dataUrl = c.toDataURL('image/jpeg', 0.95);
          const bin = atob(dataUrl.split(',')[1]);
          return Array.from(bin, (ch) => ch.charCodeAt(0));
        }"""
    )
    base = bytes(raw)
    assert base[:2] == b"\xff\xd8"
    # APP1 Exif Orientation=6 + GPS secret payload
    gps = b"GPS-SECRET-30N-31E"
    exif_body = (
        b"Exif\x00\x00II*\x00\x08\x00\x00\x00"
        b"\x02\x00"
        b"\x12\x01\x03\x00\x01\x00\x00\x00\x06\x00\x00\x00"
        b"\x25\x88\x04\x00\x01\x00\x00\x00\x26\x00\x00\x00"
        b"\x00\x00\x00\x00" + gps
    )
    xmp_body = b"http://ns.adobe.com/xap/1.0/\x00XMP-SECRET"
    com_body = b"COM-SECRET"
    trailing = b"TRAILING-SECRET"

    def make_seg(marker: int, payload: bytes) -> bytes:
        length = len(payload) + 2
        return bytes([0xFF, marker, (length >> 8) & 0xFF, length & 0xFF]) + payload

    out_path.write_bytes(
        base[:2]
        + make_seg(0xE1, exif_body)
        + make_seg(0xE1, xmp_body)
        + make_seg(0xFE, com_body)
        + base[2:]
        + trailing
    )


def read_png_dims(data: bytes) -> tuple[int, int]:
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    return (
        int.from_bytes(data[16:20], "big"),
        int.from_bytes(data[20:24], "big"),
    )


def read_jpeg_dims(data: bytes) -> tuple[int, int]:
    assert data[:2] == b"\xff\xd8"
    pos = 2
    while pos + 4 < len(data):
        if data[pos] != 0xFF:
            break
        marker = data[pos + 1]
        pos += 2
        if marker in (0xC0, 0xC1, 0xC2):
            h = int.from_bytes(data[pos + 3 : pos + 5], "big")
            w = int.from_bytes(data[pos + 5 : pos + 7], "big")
            return (w, h)
        seg_len = int.from_bytes(data[pos : pos + 2], "big")
        pos += seg_len
    raise AssertionError("No SOF marker found in JPEG")


def verify_pdf_to_images(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    pdfs = build_test_pdfs(tmp_dir)
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")

    # Encrypted and corrupt rejection
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_ENCRYPTED))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("password-protected")

    page.locator("[data-tool-file-input]").set_input_files(str(PDF_CORRUPT))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("couldn't be read")

    # Academic/math fixture renders via self-hosted standard_fonts/ and exports ZIP
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_ACADEMIC))
    assert_no_3d_stage(page)
    preview_img = page.locator("[data-pdf-to-images-preview-img]")
    expect(preview_img).to_be_visible()

    # Presets, labels, default PNG + Balanced, format help, Image quality 95%
    for preset_id, label in (
        ("fast", "Fast & small"),
        ("balanced", "Balanced"),
        ("high", "High"),
        ("ultra", "Ultra"),
    ):
        el = page.locator(f'[data-pdf-preset="{preset_id}"]')
        expect(el).to_be_visible()
        expect(el).to_have_text(label)
        assert "dpi" not in el.inner_text().lower()
    expect(page.locator('[data-pdf-preset="balanced"] input')).to_be_checked()
    expect(page.locator("[data-pdf-to-images-format-help]")).to_have_text(
        "Best for text and documents"
    )

    # Verify non-white rendered ink pixels on page 1 preview
    non_white = preview_img.evaluate(
        """(img) => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, c.width, c.height).data;
          let dark = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] < 230 || data[i+1] < 230 || data[i+2] < 230) dark++;
          }
          return dark;
        }"""
    )
    assert non_white > 100, f"Expected rendered glyphs in academic PDF preview, got {non_white} dark pixels"

    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("2 PNG images in ZIP")

    with page.expect_download() as zip_dl_info:
        page.locator("[data-result-download]").click()
    zip_dl = zip_dl_info.value
    zip_path = tmp_dir / zip_dl.suggested_filename
    zip_dl.save_as(str(zip_path))
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        assert len(names) == 2
        for name in names:
            assert zf.read(name)[:8] == b"\x89PNG\r\n\x1a\n"

    # Single-page JPEG export with Image quality defaulting to 95%
    page.locator("[data-result-edit-again]").click()
    page.locator('[data-segment-value="image/jpeg"]').click()
    expect(page.locator("[data-pdf-to-images-format-help]")).to_have_text("Smaller file")
    expect(page.locator('label[for="pdf-images-quality"]')).to_have_text("Image quality")
    expect(page.locator('[aria-label="Image quality percentage"]')).to_have_value("95")
    page.locator('[data-segment-value="range"]').click()
    page.locator("[data-pdf-to-images-range]").fill("1")
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("1 JPG image")

    with page.expect_download() as jpg_dl_info:
        page.locator("[data-result-download]").click()
    jpg_dl = jpg_dl_info.value
    jpg_path = tmp_dir / jpg_dl.suggested_filename
    jpg_dl.save_as(str(jpg_path))
    assert jpg_path.read_bytes()[:2] == b"\xff\xd8"

    # Exact A4 vector output dimensions (PNG & JPEG 95% match Balanced 2480 x 3508)
    page.locator("[data-pdf-to-images-change-file]").click() if page.locator("[data-pdf-to-images-change-file]").count() else page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(pdfs["vector_a4"]))
    expect(page.locator("[data-pdf-to-images-output-dims]")).to_have_text("2480 × 3508 px")
    page.locator('[data-pdf-preset="ultra"]').click()
    expect(page.locator("[data-pdf-to-images-output-dims]")).to_have_text("4961 × 7016 px")
    page.locator('[data-pdf-preset="balanced"]').click()
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()
    with page.expect_download() as a4_png_dl:
        page.locator("[data-result-download]").click()
    a4_png_path = tmp_dir / "a4-balanced.png"
    a4_png_dl.value.save_as(str(a4_png_path))
    assert read_png_dims(a4_png_path.read_bytes()) == (2480, 3508)

    page.locator("[data-result-edit-again]").click()
    page.locator('[data-segment-value="image/jpeg"]').click()
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()
    with page.expect_download() as a4_jpg_dl:
        page.locator("[data-result-download]").click()
    a4_jpg_path = tmp_dir / "a4-balanced.jpg"
    a4_jpg_dl.value.save_as(str(a4_jpg_path))
    assert read_jpeg_dims(a4_jpg_path.read_bytes()) == (2480, 3508)

    # Scanned/image PDF matches preset dims
    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(pdfs["scanned_a4"]))
    expect(page.locator("[data-pdf-to-images-output-dims]")).to_have_text("2480 × 3508 px")
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()

    # Mixed A4+A3 PDF shows range + disables Ultra naming Page 3
    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(pdfs["mixed"]))
    expect(page.locator("[data-pdf-to-images-output-dims]")).to_have_text(
        "2480 × 3508 px to 3508 × 4961 px (3 pages)"
    )
    expect(page.locator('[data-pdf-preset="ultra"] input')).to_be_disabled()
    expect(page.locator("[data-pdf-to-images-preset-reasons]")).to_contain_text(
        "Page 3 is too large for Ultra on this device. Use High."
    )

    # 10-page A4 exports exact 10 images at Fast & small (1654 x 2339)
    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(pdfs["ten_a4"]))
    page.locator('[data-pdf-preset="fast"]').click()
    expect(page.locator("[data-pdf-to-images-output-dims]")).to_have_text("1654 × 2339 px")
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("10 PNG images in ZIP")
    with page.expect_download() as ten_dl:
        page.locator("[data-result-download]").click()
    ten_zip = tmp_dir / "ten.zip"
    ten_dl.value.save_as(str(ten_zip))
    with zipfile.ZipFile(ten_zip, "r") as zf:
        assert len(zf.namelist()) == 10
        assert read_png_dims(zf.read(zf.namelist()[0])) == (1654, 2339)

    # 50-page A4 triggers >200 MP total-size warning with working quick switches
    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(pdfs["fifty_a4"]))
    batch_warn = page.locator("[data-pdf-to-images-batch-warning]")
    expect(batch_warn).to_contain_text("50 pages")
    expect(page.locator("[data-pdf-to-images-submit]")).to_be_enabled()
    batch_warn.locator("[data-pdf-to-images-use-fast]").click()
    expect(page.locator('[data-pdf-preset="fast"] input')).to_be_checked()
    page.locator('[data-pdf-preset="balanced"]').click()
    batch_warn.locator("[data-pdf-to-images-split-batch]").click()
    expect(page.locator('[data-segment-value="range"] input')).to_be_checked()
    assert page.locator("[data-pdf-to-images-range]").input_value().startswith("1-")

    # Simulated runtime failure on page 2 yields recovery UI and no partial ZIP/result
    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_ACADEMIC))
    expect(page.locator("[data-pdf-to-images-preview-img]")).to_be_visible()
    expect(page.locator("[data-pdf-to-images-submit]")).to_be_visible()
    page.evaluate(
        """() => {
          const orig = HTMLCanvasElement.prototype.toBlob;
          let calls = 0;
          HTMLCanvasElement.prototype.toBlob = function (cb, type, quality) {
            calls += 1;
            if (calls === 2) {
              cb(null);
              return;
            }
            return orig.call(this, cb, type, quality);
          };
        }"""
    )
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-recovery]")).to_be_visible()
    expect(page.locator("[data-pdf-to-images-error]")).to_contain_text("page 2")
    assert page.locator("[data-pdf-to-images-result]").count() == 0

    context.close()

    # Touch-primary mobile preflight checks (pointer: coarse -> 16.7 MP tier)
    mobile_ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
    )
    m_page = mobile_ctx.new_page()
    attach_guards(m_page, errors)

    m_page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    m_page.locator("[data-tool-file-input]").set_input_files(str(pdfs["vector_a4"]))
    expect(m_page.locator('[data-pdf-preset="ultra"] input')).to_be_disabled()
    expect(m_page.locator("[data-pdf-to-images-preset-reasons]")).to_contain_text(
        "Use High."
    )
    assert_no_horizontal_overflow(m_page, "/pdf-to-images mobile A4")

    # A3 on mobile: Balanced stays selected (never silent), Export disabled, one-tap fallback works
    m_page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    m_page.locator("[data-tool-file-input]").set_input_files(str(pdfs["a3"]))
    expect(m_page.locator('[data-pdf-preset="balanced"] input')).to_be_checked()
    expect(m_page.locator('[data-pdf-preset="balanced"] input')).to_be_disabled()
    expect(m_page.locator("[data-pdf-to-images-submit]")).to_be_disabled()
    expect(m_page.locator("[data-pdf-to-images-unavailable-alert]")).to_contain_text(
        "Use Fast & small."
    )
    m_page.locator("[data-pdf-to-images-use-fallback]").click()
    expect(m_page.locator('[data-pdf-preset="fast"] input')).to_be_checked()
    expect(m_page.locator("[data-pdf-to-images-submit]")).to_be_enabled()
    mobile_ctx.close()


def assert_valid_file_thumbnails(page: Page, expected_count: int) -> None:
    rows = page.locator("[data-file-row]")
    expect(rows).to_have_count(expected_count)
    for i in range(expected_count):
        expect(rows.nth(i).locator("img[data-file-thumbnail]")).to_be_visible()
    page.wait_for_function(
        """(expected) => {
          const imgs = Array.from(document.querySelectorAll('[data-file-row] img[data-file-thumbnail]'));
          return (
            imgs.length === expected &&
            imgs.every((img) => img.complete && img.naturalWidth > 0 && img.src.startsWith('blob:'))
          );
        }""",
        arg=expected_count,
    )


def verify_pdf_to_markdown(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/pdf-to-markdown", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_3))
    output = page.locator("[data-pdf-to-markdown-output-text]")
    expect(output).to_be_visible()
    expect(output).to_contain_text("## Page 1")
    expect(output).to_contain_text("## Page 2")
    expect(output).to_contain_text("## Page 3")
    expect(page.locator("[data-result-summary]")).to_contain_text("3 pages")
    expect(page.locator("[data-result-copy]")).to_be_visible()
    assert_no_3d_stage(page)

    # Clipboard failure is a persistent inline alert with a manual-copy hint.
    page.evaluate(
        """() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: () => Promise.reject(new Error('blocked')) }
          });
          document.execCommand = () => false;
        }"""
    )
    page.locator("[data-result-copy]").click()
    copy_error = page.locator("[data-result-copy-error]")
    expect(copy_error).to_be_visible()
    expect(copy_error).to_have_attribute("role", "alert")
    expect(copy_error).to_contain_text("Select the output text and copy it manually")

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    download = dl_info.value
    assert download.suggested_filename == "sample-3page.md", download.suggested_filename
    output_path = tmp_dir / download.suggested_filename
    download.save_as(str(output_path))
    markdown = output_path.read_text(encoding="utf-8")
    assert "## Page 1" in markdown and "## Page 3" in markdown
    assert len(markdown.strip()) > 0

    # Editing again hands the generated Markdown to the existing Markdown Editor.
    page.locator("[data-result-edit-again]").click()
    page.wait_for_url("**/markdown-editor")
    expect(page.locator("[data-md-editor-input]")).to_have_value(re.compile(r"## Page 1"))

    # Long mobile output is internally scrollable so result actions stay close.
    page.goto(f"{BASE_URL}/pdf-to-markdown", wait_until="networkidle")
    page.set_viewport_size({"width": 375, "height": 812})
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_20))
    mobile_output = page.locator("[data-pdf-to-markdown-output-text]")
    expect(mobile_output).to_be_visible()
    dimensions = mobile_output.evaluate(
        "el => ({ height: el.getBoundingClientRect().height, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight })"
    )
    assert dimensions["height"] < 0.47 * 812, dimensions
    assert dimensions["scrollHeight"] > dimensions["clientHeight"], dimensions

    page.goto(f"{BASE_URL}/pdf-to-markdown", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_ENCRYPTED))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("password-protected")
    expect(page.locator("[data-pdf-dropzone-selected-file]")).to_have_text(
        "Selected file: sample-encrypted.pdf"
    )
    retry_button = page.locator("[data-pdf-dropzone-retry]")
    expect(retry_button).to_have_text("Try this PDF again")
    retry_button.click()
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("password-protected")

    page.goto(f"{BASE_URL}/pdf-to-markdown", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_CORRUPT))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text("couldn't be read")

    page.goto(f"{BASE_URL}/pdf-to-markdown", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_TEXTLESS))
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text(
        "no selectable text"
    )
    expect(page.locator('[data-inline-alert="error"]')).to_contain_text(
        "text recognition (OCR)"
    )

    context.close()


def verify_images_to_pdf(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/images-to-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(
        [str(IMG_LANDSCAPE), str(IMG_TRANSPARENT), str(IMG_EXIF6)]
    )
    assert_no_3d_stage(page)

    expect(page.locator("[data-images-to-pdf-stats]")).to_contain_text("3 images")
    rows = page.locator("[data-file-row]")
    expect(rows).to_have_count(3)
    assert_valid_file_thumbnails(page, 3)
    # EXIF-6 portrait image shows upright 80 x 120 dimensions
    expect(rows.nth(2)).to_contain_text("80 × 120")

    # Move row 2 up via button and verify thumbnails remain valid
    rows.nth(2).locator("[data-file-move-up]").click()
    expect(rows.nth(1)).to_have_attribute("data-file-name", "sample-portrait-exif6.jpg")
    assert_valid_file_thumbnails(page, 3)

    page.locator("[data-images-to-pdf-submit]").click()
    expect(page.locator("[data-images-to-pdf-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("3 pages")

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    dl = dl_info.value
    out_path = tmp_dir / dl.suggested_filename
    dl.save_as(str(out_path))
    assert out_path.read_bytes()[:5] == b"%PDF-"

    # Edit again, remove a row, and verify remaining thumbnails stay valid
    page.locator("[data-result-edit-again]").click()
    rows.nth(0).locator("[data-file-remove]").click()
    expect(page.locator("[data-images-to-pdf-stats]")).to_contain_text("2 images")
    assert_valid_file_thumbnails(page, 2)

    # Start over clears all rows cleanly
    page.locator("[data-images-to-pdf-start-over]").click()
    expect(page.locator("[data-tool-dropzone]")).to_be_visible()
    expect(page.locator("[data-file-row]")).to_have_count(0)

    # Re-upload and exercise result Start over -> home (pagehide cleanup)
    page.locator("[data-tool-file-input]").set_input_files([str(IMG_LANDSCAPE)])
    assert_valid_file_thumbnails(page, 1)
    page.locator("[data-images-to-pdf-submit]").click()
    expect(page.locator("[data-images-to-pdf-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("1 page")

    # Start over popup on Images to PDF -> "Combine new files" & "Go to home screen"
    page.locator("[data-result-start-over]").click()
    expect(page.locator("[data-start-over-new-file]")).to_have_text("Combine new files")
    page.locator("[data-start-over-home]").click()
    page.wait_for_url(f"{BASE_URL}/")

    # Direct JPEG passthrough with EXIF-6 + GPS stripped and upright PDF rotation
    dirty_jpg = tmp_dir / "dirty-exif6.jpg"
    make_dirty_exif6_jpeg(page, dirty_jpg)
    page.goto(f"{BASE_URL}/images-to-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files([str(dirty_jpg)])
    expect(page.locator("[data-file-row]").nth(0)).to_contain_text("80 × 120")
    page.locator("[data-images-to-pdf-submit]").click()
    expect(page.locator("[data-images-to-pdf-result]")).to_be_visible()
    with page.expect_download() as clean_pdf_dl:
        page.locator("[data-result-download]").click()
    clean_pdf_path = tmp_dir / "dirty-exif6.pdf"
    clean_pdf_dl.value.save_as(str(clean_pdf_path))
    pdf_bytes = clean_pdf_path.read_bytes()
    for secret in (b"GPS-SECRET", b"XMP-SECRET", b"COM-SECRET", b"TRAILING-SECRET", b"Exif\x00\x00"):
        assert secret not in pdf_bytes, f"Leaked {secret!r} into Images to PDF output"

    # Load generated PDF into PDF to Images preview to verify upright quadrant placement
    page.goto(f"{BASE_URL}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(clean_pdf_path))
    preview_img = page.locator("[data-pdf-to-images-preview-img]")
    expect(preview_img).to_be_visible()
    corners = preview_img.evaluate(
        """(img) => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const pick = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
          const w = c.width, h = c.height;
          return {
            w, h,
            tl: pick(Math.floor(w * 0.2), Math.floor(h * 0.2)),
            tr: pick(Math.floor(w * 0.8), Math.floor(h * 0.2)),
            bl: pick(Math.floor(w * 0.2), Math.floor(h * 0.8)),
            br: pick(Math.floor(w * 0.8), Math.floor(h * 0.8)),
          };
        }"""
    )
    assert corners["h"] > corners["w"], f"Expected portrait upright preview, got {corners}"
    assert corners["tl"][2] > 180 and corners["tl"][0] < 80, f"Expected blue TL: {corners}"
    assert corners["tr"][0] > 180 and corners["tr"][1] < 80, f"Expected red TR: {corners}"
    assert corners["bl"][0] > 180 and corners["bl"][1] > 180 and corners["bl"][2] < 80, f"Expected yellow BL: {corners}"
    assert corners["br"][1] > 180 and corners["br"][0] < 80, f"Expected green BR: {corners}"

    context.close()


def verify_responsive_and_themes(browser: Browser, errors: list[str]) -> None:
    routes = (
        "/merge-pdf",
        "/split-pdf",
        "/reorder-pdf",
        "/pdf-to-images",
        "/pdf-to-markdown",
        "/images-to-pdf",
    )
    for width, height in ((375, 812), (768, 1024), (1280, 800)):
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        attach_guards(page, errors)

        dropzone_borders: dict[str, str] = {}
        for route in routes:
            page.goto(f"{BASE_URL}{route}", wait_until="networkidle")
            assert_no_horizontal_overflow(page, route)
            if width == 1280:
                page.mouse.move(0, 0)
                page.evaluate("() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }")
                dz = page.evaluate(
                    """() => {
                      const el = document.querySelector('[data-tool-dropzone]');
                      if (!el) return null;
                      const cs = getComputedStyle(el);
                      const probe = document.createElement('div');
                      probe.style.borderTopColor = 'var(--border-strong)';
                      document.body.appendChild(probe);
                      const expectedBorder = getComputedStyle(probe).borderTopColor;
                      probe.remove();
                      return {
                        borderTopColor: cs.borderTopColor,
                        borderTopStyle: cs.borderTopStyle,
                        expectedBorder,
                      };
                    }"""
                )
                assert dz is not None, f"Missing [data-tool-dropzone] on {route}"
                assert dz["borderTopStyle"] == "dashed", f"Unexpected border style on {route}: {dz}"
                assert dz["borderTopColor"] == dz["expectedBorder"], (
                    f"Resting dropzone border mismatch on {route}: {dz}"
                )
                dropzone_borders[route] = dz["borderTopColor"]

        if width == 1280:
            assert len(set(dropzone_borders.values())) == 1, (
                f"Inconsistent PDF tool dropzone border colors: {dropzone_borders}"
            )

        page.goto(f"{BASE_URL}/reorder-pdf", wait_until="networkidle")
        page.locator("[data-tool-file-input]").set_input_files(str(PDF_3))
        assert_no_horizontal_overflow(page, "/reorder-pdf working")

        page.locator('[aria-label="Dark theme"]').click()
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        page.locator('[aria-label="Light theme"]').click()
        expect(page.locator("html")).to_have_attribute("data-theme", "light")

        context.close()


def main() -> None:
    import tempfile

    errors: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            try:
                verify_homepage_and_pdf_handoff(browser, errors)
                verify_merge_pdf(browser, errors, tmp_dir)
                verify_split_pdf(browser, errors, tmp_dir)
                verify_reorder_pdf(browser, errors, tmp_dir)
                verify_pdf_to_images(browser, errors, tmp_dir)
                verify_pdf_to_markdown(browser, errors, tmp_dir)
                verify_images_to_pdf(browser, errors, tmp_dir)
                verify_responsive_and_themes(browser, errors)
            finally:
                browser.close()

    assert not errors, "Browser errors detected:\n" + "\n".join(errors)
    print("All Phase 3 PDF tools E2E acceptance tests passed.")


if __name__ == "__main__":
    main()
