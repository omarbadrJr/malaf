from __future__ import annotations

import functools
import gzip
import http.server
import json
import os
import re
import socketserver
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Browser, ConsoleMessage, Page, Request, expect, sync_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
DIST_DIR = ROOT_DIR / "dist"
HEADERS_FILE = ROOT_DIR / "public" / "_headers"
FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"

LANDSCAPE_PNG = FIXTURES / "sample-landscape.png"
TRANSPARENT_PNG = FIXTURES / "sample-transparent.png"
PDF_3 = FIXTURES / "sample-3page.pdf"
PDF_2 = FIXTURES / "sample-2page.pdf"
PDF_20 = FIXTURES / "sample-20page.pdf"

ALL_ROUTES = (
    "/",
    "/crop-image",
    "/resize-image",
    "/convert-image",
    "/compress-image",
    "/merge-pdf",
    "/split-pdf",
    "/reorder-pdf",
    "/pdf-to-images",
    "/pdf-to-markdown",
    "/images-to-pdf",
    "/markdown-to-pdf",
    "/markdown-to-html",
    "/markdown-editor",
    "/html-to-markdown",
    "/privacy",
    "/supported-formats",
    "/help",
)

INFO_ROUTES = ("/privacy", "/supported-formats", "/help")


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
    rules = parse_cloudflare_headers(HEADERS_FILE)
    StaticPagesHandler.header_rules = rules
    handler = functools.partial(StaticPagesHandler, directory=str(DIST_DIR))
    server = ThreadedTCPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address
    return server, f"http://{host}:{port}"


def verify_bundle_and_asset_budgets() -> dict[str, object]:
    index_html = (DIST_DIR / "index.html").read_text(encoding="utf-8")
    asset_refs = set(
        re.findall(r'(?:src|href)="(/assets/[^"]+)"', index_html)
    )
    js_files_to_walk = [p for p in asset_refs if p.endswith(".js")]
    seen_assets = set(asset_refs)

    while js_files_to_walk:
        rel = js_files_to_walk.pop(0)
        file_path = DIST_DIR / rel.lstrip("/")
        if not file_path.is_file():
            continue
        content = file_path.read_text(encoding="utf-8", errors="ignore")
        # Static ES imports only (exclude dynamic import(...) lazy chunks like 3d/pdf)
        for match in re.findall(r'from"\./([^"]+\.js)"|import"\./([^"]+\.js)"', content):
            dep = match[0] or match[1]
            dep_rel = f"/assets/{dep}"
            if dep_rel not in seen_assets:
                seen_assets.add(dep_rel)
                js_files_to_walk.append(dep_rel)

    shell_files = [DIST_DIR / "index.html", DIST_DIR / "theme-init.js"] + [
        DIST_DIR / rel.lstrip("/")
        for rel in sorted(seen_assets)
        if not rel.endswith(".woff2")
    ]
    shell_gzip_bytes = 0
    shell_breakdown: dict[str, int] = {}
    for fp in shell_files:
        if fp.is_file():
            gz = len(gzip.compress(fp.read_bytes(), compresslevel=9))
            shell_gzip_bytes += gz
            shell_breakdown[str(fp.relative_to(DIST_DIR))] = gz

    assert shell_gzip_bytes <= 500 * 1024, (
        f"Initial homepage shell gzipped size {shell_gzip_bytes} B exceeds 500 KB budget: {shell_breakdown}"
    )

    max_asset_bytes = 0
    max_asset_name = ""
    for fp in DIST_DIR.rglob("*"):
        if fp.is_file():
            size = fp.stat().st_size
            if size > max_asset_bytes:
                max_asset_bytes = size
                max_asset_name = str(fp.relative_to(DIST_DIR))
            assert size < 25 * 1024 * 1024, (
                f"Asset {fp} ({size} B) exceeds Cloudflare Pages 25 MiB limit"
            )

    return {
        "shell_gzip_bytes": shell_gzip_bytes,
        "shell_breakdown": shell_breakdown,
        "max_asset_name": max_asset_name,
        "max_asset_bytes": max_asset_bytes,
    }


