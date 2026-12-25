from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Browser, ConsoleMessage, Page, Request, expect, sync_playwright

BASE_URL = (
    os.environ.get("VITE_FILE_BASE_URL")
    or os.environ.get("VITEFILE_BASE_URL")
    or os.environ.get("FILEBOP_BASE_URL")
    or "http://127.0.0.1:4173"
)
FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"

LANDSCAPE_PNG = FIXTURES / "sample-landscape.png"
TRANSPARENT_PNG = FIXTURES / "sample-transparent.png"
EXIF6_JPG = FIXTURES / "sample-portrait-exif6.jpg"
CORRUPT_JPG = FIXTURES / "corrupt-image.jpg"
SAMPLE_PDF = FIXTURES / "sample-3page.pdf"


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


def verify_homepage_and_handoff(browser: Browser, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/", wait_until="networkidle")

    for href in ("/crop-image", "/resize-image", "/convert-image", "/compress-image"):
        link = page.locator(f'#image-tools a[href="{href}"]')
        expect(link).to_be_visible()

    file_input = page.locator('[data-homepage-dropzone] input[type="file"]')

    # Mixed file types show clear inline error
    file_input.set_input_files([str(LANDSCAPE_PNG), str(SAMPLE_PDF)])
    expect(page.locator('[data-homepage-dropzone] [data-inline-alert="error"]')).to_contain_text(
        "same type"
    )

    # Multi-image selection keeps all images and offers Images to PDF
    file_input.set_input_files([str(LANDSCAPE_PNG), str(TRANSPARENT_PNG)])
    expect(page.locator("[data-homepage-file-item]")).to_have_count(2)
    expect(page.locator("[data-homepage-multi-note]")).to_be_visible()
    expect(page.locator('[data-homepage-dropzone] a[href="/images-to-pdf"]')).to_be_visible()
    assert page.locator('[data-homepage-dropzone] a[href="/crop-image"]').count() == 0

    # Removing one file reveals single-image tools again
    page.locator("[data-homepage-file-remove]").nth(1).click()
    assert page.locator("[data-homepage-file-item]").count() == 0
    expect(page.locator('[data-homepage-dropzone] a[href="/crop-image"]')).to_be_visible()

    # Add more files appends second image back and hands both off to /images-to-pdf
    page.locator('[data-homepage-add-more] input[type="file"]').set_input_files(
        str(TRANSPARENT_PNG)
    )
    expect(page.locator("[data-homepage-file-item]")).to_have_count(2)
    page.locator('[data-homepage-dropzone] a[href="/images-to-pdf"]').click()
    page.wait_for_url("**/images-to-pdf")
    expect(page.locator("[data-images-to-pdf-stats]")).to_contain_text("2 images")
    expect(page.locator("[data-file-row]")).to_have_count(2)

    # Single-image handoff from homepage to /crop-image
    page.goto(f"{BASE_URL}/", wait_until="networkidle")
    page.locator('[data-homepage-dropzone] input[type="file"]').set_input_files(
        str(LANDSCAPE_PNG)
    )
    handoff_link = page.locator('[data-homepage-dropzone] a[href="/crop-image"]')
    expect(handoff_link).to_be_visible()
    handoff_link.click()
    page.wait_for_url("**/crop-image")

    expect(page.locator("[data-crop-canvas]")).to_be_visible()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("320 × 200")

    # Dropping multiple images on a single-file tool opens first and notifies user
    png_bytes = LANDSCAPE_PNG.read_bytes()
    second_bytes = TRANSPARENT_PNG.read_bytes()
    page.evaluate(
        """([bytesA, bytesB]) => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(bytesA)], 'drop-one.png', { type: 'image/png' }));
          dt.items.add(new File([new Uint8Array(bytesB)], 'drop-two.png', { type: 'image/png' }));
          window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        }""",
        [list(png_bytes), list(second_bytes)],
    )
    expect(page.locator("[data-toast]")).to_contain_text("opens one image at a time")

    context.close()


def verify_crop_image(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/crop-image", wait_until="networkidle")

    # 1. EXIF orientation=6 portrait check (raw 120x80 -> upright 80x120)
    page.locator('[data-tool-file-input]').set_input_files(str(EXIF6_JPG))
    expect(page.locator("[data-crop-canvas]")).to_be_visible()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("80 × 120")

    page.locator("[data-crop-change-file]").click()

    # 2. Load 320x200 landscape PNG (verify 2D-only mode: no 3D canvas, progress hidden at idle)
    page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("320 × 200")
    expect(page.locator("[data-operation-animation]")).to_be_hidden()
    assert page.locator("[data-operation-stage-3d] canvas").count() == 0

    # Dual-contrast crop frame and resize handle dot checks
    crop_styles = page.evaluate(
        """() => {
          const box = document.querySelector('[data-crop-box]');
          const boxCs = box ? getComputedStyle(box) : null;
          const handles = Array.from(document.querySelectorAll('[data-crop-handle]'));
          return {
            box: boxCs ? { borderTopStyle: boxCs.borderTopStyle, boxShadow: boxCs.boxShadow } : null,
            handleCount: handles.length,
            buttons: handles.map((el) => {
              const cs = getComputedStyle(el);
              return { borderTopStyle: cs.borderTopStyle, borderTopWidth: cs.borderTopWidth };
            }),
            dots: handles.map((el) => {
              const dot = el.querySelector('span');
              if (!dot) return null;
              const cs = getComputedStyle(dot);
              return {
                backgroundColor: cs.backgroundColor,
                borderTopColor: cs.borderTopColor,
                borderTopStyle: cs.borderTopStyle,
                boxShadow: cs.boxShadow,
              };
            }),
          };
        }"""
    )
    assert crop_styles["box"] is not None
    assert crop_styles["box"]["borderTopStyle"] == "solid", crop_styles["box"]
    assert crop_styles["box"]["boxShadow"] != "none", crop_styles["box"]
    assert crop_styles["handleCount"] == 8, crop_styles["handleCount"]
    for idx, btn_style in enumerate(crop_styles["buttons"]):
        assert btn_style["borderTopStyle"] == "none" or btn_style["borderTopWidth"] == "0px", (
            f"Handle button {idx} has unexpected UA border: {btn_style}"
        )
    for idx, dot_style in enumerate(crop_styles["dots"]):
        assert dot_style is not None, f"Missing dot span for handle {idx}"
        assert dot_style["borderTopStyle"] == "solid", f"Handle dot {idx}: {dot_style}"
        assert dot_style["boxShadow"] != "none", f"Handle dot {idx}: {dot_style}"
        assert dot_style["backgroundColor"] != "rgb(255, 255, 255)", (
            f"Handle dot {idx} fill is white: {dot_style}"
        )
        assert dot_style["backgroundColor"] != dot_style["borderTopColor"], (
            f"Handle dot {idx} fill matches border color: {dot_style}"
        )

    # Aspect preset 1:1 -> 200x200
    page.locator('[data-aspect-chip="1:1"]').click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("200 × 200")

    # Rotate right 90° and Flip horizontal
    page.locator('[data-crop-op="cw"]').click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("200 × 200")
    page.locator('[data-crop-op="flipH"]').click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("200 × 200")

    # Keyboard arrow nudge on bottom-right handle
    se_handle = page.locator('[data-crop-handle="se"]')
    se_handle.focus()
    page.keyboard.press("Shift+ArrowLeft")
    nudged_w = int(page.locator('[data-crop-input="width"]').input_value())
    nudged_h = int(page.locator('[data-crop-input="height"]').input_value())
    assert nudged_w == nudged_h and nudged_w < 200, f"Expected shrunk 1:1 crop, got {nudged_w}x{nudged_h}"

    # Undo -> back to 200x200; Redo -> back to nudged_w; Revert -> back to 320x200
    page.locator("[data-history-undo]").click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("200 × 200")
    page.locator("[data-history-redo]").click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text(f"{nudged_w} × {nudged_h}")
    page.locator("[data-history-revert]").click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("320 × 200")

    # Apply 1:1 preset (200x200) and run crop
    page.locator('[data-aspect-chip="1:1"]').click()
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("200 × 200")
    page.locator("[data-crop-submit]").click()

    expect(page.locator("[data-crop-result]")).to_be_visible()
    result_img = page.locator("[data-crop-result-img]")
    expect(result_img).to_be_visible()
    dims = result_img.evaluate("img => ({ w: img.naturalWidth, h: img.naturalHeight })")
    assert dims == {"w": 200, "h": 200}, f"Unexpected cropped image dims: {dims}"

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    download = dl_info.value
    assert download.suggested_filename.endswith("-cropped.png"), download.suggested_filename
    out_path = tmp_dir / download.suggested_filename
    download.save_as(str(out_path))
    assert out_path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    expect(page.locator("[data-toast]")).to_be_visible()

    # Cross-tool handoff to /resize-image
    page.locator('[data-handoff-tool="resize-image"]').click()
    page.wait_for_url("**/resize-image")
    expect(page.locator("[data-resize-dims-readout]")).to_have_text("200 × 200 → 200 × 200")

    context.close()


def verify_resize_image(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/resize-image", wait_until="networkidle")
    page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    expect(page.locator("[data-resize-dims-readout]")).to_have_text("320 × 200 → 320 × 200")
    expect(page.locator("[data-operation-animation]")).to_be_hidden()
    assert page.locator("[data-operation-stage-3d] canvas").count() == 0

    # Relative live preview at 100% matches original reference frame
    orig_frame = page.locator("[data-resize-original-frame]")
    preview_img = page.locator("[data-resize-preview-img]")
    scale_summary = page.locator("[data-resize-scale-summary]")
    expect(orig_frame).to_be_visible()
    expect(scale_summary).to_have_text("100% (original size)")
    orig_box_100 = orig_frame.bounding_box()
    img_box_100 = preview_img.bounding_box()
    assert orig_box_100 is not None and img_box_100 is not None
    assert abs(img_box_100["width"] - orig_box_100["width"]) <= 2
    assert abs(img_box_100["height"] - orig_box_100["height"]) <= 2

    lock_btn = page.locator("[data-resize-lock]")
    expect(lock_btn).to_have_attribute("aria-pressed", "true")

    # Locked aspect ratio: setting width=160 updates height=100 and halves relative preview
    w_input = page.locator("[data-resize-width]")
    h_input = page.locator("[data-resize-height]")
    w_input.fill("160")
    w_input.press("Tab")
    expect(h_input).to_have_value("100")
    expect(scale_summary).to_contain_text("50%")
    orig_box_50 = orig_frame.bounding_box()
    img_box_50 = preview_img.bounding_box()
    assert orig_box_50 is not None and img_box_50 is not None
    assert 0.48 <= (img_box_50["width"] / orig_box_50["width"]) <= 0.52
    assert 0.48 <= (img_box_50["height"] / orig_box_50["height"]) <= 0.52

    # Unlock aspect ratio: stretched 150x180 reflects in legend and visual shape
    lock_btn.click()
    expect(lock_btn).to_have_attribute("aria-pressed", "false")
    w_input.fill("150")
    w_input.press("Tab")
    h_input.fill("180")
    h_input.press("Tab")
    expect(page.locator("[data-resize-dims-readout]")).to_have_text("320 × 200 → 150 × 180")
    expect(scale_summary).to_contain_text("stretched")
    orig_box_stretch = orig_frame.bounding_box()
    img_box_stretch = preview_img.bounding_box()
    assert orig_box_stretch is not None and img_box_stretch is not None
    assert orig_box_stretch["width"] > orig_box_stretch["height"]
    assert img_box_stretch["height"] > img_box_stretch["width"]

    # Percentage mode presets: 150% enlarges relative preview above original frame + shows upscaling warning
    page.locator('[data-segment-value="percent"]').click()
    page.locator('[data-resize-preset="150"]').click()
    expect(page.locator('[data-inline-alert="warning"]')).to_be_visible()
    orig_box_150 = orig_frame.bounding_box()
    img_box_150 = preview_img.bounding_box()
    assert orig_box_150 is not None and img_box_150 is not None
    assert 1.45 <= (img_box_150["width"] / orig_box_150["width"]) <= 1.55
    assert 1.45 <= (img_box_150["height"] / orig_box_150["height"]) <= 1.55

    # Pixel ceiling > 50 MP on desktop triggers blocking alert and disables submit
    page.locator('[data-segment-value="pixels"]').click()
    w_input.fill("5000")
    w_input.press("Tab")
    h_input.fill("5000")
    h_input.press("Tab")
    expect(page.locator("[data-resize-submit]")).to_be_enabled()
    w_input.fill("8000")
    w_input.press("Tab")
    h_input.fill("8000")
    h_input.press("Tab")
    expect(page.locator('[data-inline-alert="error"]')).to_be_visible()
    expect(page.locator("[data-resize-submit]")).to_be_disabled()

    # Revert -> choose 50% (160x100) and run resize
    page.locator("[data-history-revert]").click()
    page.locator('[data-segment-value="percent"]').click()
    page.locator('[data-resize-preset="50"]').click()
    expect(page.locator("[data-resize-dims-readout]")).to_have_text("320 × 200 → 160 × 100")

    page.locator("[data-resize-submit]").click()
    expect(page.locator("[data-resize-result]")).to_be_visible()

    dims = page.locator("[data-resize-preview-img]").evaluate(
        "img => ({ w: img.naturalWidth, h: img.naturalHeight })"
    )
    assert dims == {"w": 160, "h": 100}, f"Unexpected resized dims: {dims}"

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    download = dl_info.value
    assert download.suggested_filename.endswith("-160x100.png"), download.suggested_filename
    out_path = tmp_dir / download.suggested_filename
    download.save_as(str(out_path))
    assert out_path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"

    context.close()


def verify_convert_image(browser: Browser, errors: list[str], tmp_dir: Path) -> None:
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, accept_downloads=True
    )
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/convert-image", wait_until="networkidle")

    # 1. Corrupt file error boundary
    page.locator('[data-tool-file-input]').set_input_files(str(CORRUPT_JPG))
    expect(page.locator('[data-inline-alert="error"]')).to_be_visible()

    # 2. Transparent PNG -> JPEG bg control visible; hidden for PNG & WebP; 2D-only mode
    page.locator('[data-tool-file-input]').set_input_files(str(TRANSPARENT_PNG))
    expect(page.locator("[data-operation-animation]")).to_be_hidden()
    assert page.locator("[data-operation-stage-3d] canvas").count() == 0
    bg_hex = page.locator('[aria-label="Background hex color"]')
    expect(bg_hex).to_be_visible()

    page.locator('[data-segment-value="image/png"]').click()
    expect(bg_hex).to_be_hidden()
    expect(page.locator('[data-inline-alert="info"]:not([data-convert-passthrough-note])')).to_be_visible()

    page.locator('[data-segment-value="image/webp"]').click()
    expect(bg_hex).to_be_hidden()
    page.locator("[data-convert-submit]").click()
    expect(page.locator("[data-convert-result]")).to_be_visible()

    with page.expect_download() as webp_dl_info:
        page.locator("[data-result-download]").click()
    webp_dl = webp_dl_info.value
    assert webp_dl.suggested_filename.endswith(".webp"), webp_dl.suggested_filename
    webp_path = tmp_dir / webp_dl.suggested_filename
    webp_dl.save_as(str(webp_path))
    webp_bytes = webp_path.read_bytes()
    assert webp_bytes[:4] == b"RIFF" and webp_bytes[8:12] == b"WEBP"

    # Edit again -> JPEG with #FF0000 background compositing
    page.locator("[data-result-edit-again]").click()
    page.locator('[data-segment-value="image/jpeg"]').click()
    expect(bg_hex).to_be_visible()
    bg_hex.fill("#FF0000")
    bg_hex.press("Tab")
    page.locator("[data-convert-submit]").click()
    expect(page.locator("[data-convert-result]")).to_be_visible()

    corner_rgba = page.locator("[data-convert-preview-img]").evaluate(
        """(img) => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          return Array.from(ctx.getImageData(2, 2, 1, 1).data);
        }"""
    )
    assert corner_rgba[0] > 235 and corner_rgba[1] < 25 and corner_rgba[2] < 25, (
        f"Expected #FF0000 composited corner pixel, got {corner_rgba}"
    )

    with page.expect_download() as jpg_dl_info:
        page.locator("[data-result-download]").click()
    jpg_dl = jpg_dl_info.value
    assert jpg_dl.suggested_filename.endswith(".jpg"), jpg_dl.suggested_filename
    jpg_path = tmp_dir / jpg_dl.suggested_filename
    jpg_dl.save_as(str(jpg_path))
    assert jpg_path.read_bytes()[:2] == b"\xff\xd8"

    # 3. Start over dialog -> Escape cancels; "Convert new file" resets to empty dropzone
    page.locator("[data-result-start-over]").click()
    start_dialog = page.locator("[data-start-over-dialog]")
    expect(start_dialog).to_be_visible()
    expect(page.locator("[data-start-over-new-file]")).to_have_text("Convert new file")
    expect(page.locator("[data-start-over-home]")).to_have_text("Go to home screen")
    page.keyboard.press("Escape")
    expect(start_dialog).to_be_hidden()
    expect(page.locator("[data-convert-result]")).to_be_visible()

    page.locator("[data-result-start-over]").click()
    page.locator("[data-start-over-new-file]").click()
    page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    page.locator('[data-segment-value="image/jpeg"]').click()
    expect(page.locator('[aria-label="Background hex color"]')).to_be_hidden()

    # JPEG -> JPEG passthrough keeps original scan bytes, strips GPS/XMP/COM/trailing, stays upright
    dirty_jpg = tmp_dir / "dirty-exif6.jpg"
    raw = page.evaluate(
        """() => {
          const c = document.createElement('canvas');
          c.width = 120; c.height = 80;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#FF0000'; ctx.fillRect(0, 0, 60, 40);
          ctx.fillStyle = '#00FF00'; ctx.fillRect(60, 0, 60, 40);
          ctx.fillStyle = '#0000FF'; ctx.fillRect(0, 40, 60, 40);
          ctx.fillStyle = '#FFFF00'; ctx.fillRect(60, 40, 60, 40);
          const bin = atob(c.toDataURL('image/jpeg', 0.95).split(',')[1]);
          return Array.from(bin, (ch) => ch.charCodeAt(0));
        }"""
    )
    base = bytes(raw)
    def mk_seg(marker: int, payload: bytes) -> bytes:
        n = len(payload) + 2
        return bytes([0xFF, marker, (n >> 8) & 0xFF, n & 0xFF]) + payload
    exif_gps = (
        b"Exif\x00\x00II*\x00\x08\x00\x00\x00\x02\x00"
        b"\x12\x01\x03\x00\x01\x00\x00\x00\x06\x00\x00\x00"
        b"\x25\x88\x04\x00\x01\x00\x00\x00\x26\x00\x00\x00"
        b"\x00\x00\x00\x00GPS-SECRET-30N"
    )
    dirty_jpg.write_bytes(
        base[:2]
        + mk_seg(0xE1, exif_gps)
        + mk_seg(0xE1, b"http://ns.adobe.com/xap/1.0/\x00XMP-SECRET")
        + mk_seg(0xFE, b"COM-SECRET")
        + base[2:]
        + b"TRAILING-SECRET"
    )
    sos_idx = base.index(b"\xff\xda")
    expected_scan = base[sos_idx:-2]

    page.goto(f"{BASE_URL}/convert-image", wait_until="networkidle")
    page.locator('[data-tool-file-input]').set_input_files(str(dirty_jpg))
    page.locator('[data-segment-value="image/jpeg"]').click()
    expect(page.locator("[data-convert-passthrough-note]")).to_be_visible()
    expect(page.locator('[aria-label="Quality percentage"]')).to_have_value("95")
    page.locator("[data-convert-submit]").click()
    expect(page.locator("[data-convert-result]")).to_be_visible()
    with page.expect_download() as passthrough_dl:
        page.locator("[data-result-download]").click()
    out_jpg = tmp_dir / "passthrough.jpg"
    passthrough_dl.value.save_as(str(out_jpg))
    out_bytes = out_jpg.read_bytes()
    assert expected_scan in out_bytes, "Expected exact JPEG entropy scan bytes preserved"
    for secret in (b"GPS-SECRET", b"XMP-SECRET", b"COM-SECRET", b"TRAILING-SECRET"):
        assert secret not in out_bytes, f"Leaked {secret!r}"
    upright_dims = page.locator("[data-convert-preview-img]").evaluate(
        "img => ({ w: img.naturalWidth, h: img.naturalHeight })"
    )
    assert upright_dims == {"w": 80, "h": 120}, f"Expected upright 80x120, got {upright_dims}"

    context.close()


def verify_mobile_oversized_resize_and_crop(
    browser: Browser, errors: list[str], tmp_dir: Path
) -> None:
    import struct
    import zlib

    # Create a tiny valid 5000x4000 (20 MP) solid RGB PNG so it exceeds mobile 16.7 MP output limit
    w, h = 5000, 4000
    raw_row = b"\x00" + (b"\x40\x80\xc0" * w)
    compressor = zlib.compressobj(level=1)
    idat = b"".join(compressor.compress(raw_row) for _ in range(h)) + compressor.flush()
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    large_png = tmp_dir / "large-20mp.png"
    large_png.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", idat)
        + chunk(b"IEND", b"")
    )

    m_ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        accept_downloads=True,
    )
    page = m_ctx.new_page()
    attach_guards(page, errors)

    # Resize Image: 20 MP source opens cleanly on mobile, blocked until resized below 16.7 MP
    page.goto(f"{BASE_URL}/resize-image", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(large_png))
    expect(page.locator("[data-resize-dims-readout]")).to_have_text("5000 × 4000 → 5000 × 4000")
    expect(page.locator('[data-resize-feedback] [data-inline-alert="error"]')).to_contain_text("16.7 MP")
    expect(page.locator("[data-resize-submit]")).to_be_disabled()
    page.locator('[data-segment-value="percent"]').click()
    page.locator('[data-resize-preset="50"]').click()
    expect(page.locator("[data-resize-dims-readout]")).to_have_text("5000 × 4000 → 2500 × 2000")
    expect(page.locator("[data-resize-submit]")).to_be_enabled()
    page.locator("[data-resize-submit]").click()
    expect(page.locator("[data-resize-result]")).to_be_visible()
    expect(page.locator("[data-result-dimensions]")).to_contain_text("2500 × 2000")

    # Crop Image: 20 MP source opens cleanly on mobile, blocked until cropped below 16.7 MP
    page.goto(f"{BASE_URL}/crop-image", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(large_png))
    expect(page.locator("[data-crop-dims-readout]")).to_have_text("5000 × 4000")
    expect(page.locator('[data-crop-feedback] [data-inline-alert="error"]')).to_contain_text("16.7 MP")
    expect(page.locator("[data-crop-submit]")).to_be_disabled()
    page.locator('[data-crop-input="width"]').fill("2000")
    page.locator('[data-crop-input="width"]').press("Tab")
    page.locator('[data-crop-input="height"]').fill("2000")
    page.locator('[data-crop-input="height"]').press("Tab")
    expect(page.locator("[data-crop-submit]")).to_be_enabled()
    page.locator("[data-crop-submit]").click()
    expect(page.locator("[data-crop-result]")).to_be_visible()
    expect(page.locator("[data-result-dimensions]")).to_contain_text("2000 × 2000")

    m_ctx.close()


