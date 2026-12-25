from __future__ import annotations

import functools
import http.server
import json
import os
import re
import socketserver
import subprocess
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Browser, ConsoleMessage, Page, Request, expect, sync_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
DIST_DIR = ROOT_DIR / "dist"
HEADERS_FILE = ROOT_DIR / "public" / "_headers"
FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"

MD_NOTES = FIXTURES / "sample-notes.md"
MD_XSS = FIXTURES / "sample-xss.md"
MD_FEATURES = FIXTURES / "sample-pdf-features.md"
MD_MERMAID = FIXTURES / "sample-mermaid.md"
HTML_SAMPLE = FIXTURES / "sample-page.html"
LANDSCAPE_PNG = FIXTURES / "sample-landscape.png"


def parse_cloudflare_headers(path: Path) -> list[tuple[str, dict[str, str]]]:
    rules: list[tuple[str, dict[str, str]]] = []
    current_pattern: str | None = None
    current_headers: dict[str, str] = {}

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.rstrip()
        if not line.strip() or line.strip().startswith("#"):
            continue
        if not raw_line.startswith((" ", "\t")):
            if current_pattern is not None:
                rules.append((current_pattern, current_headers))
            current_pattern = line.strip()
            current_headers = {}
        elif current_pattern is not None and ":" in line:
            key, val = line.split(":", 1)
            current_headers[key.strip()] = val.strip()

    if current_pattern is not None:
        rules.append((current_pattern, current_headers))
    return rules


def headers_for_path(req_path: str, rules: list[tuple[str, dict[str, str]]]) -> dict[str, str]:
    merged: dict[str, str] = {}
    for pattern, header_map in rules:
        if pattern == "/*":
            merged.update(header_map)
        elif pattern.endswith("*"):
            prefix = pattern[:-1]
            if req_path.startswith(prefix):
                merged.update(header_map)
        elif req_path == pattern:
            merged.update(header_map)
    return merged


class StaticPagesHandler(http.server.SimpleHTTPRequestHandler):
    header_rules: list[tuple[str, dict[str, str]]] = []
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "application/javascript",
        ".js": "application/javascript",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
        ".json": "application/json",
    }

    def translate_path(self, path: str) -> str:
        clean = urlparse(path).path
        candidate = super().translate_path(clean)
        cand_path = Path(candidate)
        if cand_path.is_file():
            return str(cand_path)
        if clean != "/" and not clean.endswith("/"):
            html_cand = DIST_DIR / f"{clean.lstrip('/')}.html"
            if html_cand.is_file():
                return str(html_cand)
        return candidate

    def end_headers(self) -> None:
        req_path = urlparse(self.path).path
        for key, value in headers_for_path(req_path, self.header_rules).items():
            self.send_header(key, value)
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:
        pass


class ThreadedTCPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True

    def handle_error(self, request: object, client_address: object) -> None:
        pass


def start_dist_server() -> tuple[ThreadedTCPServer, str]:
    StaticPagesHandler.header_rules = parse_cloudflare_headers(HEADERS_FILE)
    handler = functools.partial(StaticPagesHandler, directory=str(DIST_DIR))
    server = ThreadedTCPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address
    return server, f"http://{host}:{port}"


def attach_security_and_error_guards(
    page: Page,
    errors: list[str],
    allow_xss_parser_csp: list[bool] | None = None,
) -> list[bool]:
    allow_flag = allow_xss_parser_csp if allow_xss_parser_csp is not None else [False]
    page.add_init_script(
        """(() => {
          window.__cspViolations = [];
          document.addEventListener('securitypolicyviolation', (e) => {
            window.__cspViolations.push({
              directive: e.violatedDirective,
              blockedURI: e.blockedURI,
              sourceFile: e.sourceFile || '',
            });
          });
          window.__blobStats = { created: 0, revoked: 0 };
          const origCreate = URL.createObjectURL.bind(URL);
          const origRevoke = URL.revokeObjectURL.bind(URL);
          URL.createObjectURL = (...args) => {
            window.__blobStats.created += 1;
            return origCreate(...args);
          };
          URL.revokeObjectURL = (url) => {
            window.__blobStats.revoked += 1;
            return origRevoke(url);
          };
        })()"""
    )

    def on_pageerror(exc: Exception) -> None:
        errors.append(f"pageerror on {page.url}: {exc}")

    def on_console(msg: ConsoleMessage) -> None:
        if msg.type != "error":
            return
        if (
            allow_flag[0]
            and "Executing inline event handler violates the following Content Security Policy directive 'script-src 'self''"
            in msg.text
        ):
            return
        errors.append(f"console.error on {page.url}: {msg.text}")

    def on_request(req: Request) -> None:
        parsed = urlparse(req.url)
        if parsed.scheme in ("blob", "data"):
            return
        if parsed.hostname not in ("127.0.0.1", "localhost"):
            errors.append(f"Unexpected external request on {page.url}: {req.url}")

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)
    page.on("request", on_request)
    return allow_flag


def assert_clean_security_state(
    page: Page, errors: list[str], allow_purify_inline_attr: bool = False
) -> None:
    xss_marker = page.evaluate("() => window.__xss")
    assert xss_marker is None, f"XSS executed on {page.url}: window.__xss={xss_marker}"
    violations = page.evaluate(
        """() => {
          const list = window.__cspViolations || [];
          window.__cspViolations = [];
          return list;
        }"""
    )
    unexpected = [
        v
        for v in violations
        if not (
            allow_purify_inline_attr
            and v.get("directive") == "script-src-attr"
            and v.get("blockedURI") == "inline"
            and "purify.es" in v.get("sourceFile", "")
        )
    ]
    if unexpected:
        errors.append(f"CSP violations on {page.url}: {unexpected}")