def verify_http_headers(base_url: str) -> dict[str, dict[str, str]]:
    js_assets = list((DIST_DIR / "assets").glob("main-*.js"))
    assert js_assets, "Expected dist/assets/main-*.js bundle"
    sample_js_path = f"/assets/{js_assets[0].name}"

    paths_to_check = (
        "/",
        "/privacy",
        sample_js_path,
        "/assets/models/boxing-glove.glb",
        "/assets/pdfjs/pdf.worker.min.mjs",
    )
    results: dict[str, dict[str, str]] = {}
    for path in paths_to_check:
        with urllib.request.urlopen(f"{base_url}{path}") as resp:
            assert resp.status == 200, f"GET {path} returned {resp.status}"
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            csp = hdrs.get("content-security-policy", "")
            assert "default-src 'self'" in csp, f"Missing CSP default-src on {path}: {csp}"
            assert "script-src 'self'" in csp, f"Missing CSP script-src on {path}: {csp}"
            assert "connect-src 'self'" in csp, f"Missing CSP connect-src on {path}: {csp}"
            assert hdrs.get("x-content-type-options") == "nosniff"
            assert hdrs.get("x-frame-options") == "DENY"
            assert hdrs.get("referrer-policy") == "no-referrer"
            if path in ("/assets/models/boxing-glove.glb", "/assets/pdfjs/pdf.worker.min.mjs"):
                assert hdrs.get("cache-control") == "public, max-age=86400, must-revalidate", (
                    f"Unexpected cache-control on {path}: {hdrs.get('cache-control')}"
                )
            elif path == sample_js_path:
                assert hdrs.get("cache-control") == "public, max-age=31536000, immutable", (
                    f"Unexpected cache-control on {path}: {hdrs.get('cache-control')}"
                )
            results[path] = {
                "csp": csp,
                "cache_control": hdrs.get("cache-control", ""),
                "x_frame_options": hdrs.get("x-frame-options", ""),
            }
    return results


def attach_privacy_and_error_guards(
    page: Page, errors: list[str], disallowed_fragments: tuple[str, ...]
) -> None:
    page.add_init_script(
        """(() => {
          window.__cspViolations = [];
          document.addEventListener('securitypolicyviolation', (e) => {
            window.__cspViolations.push({
              violatedDirective: e.violatedDirective,
              blockedURI: e.blockedURI,
              sourceFile: e.sourceFile
            });
          });
        })()"""
    )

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
            errors.append(f"Outbound non-localhost request on {page.url}: {req.url}")
        if req.method != "GET":
            errors.append(f"Unexpected {req.method} request on {page.url}: {req.url}")
        lower_url = req.url.lower()
        for frag in disallowed_fragments:
            if frag in lower_url:
                errors.append(f"Filename leaked in network URL on {page.url}: {req.url}")

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)
    page.on("request", on_request)


def assert_csp_clean(page: Page, errors: list[str]) -> None:
    violations = page.evaluate("() => window.__cspViolations || []")
    if violations:
        errors.append(f"CSP violations on {page.url}: {violations}")