def verify_compress_image(browser: Browser, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_guards(page, errors)

    page.goto(f"{BASE_URL}/compress-image", wait_until="networkidle")

    # Transparent PNG shows JPEG bg picker, WebP hides it
    page.locator('[data-tool-file-input]').set_input_files(str(TRANSPARENT_PNG))
    bg_hex = page.locator('[aria-label="Background hex color"]')
    expect(bg_hex).to_be_visible()
    page.locator('[data-segment-value="image/webp"]').click()
    expect(bg_hex).to_be_hidden()
    page.locator('[data-segment-value="image/jpeg"]').click()
    expect(bg_hex).to_be_visible()

    page.locator("[data-compress-submit]").click()
    expect(page.locator("[data-compress-result]")).to_be_visible()
    expect(page.locator('[data-handoff-tool="crop-image"]')).to_be_visible()
    expect(page.locator('[data-handoff-tool="resize-image"]')).to_be_visible()
    expect(page.locator('[data-handoff-tool="convert-image"]')).to_be_visible()
    assert page.locator('[data-handoff-tool="compress-image"]').count() == 0

    # Opaque image keeps JPEG bg picker hidden, then "Go to home screen" from Start over popup
    page.locator("[data-result-start-over]").click()
    expect(page.locator("[data-start-over-new-file]")).to_have_text("Compress new file")
    page.locator("[data-start-over-new-file]").click()
    page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    page.locator('[data-segment-value="image/jpeg"]').click()
    expect(page.locator('[aria-label="Background hex color"]')).to_be_hidden()
    page.locator("[data-compress-submit]").click()
    expect(page.locator("[data-compress-result]")).to_be_visible()
    page.locator("[data-result-start-over]").click()
    page.locator("[data-start-over-home]").click()
    page.wait_for_url(f"{BASE_URL}/")

    context.close()

    # Compact laptop viewport (912x590): result Download CTA and preview stay above the fold
    compact_ctx = browser.new_context(viewport={"width": 912, "height": 590})
    compact_page = compact_ctx.new_page()
    attach_guards(compact_page, errors)

    compact_page.goto(f"{BASE_URL}/compress-image", wait_until="networkidle")
    compact_page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    compact_page.locator("[data-compress-submit]").click()
    expect(compact_page.locator("[data-compress-result]")).to_be_visible()
    expect(compact_page.locator("[data-operation-stage-3d]")).to_be_hidden()

    dl_box = compact_page.locator("[data-result-download]").bounding_box()
    assert dl_box is not None, "Expected visible bounding box for [data-result-download]"
    assert dl_box["y"] >= 0 and dl_box["y"] + dl_box["height"] <= 590, (
        f"Download button below fold at 912x590: {dl_box}"
    )

    preview_box = compact_page.locator("[data-compress-preview-img]").bounding_box()
    assert preview_box is not None, "Expected visible bounding box for [data-compress-preview-img]"
    assert preview_box["y"] >= 0 and preview_box["y"] + preview_box["height"] <= 590, (
        f"Preview image below fold at 912x590: {preview_box}"
    )

    stage_toggle = compact_page.locator("[data-operation-stage-toggle]")
    if stage_toggle.is_visible():
        expect(stage_toggle).to_have_text("Show 3D stage")
        stage_toggle.click()
        expect(stage_toggle).to_have_text("Hide 3D stage")
        expect(compact_page.locator("[data-operation-stage-3d]")).to_be_visible()
        stage_toggle.click()
        expect(stage_toggle).to_have_text("Show 3D stage")
        expect(compact_page.locator("[data-operation-stage-3d]")).to_be_hidden()
        compact_page.locator("[data-result-edit-again]").click()
        expect(compact_page.locator("[data-operation-stage-3d]")).to_be_visible()
        expect(stage_toggle).to_be_hidden()

    compact_ctx.close()

    # Mobile viewport (375x812): result card moves above preview and Download CTA is in view
    mobile_ctx = browser.new_context(viewport={"width": 375, "height": 812})
    mobile_page = mobile_ctx.new_page()
    attach_guards(mobile_page, errors)

    mobile_page.goto(f"{BASE_URL}/compress-image", wait_until="networkidle")
    mobile_page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    mobile_page.locator("[data-compress-submit]").click()
    expect(mobile_page.locator("[data-compress-result]")).to_be_visible()
    assert_no_horizontal_overflow(mobile_page, "/compress-image mobile result")

    m_result_box = mobile_page.locator("[data-compress-result]").bounding_box()
    m_preview_box = mobile_page.locator("[data-compress-preview-img]").bounding_box()
    m_dl_box = mobile_page.locator("[data-result-download]").bounding_box()
    assert m_result_box is not None and m_preview_box is not None and m_dl_box is not None
    assert m_result_box["y"] < m_preview_box["y"], (
        f"Expected result panel above preview on mobile: result={m_result_box}, preview={m_preview_box}"
    )
    assert m_dl_box["y"] >= 0 and m_dl_box["y"] + m_dl_box["height"] <= 812, (
        f"Download button out of view on mobile 375x812: {m_dl_box}"
    )

    mobile_ctx.close()


def verify_responsive_theme_and_reduced_motion(
    browser: Browser, errors: list[str]
) -> None:
    # Responsive widths in light & dark themes
    for width, height in ((375, 812), (768, 1024), (1280, 800)):
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        attach_guards(page, errors)

        dropzone_borders: dict[str, str] = {}
        for route in ("/", "/crop-image", "/resize-image", "/convert-image", "/compress-image"):
            page.goto(f"{BASE_URL}{route}", wait_until="networkidle")
            assert_no_horizontal_overflow(page, route)
            if route != "/" and width == 1280:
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
                f"Inconsistent image tool dropzone border colors: {dropzone_borders}"
            )

        # Toggle theme dark -> light on /crop-image
        page.goto(f"{BASE_URL}/crop-image", wait_until="networkidle")
        page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
        assert_no_horizontal_overflow(page, "/crop-image working")

        page.locator('[aria-label="Dark theme"]').click()
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        page.locator('[aria-label="Light theme"]').click()
        expect(page.locator("html")).to_have_attribute("data-theme", "light")

        context.close()

    # Reduced motion skips 3D canvas on /compress-image while keeping 2D operation functional
    rm_context = browser.new_context(
        viewport={"width": 1280, "height": 800}, reduced_motion="reduce"
    )
    rm_page = rm_context.new_page()
    attach_guards(rm_page, errors)

    rm_page.goto(f"{BASE_URL}/compress-image", wait_until="networkidle")
    rm_page.locator('[data-tool-file-input]').set_input_files(str(LANDSCAPE_PNG))
    expect(rm_page.locator("[data-operation-stage-3d]")).to_be_hidden()
    assert rm_page.locator("[data-operation-stage-3d] canvas").count() == 0
    rm_page.locator("[data-compress-submit]").click()
    expect(rm_page.locator("[data-compress-result]")).to_be_visible()

    rm_context.close()


def main() -> None:
    import tempfile

    errors: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            try:
                verify_homepage_and_handoff(browser, errors)
                verify_crop_image(browser, errors, tmp_dir)
                verify_resize_image(browser, errors, tmp_dir)
                verify_convert_image(browser, errors, tmp_dir)
                verify_mobile_oversized_resize_and_crop(browser, errors, tmp_dir)
                verify_compress_image(browser, errors)
                verify_responsive_theme_and_reduced_motion(browser, errors)
            finally:
                browser.close()

    assert not errors, "Browser errors detected:\n" + "\n".join(errors)
    print("All Phase 2 image tools E2E acceptance tests passed.")


if __name__ == "__main__":
    main()