def assert_no_horizontal_overflow(page: Page, label: str) -> None:
    overflow = page.evaluate(
        "() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })"
    )
    assert overflow["sw"] <= overflow["cw"], f"Overflow on {label}: {overflow}"


def verify_homepage_handoff(browser: Browser, base_url: str, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    allow_csp_attr = attach_security_and_error_guards(page, errors)

    # Drop .md on homepage and hand off to /markdown-to-pdf (clean input: zero CSP notices permitted)
    page.goto(f"{base_url}/", wait_until="networkidle")
    assert page.locator('[data-category-section="markdown"] a').count() == 4
    page.locator('[data-homepage-dropzone] input[type="file"]').set_input_files(str(MD_NOTES))
    expect(page.locator('[data-homepage-dropzone] a[href="/markdown-to-pdf"]')).to_be_visible()
    expect(page.locator('[data-homepage-dropzone] a[href="/markdown-to-html"]')).to_be_visible()
    expect(page.locator('[data-homepage-dropzone] a[href="/markdown-editor"]')).to_be_visible()

    page.locator('[data-homepage-dropzone] a[href="/markdown-to-pdf"]').click()
    page.wait_for_url("**/markdown-to-pdf*")
    expect(page.locator("[data-md-pdf-preview]")).to_be_visible()
    expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
    expect(page.locator('[data-pdf-preview-page="1"]')).to_contain_text("Page 1 of")
    assert_clean_security_state(page, errors)

    # Drop adversarial HTML fixture (.html) on homepage and hand off to /html-to-markdown
    page.goto(f"{base_url}/", wait_until="networkidle")
    page.locator('[data-homepage-dropzone] input[type="file"]').set_input_files(str(HTML_SAMPLE))
    expect(page.locator('[data-homepage-dropzone] a[href="/html-to-markdown"]')).to_be_visible()
    allow_csp_attr[0] = True
    page.locator('[data-homepage-dropzone] a[href="/html-to-markdown"]').click()
    page.wait_for_url("**/html-to-markdown*")
    expect(page.locator("[data-html-md-output-code]")).to_contain_text("# Project Overview")
    page.locator('[data-segment-value="preview"]').click()
    expect(page.locator("[data-html-md-preview]")).to_be_visible()
    expect(page.locator("[data-html-md-preview]")).to_contain_text("Project Overview")
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    context.close()


def verify_markdown_to_pdf(browser: Browser, base_url: str, errors: list[str]) -> None:
    # Issue 71 regression: Mermaid diagrams must rasterize their colored theme CSS variables (not black boxes)
    mermaid_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    mermaid_page = mermaid_ctx.new_page()
    attach_security_and_error_guards(mermaid_page, errors)
    mermaid_page.goto(f"{base_url}/markdown-to-pdf", wait_until="networkidle")
    mermaid_page.locator("[data-tool-file-input]").set_input_files(str(MD_MERMAID))
    expect(mermaid_page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
    expect(mermaid_page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
    mermaid_colorful = mermaid_page.evaluate(
        """() => {
          const c = document.querySelector('[data-pdf-preview-page="1"] canvas');
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let colored = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 128) continue;
            const mx = Math.max(d[i], d[i + 1], d[i + 2]);
            const mn = Math.min(d[i], d[i + 1], d[i + 2]);
            if (mx - mn > 25) colored += 1;
          }
          return colored;
        }"""
    )
    assert mermaid_colorful > 500, f"Expected colored Mermaid diagram pixels in preview, got {mermaid_colorful}"
    assert_clean_security_state(mermaid_page, errors)
    mermaid_ctx.close()

    context = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    page = context.new_page()
    allow_csp_attr = attach_security_and_error_guards(page, errors)

    page.goto(f"{base_url}/markdown-to-pdf", wait_until="networkidle")
    expect(page.locator("[data-markdown-paste-trigger]")).to_be_visible()

    # Upload XSS fixture first: must neutralize scripts, block external images, and render paginated PDF safely
    allow_csp_attr[0] = True
    page.locator("[data-tool-file-input]").set_input_files(str(MD_XSS))
    preview = page.locator("[data-md-pdf-preview]")
    expect(preview).to_be_visible()
    expect(preview.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
    expect(preview.locator('[data-inline-alert="warning"]')).to_be_visible()
    dom_audit = page.evaluate(
        """() => {
          const root = document.querySelector('[data-md-pdf-preview]');
          return {
            scripts: root.querySelectorAll('script,iframe,form,style,[data-pdf-preview-page] svg').length,
            imgs: root.querySelectorAll('img').length,
            badLinks: Array.from(root.querySelectorAll('a')).filter(a => a.hasAttribute('href')).length,
          };
        }"""
    )
    assert dom_audit["scripts"] == 0, f"Forbidden tags leaked in preview: {dom_audit}"
    assert dom_audit["imgs"] == 0, f"External img leaked in preview: {dom_audit}"
    assert dom_audit["badLinks"] == 0, f"Unsafe href survived in preview: {dom_audit}"
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    # Convert XSS payload to PDF (skips external image cleanly without crashing)
    page.locator("[data-md-pdf-submit]").click()
    expect(page.locator("[data-md-pdf-result]")).to_be_visible()
    expect(page.locator('[data-md-pdf-result] [data-inline-alert="warning"]')).to_be_visible()
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    # Reset cleanly via Start over dialog and verify live paginated preview + background + filename (clean input)
    allow_csp_attr[0] = False
    page.locator("[data-result-start-over]").click()
    page.locator("[data-start-over-new-file]").click()
    expect(page.locator("[data-tool-dropzone]")).to_be_visible()

    # Issue 71: local images, Mermaid rendering, clickable links, and box-drawing trees
    page.locator("[data-tool-file-input]").set_input_files(str(MD_FEATURES))
    expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
    expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
    expect(page.locator("[data-md-pdf-local-images-list]")).to_be_empty()
    expect(page.locator("text=No local images added.")).to_be_visible()
    expect(page.locator("[data-md-pdf-local-images-clear]")).to_be_hidden()
    page.locator("[data-md-pdf-local-images-input]").set_input_files(str(LANDSCAPE_PNG))
    expect(page.locator("[data-md-pdf-local-images-list]")).to_contain_text("sample-landscape.png")
    expect(page.locator("[data-md-pdf-local-images-clear]")).to_be_visible()
    expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
    preview_alerts = page.locator('[data-md-pdf-preview] [data-inline-alert="warning"]')
    if preview_alerts.count() > 0:
        preview_warning_text = preview_alerts.first.inner_text()
        assert "Mermaid diagrams that couldn't be rendered" not in preview_warning_text, preview_warning_text
        assert "Local images that couldn't be matched" not in preview_warning_text, preview_warning_text
        assert "External image links were replaced" not in preview_warning_text, preview_warning_text

    page.locator("[data-md-pdf-submit]").click()
    expect(page.locator("[data-md-pdf-result]")).to_be_visible()
    result_alert = page.locator('[data-md-pdf-result] [data-inline-alert="warning"]')
    if result_alert.count() > 0:
        result_warning_text = result_alert.inner_text()
        assert "Mermaid diagrams that couldn't be rendered" not in result_warning_text, result_warning_text
        assert "Local images that couldn't be matched" not in result_warning_text, result_warning_text

    with page.expect_download() as features_dl_info:
        page.locator("[data-result-download]").click()
    features_dl = features_dl_info.value
    with tempfile.TemporaryDirectory() as tmpdir:
        feature_pdf = Path(tmpdir) / features_dl.suggested_filename
        features_dl.save_as(str(feature_pdf))
        probe_script = """
import { PDFDocument, PDFArray, PDFDict, PDFName, PDFRef, PDFString } from 'pdf-lib';
import fs from 'node:fs';
const bytes = new Uint8Array(fs.readFileSync(process.argv[1]));
const doc = await PDFDocument.load(bytes, { updateMetadata: false });
let uriLinks = [];
let internalLinks = 0;
let imageObjects = 0;
for (const page of doc.getPages()) {
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (annots instanceof PDFArray) {
    for (let i = 0; i < annots.size(); i += 1) {
      const annot = doc.context.lookup(annots.get(i), PDFDict);
      const actionObj = annot.get(PDFName.of('A'));
      if (actionObj) {
        const action = doc.context.lookup(actionObj, PDFDict);
        const uri = action.get(PDFName.of('URI'));
        if (uri) uriLinks.push(doc.context.lookup(uri, PDFString).decodeText());
      } else if (annot.get(PDFName.of('Dest'))) {
        internalLinks += 1;
      }
    }
  }
  const resources = page.node.Resources();
  const xObj = resources?.get(PDFName.of('XObject'));
  if (xObj) {
    const dict = doc.context.lookup(xObj, PDFDict);
    for (const key of dict.keys()) {
      const obj = doc.context.lookup(dict.get(key));
      if (obj && obj.constructor.name === 'PDFRawStream') {
        const subtype = obj.dict?.get(PDFName.of('Subtype'));
        if (subtype && doc.context.lookup(subtype, PDFName).decodeText() === 'Image') {
          imageObjects += 1;
        }
      }
    }
  }
}
console.log(JSON.stringify({ uriLinks, internalLinks, imageObjects }));
"""
        probe = subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                probe_script,
                str(feature_pdf),
            ],
            cwd=str(ROOT_DIR),
            check=True,
            capture_output=True,
            text=True,
        )
        probe_data = json.loads(probe.stdout.strip())
        assert "https://example.com/docs" in probe_data["uriLinks"], probe_data
        assert probe_data["internalLinks"] >= 1, probe_data
        assert probe_data["imageObjects"] >= 3, probe_data
    page.wait_for_timeout(1200)
    blob_stats = page.evaluate("() => window.__blobStats")
    assert blob_stats["created"] >= 1 and blob_stats["revoked"] >= blob_stats["created"], blob_stats
    assert_clean_security_state(page, errors)

    page.locator("[data-result-start-over]").click()
    page.locator("[data-start-over-new-file]").click()
    expect(page.locator("[data-tool-dropzone]")).to_be_visible()

    page.locator("[data-tool-file-input]").set_input_files(str(MD_NOTES))
    expect(page.locator("[data-md-pdf-source-name]")).to_have_text("sample-notes.md")
    expect(page.locator("[data-md-pdf-output-name]")).to_have_text("Output: sample-notes.pdf")
    expect(page.locator('[data-pdf-preview-page="1"]')).to_contain_text("A4 (595 × 842 pt)")
    a4_ratio = page.evaluate(
        """() => {
          const c = document.querySelector('[data-pdf-preview-page="1"] canvas');
          return c.height / c.width;
        }"""
    )

    # Issue 3: Switching Page size updates live paginated preview immediately
    page.locator('[data-segment-value="letter"]').click()
    expect(page.locator('[data-pdf-preview-page="1"]')).to_contain_text("Letter (612 × 792 pt)")
    expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
    letter_ratio = page.evaluate(
        """() => {
          const c = document.querySelector('[data-pdf-preview-page="1"] canvas');
          return c.height / c.width;
        }"""
    )
    assert letter_ratio < a4_ratio, f"Expected Letter aspect ratio ({letter_ratio}) < A4 ({a4_ratio})"

    # Issue 2: Selecting Dark page background updates rendered PDF canvas sheet pixels
    page.locator('[data-md-pdf-bg-preset="#1C1A17"]').click()
    expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
    expect(page.locator('[data-md-pdf-bg-preset="#1C1A17"]')).to_have_attribute("aria-pressed", "true")
    dark_px = page.evaluate(
        """() => {
          const c = document.querySelector('[data-pdf-preview-page="1"] canvas');
          const d = c.getContext('2d').getImageData(4, 4, 1, 1).data;
          return [d[0], d[1], d[2]];
        }"""
    )
    assert dark_px[0] < 45 and dark_px[1] < 45 and dark_px[2] < 55, f"Expected dark PDF sheet background pixel, got {dark_px}"

    # Issue 1 & 3: Switch to paste/multi-page text -> Margins/Text size visibly change page break count live
    page.locator('[data-segment-value="edit"]').click()
    long_md = "# Pagination Check\n\n" + "\n\n".join(
        f"Paragraph {i + 1}: Live paginated preview keeps page boundaries visible on screen."
        for i in range(28)
    )
    page.locator("[data-md-pdf-source]").fill(long_md)
    page.locator('[data-segment-value="compact"]').click()
    page.locator('[data-segment-value="narrow"]').click()
    expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
    compact_pages = page.locator("[data-pdf-preview-page]").count()

    page.locator('[data-segment-value="wide"]').click()
    page.locator('[data-segment-value="large"]').click()
    expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
    expect(page.locator('[data-pdf-preview-page="2"]')).to_be_visible()
    large_pages = page.locator("[data-pdf-preview-page]").count()
    assert large_pages > compact_pages, f"Expected larger text + wide margins ({large_pages}) > compact + narrow ({compact_pages})"

    # Issue 4: Output filename renames downloaded .pdf file cleanly
    filename_input = page.locator("[data-md-pdf-filename-input]")
    expect(filename_input).to_have_value("sample-notes")
    filename_input.fill("Quarterly Summary")
    expect(page.locator("[data-md-pdf-output-name]")).to_have_text("Output: Quarterly Summary.pdf")
    expect(page.locator("[data-md-pdf-source-name]")).to_have_text("sample-notes.md")
    page.locator("[data-md-pdf-submit]").click()
    expect(page.locator("[data-md-pdf-result]")).to_be_visible()

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    dl = dl_info.value
    assert dl.suggested_filename == "Quarterly Summary.pdf"
    with tempfile.TemporaryDirectory() as tmpdir:
        out_path = Path(tmpdir) / dl.suggested_filename
        dl.save_as(str(out_path))
        raw = out_path.read_bytes()
        assert raw.startswith(b"%PDF-"), "Expected valid PDF header"
        assert len(raw) > 1000

    page.wait_for_timeout(1200)
    blob_stats = page.evaluate("() => window.__blobStats")
    assert blob_stats["created"] >= 1 and blob_stats["revoked"] >= blob_stats["created"], blob_stats

    # Cross-tool handoff to Merge PDF
    page.locator('[data-handoff-tool="merge-pdf"]').click()
    page.wait_for_url("**/merge-pdf*")
    expect(page.locator("[data-file-list]")).to_be_visible()
    expect(page.locator("[data-file-list]")).to_contain_text("Quarterly Summary.pdf")
    assert_clean_security_state(page, errors)

    context.close()


def verify_markdown_to_html(browser: Browser, base_url: str, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    context.grant_permissions(["clipboard-read", "clipboard-write"])
    page = context.new_page()
    allow_csp_attr = attach_security_and_error_guards(page, errors)

    page.goto(f"{base_url}/markdown-to-html", wait_until="networkidle")
    page.locator("[data-markdown-paste-trigger]").click()
    textarea = page.locator("[data-md-html-source]")
    expect(textarea).to_be_visible()

    allow_csp_attr[0] = True
    textarea.fill(MD_XSS.read_text(encoding="utf-8"))

    page.locator("[data-md-html-submit]").click()
    expect(page.locator("[data-md-html-result]")).to_be_visible()
    code_text = page.locator("[data-md-html-output-code]").inner_text()
    assert code_text.startswith("<!doctype html>")
    assert "<script" not in code_text.lower()
    assert "onerror" not in code_text.lower()
    assert "javascript:" not in code_text.lower()
    assert "<iframe" not in code_text.lower()

    page.locator("[data-result-copy]").click()
    expect(page.locator("text=Copied HTML to clipboard")).to_be_visible()

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    dl = dl_info.value
    assert dl.suggested_filename.endswith(".html")

    # Test Fragment mode + Edit again
    page.locator("[data-result-edit-again]").click()
    page.locator('[data-segment-value="fragment"]').click()
    page.locator("[data-md-html-submit]").click()
    expect(page.locator("[data-md-html-result]")).to_be_visible()
    frag_text = page.locator("[data-md-html-output-code]").inner_text()
    assert "<!doctype html>" not in frag_text.lower()
    assert "Untrusted Input Test" in frag_text
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    # Handoff sanitized output to HTML to Markdown (clean output: zero CSP notices expected)
    allow_csp_attr[0] = False
    page.locator('[data-handoff-tool="html-to-markdown"]').click()
    page.wait_for_url("**/html-to-markdown*")
    expect(page.locator("[data-html-md-output-code]")).to_contain_text("Untrusted Input Test")
    page.locator('[data-segment-value="preview"]').click()
    expect(page.locator("[data-html-md-preview]")).to_be_visible()
    expect(page.locator("[data-html-md-preview]")).to_contain_text("Untrusted Input Test")
    assert_clean_security_state(page, errors)

    context.close()


def verify_markdown_editor(browser: Browser, base_url: str, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    page = context.new_page()
    allow_csp_attr = attach_security_and_error_guards(page, errors)

    page.goto(f"{base_url}/markdown-editor", wait_until="networkidle")
    textarea = page.locator("[data-md-editor-input]")
    preview = page.locator("[data-md-editor-preview]")
    expect(textarea).to_be_visible()
    expect(preview).to_be_visible()
    assert_clean_security_state(page, errors)

    # Keyboard rule: Tab inside Markdown textarea must advance focus out cleanly
    textarea.focus()
    page.keyboard.press("Tab")
    focused_tag = page.evaluate("() => document.activeElement?.tagName")
    assert focused_tag != "TEXTAREA", f"Tab trapped inside textarea! Focused: {focused_tag}"

    # Fill XSS Markdown -> sanitized preview & stats update without executing scripts or fetching external img
    allow_csp_attr[0] = True
    textarea.fill(MD_XSS.read_text(encoding="utf-8"))
    expect(preview).to_contain_text("Untrusted Input Test")
    expect(preview.locator(".md-blocked-img")).to_have_count(2)
    assert preview.locator("script,iframe,img,svg,form").count() == 0
    assert "words" in page.locator("[data-md-editor-stats]").inner_text()
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    # Clear triggers confirm dialog -> confirm clears text
    allow_csp_attr[0] = False
    page.locator("[data-md-editor-clear]").click()
    expect(page.locator("[data-confirm-dialog]")).to_be_visible()
    page.locator("[data-dialog-confirm]").click()
    assert textarea.input_value() == ""

    # Issue 72: un-fenced directory tree indentation stays preformatted instead of collapsing
    tree_md = "project/\n├── report.pdf\n└── code/\n    ├── index.php\n    └── style.css"
    textarea.fill(tree_md)
    expect(preview.locator("pre code")).to_contain_text("├── report.pdf")
    tree_rendered = preview.locator("pre code").inner_text()
    assert "└── code/\n    ├── index.php" in tree_rendered, tree_rendered
    assert preview.locator("p", has_text="├──").count() == 0

    # Toolbar inserts formatting cleanly & Export as PDF hands off (clean input)
    textarea.fill("Hello")
    textarea.focus()
    page.locator('[data-md-fmt="heading"]').click()
    assert textarea.input_value().startswith("## ")

    with page.expect_download() as dl_info:
        page.locator("[data-md-editor-download]").click()
    assert dl_info.value.suggested_filename == "notes.md"

    page.locator("[data-md-editor-to-pdf]").click()
    page.wait_for_url("**/markdown-to-pdf*")
    expect(page.locator("[data-md-pdf-preview]")).to_be_visible()
    expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
    assert_clean_security_state(page, errors)
    context.close()

    # Mobile responsive check (375px)
    m_ctx = browser.new_context(viewport={"width": 375, "height": 812})
    m_page = m_ctx.new_page()
    attach_security_and_error_guards(m_page, errors)
    m_page.goto(f"{base_url}/markdown-editor", wait_until="networkidle")
    assert_no_horizontal_overflow(m_page, "/markdown-editor mobile")
    m_page.locator('[data-segment-value="preview"]').click()
    expect(m_page.locator("[data-md-editor-preview]")).to_be_visible()
    assert_clean_security_state(m_page, errors)
    m_ctx.close()


def verify_html_to_markdown(browser: Browser, base_url: str, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    page = context.new_page()
    allow_csp_attr = attach_security_and_error_guards(page, errors)

    page.goto(f"{base_url}/html-to-markdown", wait_until="networkidle")

    # Wrong file type shows accessible role="alert"
    page.locator("[data-tool-file-input]").set_input_files(str(LANDSCAPE_PNG))
    expect(page.locator('[data-inline-alert="error"]')).to_be_visible()

    # Upload untrusted HTML sample -> opens in Split view with Live Markdown output immediately
    allow_csp_attr[0] = True
    page.locator("[data-tool-file-input]").set_input_files(str(HTML_SAMPLE))
    live_md = page.locator("[data-html-md-output-code]")
    expect(live_md).to_be_visible()
    expect(live_md).to_contain_text("# Project Overview")
    expect(live_md).to_contain_text("- First bullet")
    expect(live_md).to_contain_text("```ts")
    expect(live_md).to_contain_text("[Safe docs](https://example.com/docs)")

    # Layout: in Split working view, settings panel moves above the full-width editor mat
    panel = page.locator("[data-html-md-panel]")
    mat = page.locator("[data-html-md-mat]")
    source_area = page.locator("[data-html-md-source]")
    md_pre = live_md.locator("..")
    expect(panel).to_have_attribute("data-html-md-panel-position", "top")
    panel_box = panel.bounding_box()
    mat_box = mat.bounding_box()
    src_box = source_area.bounding_box()
    md_box = md_pre.bounding_box()
    assert panel_box and mat_box and src_box and md_box
    assert panel_box["y"] + panel_box["height"] <= mat_box["y"] + 2, (panel_box, mat_box)
    assert mat_box["width"] >= 1150, mat_box
    assert abs(src_box["y"] - md_box["y"]) < 8, (src_box, md_box)
    assert src_box["x"] + src_box["width"] <= md_box["x"] + 2, (src_box, md_box)
    assert src_box["width"] >= 540 and md_box["width"] >= 540, (src_box, md_box)
    pane_scroll = page.evaluate(
        """() => {
          const src = document.querySelector('[data-html-md-source]');
          const pre = document.querySelector('[data-html-md-output-code]')?.parentElement;
          return {
            srcOverflow: src.scrollWidth > src.clientWidth,
            mdOverflow: pre.scrollWidth > pre.clientWidth,
          };
        }"""
    )
    assert not pane_scroll["srcOverflow"] and not pane_scroll["mdOverflow"], pane_scroll
    assert_no_horizontal_overflow(page, "/html-to-markdown split 1280px")

    # Issue 5: Live formatting updates BEFORE clicking Convert to Markdown
    page.locator('[data-segment-value="setext"]').click()
    expect(live_md).to_contain_text("Project Overview\n================")

    page.locator('[data-segment-value="*"]').click()
    expect(live_md).to_contain_text("*   First bullet")

    page.locator('[data-segment-value="+"]').click()
    expect(live_md).to_contain_text("+   First bullet")
    expect(live_md).to_contain_text("+   Second bullet")

    page.locator('[data-segment-value="indented"]').click()
    expect(live_md).to_contain_text("    const x = 42;")

    page.locator("[data-html-md-preserve-links]").uncheck()
    expect(live_md).not_to_contain_text("https://example.com/docs")
    expect(live_md).to_contain_text("Safe docs")

    # Switching to Markdown tab moves settings panel back to right 320px sidebar
    page.locator('[data-segment-value="markdown"]').click()
    expect(panel).to_have_attribute("data-html-md-panel-position", "side")
    panel_side_box = panel.bounding_box()
    mat_side_box = mat.bounding_box()
    assert panel_side_box and mat_side_box
    assert panel_side_box["x"] >= mat_side_box["x"] + mat_side_box["width"] - 2, (
        panel_side_box,
        mat_side_box,
    )

    # Check HTML preview tab keeps panel in side position and sanitizes XSS cleanly
    page.locator('[data-segment-value="preview"]').click()
    expect(panel).to_have_attribute("data-html-md-panel-position", "side")
    preview = page.locator("[data-html-md-preview]")
    expect(preview).to_be_visible()
    expect(preview).to_contain_text("Project Overview")
    assert preview.locator("script,img[onerror]").count() == 0
    panel_preview_box = panel.bounding_box()
    mat_preview_box = mat.bounding_box()
    assert panel_preview_box and mat_preview_box
    assert panel_preview_box["x"] >= mat_preview_box["x"] + mat_preview_box["width"] - 2, (
        panel_preview_box,
        mat_preview_box,
    )
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    # Restore ATX + Fenced + links (auto-switches back to Split live preview with top bar) and convert
    page.locator('[data-segment-value="atx"]').click()
    expect(live_md).to_be_visible()
    expect(panel).to_have_attribute("data-html-md-panel-position", "top")
    page.locator('[data-segment-value="fenced"]').click()
    page.locator("[data-html-md-preserve-links]").check()
    expect(live_md).to_contain_text("```ts")
    expect(live_md).to_contain_text("[Safe docs](https://example.com/docs)")

    page.locator("[data-html-md-submit]").click()
    expect(page.locator("[data-html-md-result]")).to_be_visible()
    expect(panel).to_have_attribute("data-html-md-panel-position", "side")
    done_panel_box = panel.bounding_box()
    done_mat_box = mat.bounding_box()
    assert done_panel_box and done_mat_box
    assert done_panel_box["x"] >= done_mat_box["x"] + done_mat_box["width"] - 2, (
        done_panel_box,
        done_mat_box,
    )

    # Edit again restores Split working view with settings above the editor; re-convert to finish
    page.locator("[data-result-edit-again]").click()
    expect(panel).to_have_attribute("data-html-md-panel-position", "top")
    expect(live_md).to_be_visible()
    page.locator("[data-html-md-submit]").click()
    expect(page.locator("[data-html-md-result]")).to_be_visible()
    expect(panel).to_have_attribute("data-html-md-panel-position", "side")

    md_text = live_md.inner_text()
    assert "# Project Overview" in md_text
    assert "**bold**" in md_text
    assert "*italic*" in md_text
    assert "~~struck~~" in md_text
    assert "```ts" in md_text
    assert "| Name | Role |" in md_text
    assert "[Safe docs](https://example.com/docs)" in md_text
    assert "javascript:" not in md_text.lower()
    assert "<script" not in md_text.lower()
    assert_clean_security_state(page, errors, allow_purify_inline_attr=True)

    with page.expect_download() as dl_info:
        page.locator("[data-result-download]").click()
    assert dl_info.value.suggested_filename == "sample-page.md"

    # Handoff converted Markdown into /markdown-editor (clean Markdown: zero CSP notices permitted)
    allow_csp_attr[0] = False
    page.locator('[data-handoff-tool="markdown-editor"]').click()
    page.wait_for_url("**/markdown-editor*")
    expect(page.locator("[data-md-editor-input]")).to_be_visible()
    expect(page.locator("[data-md-editor-input]")).to_have_value(re.compile(r"# Project Overview"))
    assert_clean_security_state(page, errors)

    context.close()

    # Responsive Split-view layout checks (1024px, 768px, 375px) + dark theme check
    for vp_w, vp_h, dark_mode in [(1024, 800, False), (768, 1024, False), (375, 812, True)]:
        r_ctx = browser.new_context(viewport={"width": vp_w, "height": vp_h})
        r_page = r_ctx.new_page()
        attach_security_and_error_guards(r_page, errors)
        r_page.goto(f"{base_url}/html-to-markdown", wait_until="networkidle")
        if dark_mode:
            r_page.evaluate(
                """() => {
                  localStorage.setItem('vite-file-theme', 'dark');
                  document.documentElement.setAttribute('data-theme', 'dark');
                }"""
            )
        r_page.locator("[data-markdown-paste-trigger]").click()
        r_live = r_page.locator("[data-html-md-output-code]")
        expect(r_live).to_be_visible()
        r_panel = r_page.locator("[data-html-md-panel]")
        r_mat = r_page.locator("[data-html-md-mat]")
        expect(r_panel).to_have_attribute("data-html-md-panel-position", "top")
        r_pbox = r_panel.bounding_box()
        r_mbox = r_mat.bounding_box()
        assert r_pbox and r_mbox
        assert r_pbox["y"] + r_pbox["height"] <= r_mbox["y"] + 2, (vp_w, r_pbox, r_mbox)
        if vp_w >= 1024:
            r_src_box = r_page.locator("[data-html-md-source]").bounding_box()
            r_md_box = r_live.locator("..").bounding_box()
            assert r_src_box and r_md_box
            assert abs(r_src_box["y"] - r_md_box["y"]) < 8, (vp_w, r_src_box, r_md_box)
            assert r_src_box["x"] + r_src_box["width"] <= r_md_box["x"] + 2, (
                vp_w,
                r_src_box,
                r_md_box,
            )
        r_pane_scroll = r_page.evaluate(
            """() => {
              const src = document.querySelector('[data-html-md-source]');
              const pre = document.querySelector('[data-html-md-output-code]')?.parentElement;
              return {
                srcOverflow: src.scrollWidth > src.clientWidth,
                mdOverflow: pre.scrollWidth > pre.clientWidth,
              };
            }"""
        )
        assert not r_pane_scroll["srcOverflow"] and not r_pane_scroll["mdOverflow"], (
            vp_w,
            r_pane_scroll,
        )
        segment_overflow = r_page.evaluate(
            """() => Array.from(document.querySelectorAll('[data-html-md-panel] [data-segment-value]'))
              .filter(el => el.scrollWidth > el.clientWidth)
              .map(el => ({ text: el.textContent, sw: el.scrollWidth, cw: el.clientWidth }))"""
        )
        assert not segment_overflow, (vp_w, segment_overflow)
        r_page.locator("[data-html-md-source]").fill("<ul><li>Item</li></ul>")
        r_page.locator('[data-segment-value="+"]').click()
        expect(r_live).to_have_text(re.compile(r"^\+\s+Item\s*$"))
        assert_no_horizontal_overflow(r_page, f"/html-to-markdown split {vp_w}px")
        assert_clean_security_state(r_page, errors)
        r_ctx.close()


def verify_singular_pluralization(browser: Browser, base_url: str, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_security_and_error_guards(page, errors)

    # /markdown-to-pdf: 1 word, 1 page summary, and "with 1 page." live announcement
    page.goto(f"{base_url}/markdown-to-pdf", wait_until="networkidle")
    page.locator("[data-markdown-paste-trigger]").click()
    page.locator("[data-md-pdf-source]").fill("Hello")
    expect(page.locator("[data-markdown-to-pdf-app] section p.font-mono")).to_contain_text("1 word,")
    page.locator("[data-md-pdf-submit]").click()
    expect(page.locator("[data-md-pdf-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("1 page")
    expect(page.locator('[data-markdown-to-pdf-app] aside > p[aria-live="polite"]')).to_contain_text(
        "with 1 page."
    )
    assert_clean_security_state(page, errors)

    # /html-to-markdown: live stats line shows "1 line," for single-line HTML
    page.goto(f"{base_url}/html-to-markdown", wait_until="networkidle")
    page.locator("[data-markdown-paste-trigger]").click()
    page.locator("[data-html-md-source]").fill("<p>Hello</p>")
    expect(page.locator("[data-html-md-mat] p.font-mono")).to_contain_text("1 line,")
    assert_clean_security_state(page, errors)

    # /markdown-to-html: live stats line shows "1 word," and result summary shows "1 word, sanitized HTML"
    page.goto(f"{base_url}/markdown-to-html", wait_until="networkidle")
    page.locator("[data-markdown-paste-trigger]").click()
    page.locator("[data-md-html-source]").fill("Hello")
    expect(page.locator("[data-markdown-to-html-app] section p.font-mono")).to_contain_text(
        "1 word,"
    )
    page.locator("[data-md-html-submit]").click()
    expect(page.locator("[data-md-html-result]")).to_be_visible()
    expect(page.locator("[data-result-summary]")).to_have_text("1 word, sanitized HTML")
    assert_clean_security_state(page, errors)

    # /markdown-editor: "1 word, 1 char" and "1 word, 5 chars"
    page.goto(f"{base_url}/markdown-editor", wait_until="networkidle")
    editor = page.locator("[data-md-editor-input]")
    editor.fill("a")
    expect(page.locator("[data-md-editor-stats]")).to_have_text("1 word, 1 char")
    editor.fill("Hello")
    expect(page.locator("[data-md-editor-stats]")).to_have_text("1 word, 5 chars")
    assert_clean_security_state(page, errors)

    context.close()


def verify_markdown_pdf_image_quality_and_privacy(
    browser: Browser, base_url: str, errors: list[str]
) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    page = context.new_page()
    attach_security_and_error_guards(page, errors)

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        page.goto(f"{base_url}/markdown-to-pdf", wait_until="networkidle")

        # 1. Oversized WebP surfaces explicit limit error immediately instead of silently downscaling
        webp = bytearray(30)
        webp[0:4] = b"RIFF"
        webp[8:12] = b"WEBP"
        webp[12:16] = b"VP8X"
        wm1, hm1 = 7999, 6999  # 8000x7000 = 56 MP > 50 MP desktop limit
        webp[24:27] = wm1.to_bytes(3, "little")
        webp[27:30] = hm1.to_bytes(3, "little")
        huge_webp = tmp / "huge.webp"
        huge_webp.write_bytes(bytes(webp))

        page.locator("[data-markdown-paste-trigger]").click()
        page.locator("[data-md-pdf-local-images-input]").set_input_files(str(huge_webp))
        expect(page.locator('[data-md-pdf-local-images-error] [data-inline-alert="error"]')).to_contain_text(
            "huge.webp is 8000 × 7000"
        )
        expect(page.locator("[data-md-pdf-local-images-list]")).to_be_empty()

        # 2. Dirty EXIF-6 JPEG embeds stripped of GPS/XMP/COM/trailing and renders upright in PDF preview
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
            b"\x00\x00\x00\x00GPS-SECRET-MD"
        )
        dirty_jpg = tmp / "portrait-md.jpg"
        dirty_jpg.write_bytes(
            base[:2]
            + mk_seg(0xE1, exif_gps)
            + mk_seg(0xFE, b"COM-SECRET-MD")
            + base[2:]
            + b"TRAILING-SECRET-MD"
        )
        page.locator("[data-md-pdf-source]").fill("# Photo\n\n![Portrait](portrait-md.jpg)")
        page.locator("[data-md-pdf-local-images-input]").set_input_files(str(dirty_jpg))
        expect(page.locator("[data-md-pdf-local-images-list]")).to_contain_text("portrait-md.jpg")
        page.locator("[data-md-pdf-submit]").click()
        expect(page.locator("[data-md-pdf-result]")).to_be_visible()
        with page.expect_download() as dl_info:
            page.locator("[data-result-download]").click()
        out_pdf = tmp / "portrait-md.pdf"
        dl_info.value.save_as(str(out_pdf))
        pdf_bytes = out_pdf.read_bytes()
        for secret in (b"GPS-SECRET-MD", b"COM-SECRET-MD", b"TRAILING-SECRET-MD", b"Exif\x00\x00"):
            assert secret not in pdf_bytes, f"Leaked {secret!r} into Markdown PDF output"

    assert_clean_security_state(page, errors)
    context.close()


def verify_markdown_pdf_math_and_symbols(
    browser: Browser, base_url: str, errors: list[str]
) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    page = context.new_page()
    attach_security_and_error_guards(page, errors)

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        page.goto(f"{base_url}/markdown-to-pdf", wait_until="networkidle")
        page.locator("[data-markdown-paste-trigger]").click()

        sample_md = "\n".join(
            [
                "# Math and Symbols",
                "",
                r"Inline $x_{1}$ and fraction $\frac{x_{1}}{2}$ done.",
                "",
                r"$$\sum_{i=1}^{n} x_{i} \in \mathbb{R}$$",
                "",
                r"$$\mathcal{O}(n \log n)$$",
                "",
                "Standalone: α + β ≤ ∑ η → ∞",
                "",
                "> ⚠ This page contains 1 image that was not converted.",
                "",
                "Total is $5 and tax is $10.",
            ]
        )
        page.locator("[data-md-pdf-source]").fill(sample_md)
        page.get_by_text("Preview", exact=True).click()
        expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
        expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()

        non_white_pixels = page.evaluate(
            """() => {
              const c = document.querySelector('[data-pdf-preview-page="1"] canvas');
              const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
              let dark = 0;
              for (let i = 0; i < d.length; i += 4) {
                if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) dark += 1;
              }
              return dark;
            }"""
        )
        assert non_white_pixels > 500, f"Expected rendered math/text pixels, got {non_white_pixels}"

        preview_alerts = page.locator('[data-md-pdf-preview] [data-inline-alert="warning"]')
        if preview_alerts.count() > 0:
            warning_text = preview_alerts.first.inner_text()
            assert "Math equations that couldn't be rendered" not in warning_text, warning_text

        # Switch to Dark paper preset and back to White to verify ink re-rasterization offline
        page.locator('[data-md-pdf-bg-preset="#1C1A17"]').click()
        expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
        expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()
        page.locator('[data-md-pdf-bg-preset="#FFFFFF"]').click()
        expect(page.locator('[data-pdf-preview-page="1"] canvas')).to_be_visible()
        expect(page.locator("[data-md-pdf-preview-updating]")).to_be_hidden()

        page.locator("[data-md-pdf-submit]").click()
        expect(page.locator("[data-md-pdf-result]")).to_be_visible()
        with page.expect_download() as dl_info:
            page.locator("[data-result-download]").click()
        out_pdf = tmp / "math-symbols.pdf"
        dl_info.value.save_as(str(out_pdf))
        pdf_bytes = out_pdf.read_bytes()
        assert b"/Subtype /Image" in pdf_bytes or b"/Subtype/Image" in pdf_bytes, "Expected embedded math image XObject"
        # pdf-lib compresses object streams with FlateDecode by default, so inflate streams before searching for /BaseFont /Symbol.
        import re as _re
        import zlib as _zlib
        inflated = [pdf_bytes]
        for match in _re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, _re.S):
            try:
                inflated.append(_zlib.decompress(match.group(1)))
            except _zlib.error:
                pass
        searchable = b"\n".join(inflated)
        assert b"/BaseFont /Symbol" in searchable or b"/BaseFont/Symbol" in searchable, "Expected embedded Symbol font"

    assert_clean_security_state(page, errors)
    context.close()


def main() -> None:
    env_url = (
        os.environ.get("VITE_FILE_BASE_URL")
        or os.environ.get("VITEFILE_BASE_URL")
        or os.environ.get("FILEBOP_BASE_URL")
    )
    server = None
    if env_url:
        base_url = env_url.rstrip("/")
    else:
        server, base_url = start_dist_server()

    errors: list[str] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            try:
                verify_homepage_handoff(browser, base_url, errors)
                verify_markdown_to_pdf(browser, base_url, errors)
                verify_markdown_to_html(browser, base_url, errors)
                verify_markdown_editor(browser, base_url, errors)
                verify_html_to_markdown(browser, base_url, errors)
                verify_singular_pluralization(browser, base_url, errors)
                verify_markdown_pdf_image_quality_and_privacy(browser, base_url, errors)
                verify_markdown_pdf_math_and_symbols(browser, base_url, errors)
            finally:
                browser.close()
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()

    assert not errors, "Markdown tools E2E errors:\n" + "\n".join(errors)
    print("All Markdown suite E2E acceptance & XSS security tests passed.")


if __name__ == "__main__":
    main()