def verify_footer_and_info_pages(browser: Browser, base_url: str, errors: list[str]) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_privacy_and_error_guards(page, errors, ("sample-", "corrupt-"))

    for route in ALL_ROUTES:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        assert_csp_clean(page, errors)

        footer = page.locator("footer[data-site-footer]")
        expect(footer).to_be_visible()
        expect(footer).to_contain_text("Files are processed in your browser and never uploaded.")

        for href, label in (
            ("/privacy", "Privacy"),
            ("/supported-formats", "Supported formats"),
            ("/help", "Help"),
            ("/help#contact", "Contact"),
        ):
            link = footer.locator(f'nav[aria-label="Footer"] a[href="{href}"]')
            expect(link).to_be_visible()
            expect(link).to_have_text(label)

        if route in INFO_ROUTES:
            active = footer.locator('nav[aria-label="Footer"] a[aria-current="page"]')
            expect(active).to_have_count(1)
            expect(active).to_have_attribute("href", route)
        else:
            expect(footer.locator('nav[aria-label="Footer"] a[aria-current="page"]')).to_have_count(0)

    # Verify clicking footer links from homepage
    page.goto(f"{base_url}/", wait_until="networkidle")
    page.locator('footer[data-site-footer] a[href="/privacy"]').click()
    page.wait_for_url("**/privacy")
    expect(page.locator("main h1")).to_have_text("Privacy policy")

    page.locator('footer[data-site-footer] a[href="/supported-formats"]').click()
    page.wait_for_url("**/supported-formats")
    expect(page.locator("main h1")).to_have_text("Supported formats and limitations")

    page.locator('footer[data-site-footer] a[href="/help#contact"]').click()
    page.wait_for_url("**/help#contact")
    expect(page.locator("main h1")).to_have_text("Help and contact")
    expect(page.locator("#contact")).to_be_visible()

    context.close()


WCAG_AUDIT_JS = """() => {
  function parseColor(str) {
    if (!str) return null;
    const m = str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
    if (!m) return null;
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] === undefined ? 1 : Number(m[4]),
    };
  }
  function blend(fg, bg) {
    const a = fg.a;
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
      a: 1,
    };
  }
  function relLum(c) {
    const lin = [c.r, c.g, c.b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }
  function contrastRatio(c1, c2) {
    const l1 = relLum(c1);
    const l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function isVisible(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      cur = cur.parentElement;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 && rect.height <= 1) return false;
    return true;
  }
  function effectiveBg(el) {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const bg = parseColor(getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0) layers.push(bg);
      cur = cur.parentElement;
    }
    let acc = parseColor(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = blend(layers[i], acc);
    }
    return acc;
  }

  const failures = [];
  let checked = 0;
  let minRatio = 999;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const visitedEls = new Set();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent || !node.textContent.trim()) continue;
    const el = node.parentElement;
    if (!el || visitedEls.has(el)) continue;
    visitedEls.add(el);
    if (el.closest('.sr-only, [aria-hidden="true"]')) continue;
    if (!isVisible(el)) continue;

    const cs = getComputedStyle(el);
    const fg = parseColor(cs.color);
    if (!fg || fg.a === 0) continue;
    const bg = effectiveBg(el);
    const fgResolved = fg.a < 1 ? blend(fg, bg) : fg;
    const ratio = contrastRatio(fgResolved, bg);
    const fontSize = parseFloat(cs.fontSize);
    const fontWeight = parseInt(cs.fontWeight, 10) || 400;
    const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
    const required = isLarge ? 3.0 : 4.5;
    checked += 1;
    if (ratio < minRatio) minRatio = ratio;
    if (ratio < required) {
      failures.push({
        text: el.textContent.trim().slice(0, 60),
        tag: el.tagName,
        ratio: Number(ratio.toFixed(2)),
        required,
        color: cs.color,
        bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
      });
    }
  }
  return { checked, minRatio: Number(minRatio.toFixed(2)), failures };
}"""


def verify_accessibility_and_wcag(
    browser: Browser, base_url: str, errors: list[str]
) -> dict[str, object]:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_privacy_and_error_guards(page, errors, ("sample-",))

    wcag_summary: list[dict[str, object]] = []

    for route in ALL_ROUTES:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        assert_csp_clean(page, errors)

        # 1. Single h1, valid heading hierarchy, img alt, icon-only button labels
        a11y_check = page.evaluate(
            """() => {
              const isUserPreview = (el) => Boolean(el.closest('.md-prose'));
              const h1s = Array.from(document.querySelectorAll('h1')).filter(h => !isUserPreview(h));
              const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
                .filter(h => !isUserPreview(h) && getComputedStyle(h).display !== 'none' && !h.closest('[hidden]'))
                .map(h => Number(h.tagName.slice(1)));
              const skipped = [];
              for (let i = 1; i < headings.length; i++) {
                if (headings[i] - headings[i - 1] > 1) skipped.push([headings[i - 1], headings[i]]);
              }
              const imgsMissingAlt = Array.from(document.querySelectorAll('img')).filter(img => !img.hasAttribute('alt')).length;
              const unlabeledButtons = Array.from(document.querySelectorAll('button')).filter(btn => {
                if (btn.closest('[hidden]') || getComputedStyle(btn).display === 'none') return false;
                const text = (btn.textContent || '').trim();
                const aria = (btn.getAttribute('aria-label') || '').trim();
                const labelledby = (btn.getAttribute('aria-labelledby') || '').trim();
                return !text && !aria && !labelledby;
              }).map(b => b.outerHTML.slice(0, 80));
              return {
                h1Count: h1s.length,
                skipped,
                imgsMissingAlt,
                unlabeledButtons
              };
            }"""
        )
        assert a11y_check["h1Count"] == 1, f"{route}: expected 1 h1, got {a11y_check}"
        assert not a11y_check["skipped"], f"{route}: skipped heading levels {a11y_check['skipped']}"
        assert a11y_check["imgsMissingAlt"] == 0, f"{route}: imgs missing alt"
        assert not a11y_check["unlabeledButtons"], f"{route}: unlabeled buttons {a11y_check['unlabeledButtons']}"

        # 2. Skip link first Tab -> Enter focuses #main
        page.keyboard.press("Tab")
        first_href = page.evaluate("() => document.activeElement?.getAttribute('href')")
        assert first_href == "#main", f"{route}: first Tab focused {first_href}, expected #main"
        page.keyboard.press("Enter")
        active_id = page.evaluate("() => document.activeElement?.id")
        assert active_id == "main", f"{route}: activating skip link focused #{active_id}, expected #main"

    # 3. WCAG AA contrast across homepage, tools, and info pages in Light & Dark modes
    contrast_routes = (
        "/",
        "/compress-image",
        "/merge-pdf",
        "/markdown-to-pdf",
        "/markdown-editor",
        "/privacy",
        "/supported-formats",
        "/help",
    )
    for route in contrast_routes:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        for theme, aria_label in (("light", "Light theme"), ("dark", "Dark theme")):
            page.locator(f'[aria-label="{aria_label}"]').click()
            page.wait_for_timeout(300)
            res = page.evaluate(WCAG_AUDIT_JS)
            assert res["checked"] > 5, f"Too few contrast checks on {route} ({theme}): {res}"
            assert not res["failures"], (
                f"WCAG contrast failure on {route} ({theme}): {res['failures']}"
            )
            wcag_summary.append(
                {
                    "route": route,
                    "theme": theme,
                    "checked": res["checked"],
                    "min_ratio": res["minRatio"],
                }
            )

    # 4. Warm Inkstone dark mode palette, sliding thumb transform, rapid toggling, and reduced-motion check
    page.goto(f"{base_url}/", wait_until="networkidle")
    thumb = page.locator("[data-theme-thumb]")
    expect(thumb).to_be_visible()

    page.locator('[aria-label="System theme"]').click()
    page.wait_for_timeout(250)
    assert page.evaluate("() => getComputedStyle(document.querySelector('[data-theme-thumb]')).transform") == "matrix(1, 0, 0, 1, 0, 0)"

    page.locator('[aria-label="Dark theme"]').click()
    page.wait_for_timeout(300)
    assert page.evaluate("() => getComputedStyle(document.documentElement).backgroundColor") == "rgb(20, 19, 17)"
    assert page.evaluate("() => getComputedStyle(document.querySelector('[data-homepage-dropzone] .dropzone-surface')).backgroundColor") == "rgb(28, 26, 23)"
    assert page.evaluate("() => getComputedStyle(document.querySelector('[data-theme-thumb]')).transform") == "matrix(1, 0, 0, 1, 68, 0)"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).opacity") == "1"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).visibility") == "visible"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).opacity") == "0"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).visibility") == "hidden"
    assert page.evaluate("() => document.querySelector('link[rel=\"icon\"][type=\"image/svg+xml\"]').getAttribute('href')") == "/favicon-dark.svg?v=5"

    page.locator('[aria-label="Light theme"]').click()
    page.wait_for_timeout(300)
    assert page.evaluate("() => getComputedStyle(document.documentElement).backgroundColor") == "rgb(251, 251, 249)"
    assert page.evaluate("() => getComputedStyle(document.querySelector('[data-theme-thumb]')).transform") == "matrix(1, 0, 0, 1, 34, 0)"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).opacity") == "1"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).visibility") == "visible"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).opacity") == "0"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).visibility") == "hidden"
    assert page.evaluate("() => document.querySelector('link[rel=\"icon\"][type=\"image/svg+xml\"]').getAttribute('href')") == "/favicon.svg?v=5"

    # Rapid pointer toggling must produce zero console/CSP errors or uncaught rejections
    for label in ("Dark theme", "Light theme", "Dark theme"):
        page.locator(f'[aria-label="{label}"]').click()
    page.wait_for_timeout(320)
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    assert_csp_clean(page, errors)

    rm_theme_ctx = browser.new_context(
        viewport={"width": 1280, "height": 800}, reduced_motion="reduce"
    )
    rm_theme_page = rm_theme_ctx.new_page()
    attach_privacy_and_error_guards(rm_theme_page, errors, ("sample-",))
    rm_theme_page.goto(f"{base_url}/", wait_until="networkidle")
    rm_theme_page.locator('[aria-label="Dark theme"]').click()
    expect(rm_theme_page.locator("html")).to_have_attribute("data-theme", "dark")
    expect(rm_theme_page.locator("html")).to_have_css("background-color", "rgb(20, 19, 17)")
    rm_theme_ctx.close()

    os_dark_ctx = browser.new_context(
        viewport={"width": 1280, "height": 800}, color_scheme="dark"
    )
    os_dark_page = os_dark_ctx.new_page()
    attach_privacy_and_error_guards(os_dark_page, errors, ("sample-",))
    os_dark_page.goto(f"{base_url}/", wait_until="networkidle")
    assert os_dark_page.evaluate("() => document.documentElement.getAttribute('data-theme')") is None
    assert os_dark_page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).opacity") == "1"
    assert os_dark_page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).visibility") == "visible"
    assert os_dark_page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).opacity") == "0"
    assert os_dark_page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).visibility") == "hidden"
    assert os_dark_page.evaluate("() => document.querySelector('link[rel=\"icon\"][type=\"image/svg+xml\"]').getAttribute('href')") == "/favicon-dark.svg?v=5"
    os_dark_page.goto(f"{base_url}/compress-image", wait_until="networkidle")
    assert os_dark_page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-dark')).opacity") == "1"
    assert os_dark_page.evaluate("() => getComputedStyle(document.querySelector('.site-logo-light')).opacity") == "0"
    assert os_dark_page.evaluate("() => document.querySelector('link[rel=\"icon\"][type=\"image/svg+xml\"]').getAttribute('href')") == "/favicon-dark.svg?v=5"
    os_dark_ctx.close()

    # 5. Theme radio arrow-key navigation + dialog aria-labelledby/describedby + progressbar ARIA
    page.goto(f"{base_url}/compress-image", wait_until="networkidle")
    light_btn = page.locator('[aria-label="Light theme"]')
    light_btn.click()
    light_btn.focus()
    page.keyboard.press("ArrowRight")
    assert page.evaluate("() => document.documentElement.getAttribute('data-theme')") == "dark"

    page.locator("[data-tool-file-input]").set_input_files(str(LANDSCAPE_PNG))
    expect(page.locator('[data-operation-animation] [role="progressbar"]')).to_have_attribute(
        "aria-label", "Operation progress"
    )
    page.locator("[data-compress-submit]").click()
    expect(page.locator("[data-compress-result]")).to_be_visible()

    start_over_btn = page.locator("[data-result-start-over]")
    start_over_btn.focus()
    start_over_btn.click()
    dialog = page.locator("[data-start-over-dialog]")
    expect(dialog).to_be_visible()
    expect(dialog).to_have_attribute("aria-labelledby", "start-over-dialog-title")
    expect(dialog).to_have_attribute("aria-describedby", "start-over-dialog-desc")
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    assert page.evaluate("() => document.activeElement?.hasAttribute('data-result-start-over')")

    context.close()
    return {"routes_checked": len(ALL_ROUTES), "wcag_samples": wcag_summary}


def verify_privacy_and_network_active_flows(
    browser: Browser, base_url: str, errors: list[str]
) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    attach_privacy_and_error_guards(
        page, errors, ("sample-landscape", "sample-3page", "sample-2page")
    )

    # /crop-image active flow
    page.goto(f"{base_url}/crop-image", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(LANDSCAPE_PNG))
    page.locator("[data-crop-submit]").click()
    expect(page.locator("[data-crop-result]")).to_be_visible()
    assert_csp_clean(page, errors)

    # /merge-pdf active flow
    page.goto(f"{base_url}/merge-pdf", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files([str(PDF_3), str(PDF_2)])
    page.locator("[data-merge-submit]").click()
    expect(page.locator("[data-merge-result]")).to_be_visible()
    assert_csp_clean(page, errors)

    # /pdf-to-images active flow (loads PDF.js worker, cmaps, standard_fonts)
    page.goto(f"{base_url}/pdf-to-images", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_3))
    expect(page.locator("[data-pdf-to-images-preview-img]")).to_be_visible()
    page.locator("[data-pdf-to-images-submit]").click()
    expect(page.locator("[data-pdf-to-images-result]")).to_be_visible()
    assert_csp_clean(page, errors)

    # /pdf-to-markdown extracts selectable text locally through lazy-loaded PDF.js.
    page.goto(f"{base_url}/pdf-to-markdown", wait_until="networkidle")
    page.locator("[data-tool-file-input]").set_input_files(str(PDF_3))
    expect(page.locator("[data-pdf-to-markdown-output-text]")).to_contain_text("## Page 1")
    expect(page.locator("[data-pdf-to-markdown-output-text]")).to_contain_text("## Page 3")
    assert_csp_clean(page, errors)

    context.close()


def verify_responsive_mobile_webgl_and_memory(
    browser: Browser, base_url: str, errors: list[str]
) -> dict[str, object]:
    # 1. Responsive breakpoints (375, 768, 1280) x Light/Dark across all 18 routes
    for width, height in ((375, 812), (768, 1024), (1280, 800)):
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        attach_privacy_and_error_guards(page, errors, ("sample-",))
        for route in ALL_ROUTES:
            page.goto(f"{base_url}{route}", wait_until="networkidle")
            overflow = page.evaluate(
                "() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })"
            )
            assert overflow["sw"] <= overflow["cw"], (
                f"Horizontal overflow on {route} at {width}x{height}: {overflow}"
            )
        context.close()

    # 2. Mobile Safari (iOS touch UA) & Android Chrome touch UA smoke check
    mobile_profiles = (
        (
            "ios_safari_emulated",
            {
                "viewport": {"width": 390, "height": 844},
                "has_touch": True,
                "is_mobile": True,
                "user_agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
            },
        ),
        (
            "android_chrome_emulated",
            {
                "viewport": {"width": 393, "height": 851},
                "has_touch": True,
                "is_mobile": True,
                "user_agent": "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36",
            },
        ),
    )

    for profile_name, ctx_opts in mobile_profiles:
        context = browser.new_context(**ctx_opts)
        page = context.new_page()
        attach_privacy_and_error_guards(page, errors, ("sample-",))

        for route in ("/", "/compress-image", "/merge-pdf", "/privacy", "/supported-formats", "/help"):
            page.goto(f"{base_url}{route}", wait_until="networkidle")
            overflow = page.evaluate(
                "() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })"
            )
            assert overflow["sw"] <= overflow["cw"], f"{profile_name} overflow on {route}: {overflow}"

        page.goto(f"{base_url}/compress-image", wait_until="networkidle")
        page.locator("[data-tool-file-input]").set_input_files(str(LANDSCAPE_PNG))
        page.locator("[data-compress-submit]").click()
        expect(page.locator("[data-compress-result]")).to_be_visible()
        context.close()

    # 3. Simulated WebGL failure fallback on /compress-image
    webgl_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    webgl_page = webgl_ctx.new_page()
    attach_privacy_and_error_guards(webgl_page, errors, ("sample-",))
    webgl_page.add_init_script(
        """(() => {
          const origGetContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            if (typeof type === 'string' && type.toLowerCase().includes('webgl')) {
              return null;
            }
            return origGetContext.call(this, type, ...args);
          };
        })()"""
    )
    webgl_page.goto(f"{base_url}/compress-image", wait_until="networkidle")
    webgl_page.locator("[data-tool-file-input]").set_input_files(str(LANDSCAPE_PNG))
    expect(webgl_page.locator("[data-operation-stage-3d]")).to_be_hidden()
    assert webgl_page.locator("[data-operation-stage-3d] canvas").count() == 0
    webgl_page.locator("[data-compress-submit]").click()
    expect(webgl_page.locator("[data-compress-result]")).to_be_visible()
    webgl_ctx.close()

    # 4. 20-page PDF responsiveness & URL.revokeObjectURL cleanup profiling
    prof_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    prof_page = prof_ctx.new_page()
    attach_privacy_and_error_guards(prof_page, errors, ("sample-20page",))
    prof_page.add_init_script(
        """(() => {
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

    t0 = time.perf_counter()
    prof_page.goto(f"{base_url}/reorder-pdf", wait_until="networkidle")
    prof_page.locator("[data-tool-file-input]").set_input_files(str(PDF_20))
    cards = prof_page.locator("[data-pdf-page-card]")
    expect(cards).to_have_count(20)
    expect(cards.nth(19).locator("img")).to_be_visible(timeout=20000)
    render_20p_ms = round((time.perf_counter() - t0) * 1000)

    t1 = time.perf_counter()
    prof_page.locator("[data-reorder-submit]").click()
    expect(prof_page.locator("[data-reorder-result]")).to_be_visible(timeout=20000)
    save_20p_ms = round((time.perf_counter() - t1) * 1000)

    prof_page.locator("[data-result-start-over]").click()
    prof_page.locator("[data-start-over-new-file]").click()
    expect(prof_page.locator("[data-tool-dropzone]")).to_be_visible()
    blob_stats_reorder = prof_page.evaluate("() => window.__blobStats")
    assert blob_stats_reorder["created"] >= 20, blob_stats_reorder
    assert blob_stats_reorder["revoked"] >= 20, (
        f"Expected object URLs revoked on start over, got {blob_stats_reorder}"
    )

    prof_ctx.close()
    return {
        "reorder_20page_render_ms": render_20p_ms,
        "reorder_20page_save_ms": save_20p_ms,
        "blob_stats_reorder": blob_stats_reorder,
    }


def main() -> None:
    server, base_url = start_dist_server()
    errors: list[str] = []
    try:
        budgets = verify_bundle_and_asset_budgets()
        headers_report = verify_http_headers(base_url)
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            try:
                verify_footer_and_info_pages(browser, base_url, errors)
                a11y_report = verify_accessibility_and_wcag(browser, base_url, errors)
                verify_privacy_and_network_active_flows(browser, base_url, errors)
                compat_report = verify_responsive_mobile_webgl_and_memory(
                    browser, base_url, errors
                )
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()

    assert not errors, "Phase 4 QA errors detected:\n" + "\n".join(errors)

    summary = {
        "budgets": budgets,
        "headers": headers_report,
        "accessibility": a11y_report,
        "compat_and_profiling": compat_report,
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
