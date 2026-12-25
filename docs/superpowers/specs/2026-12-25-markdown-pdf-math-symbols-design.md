# Design: Math & Symbol Rendering in Markdown to PDF

## 1. Intent & Why
`pdf-to-markdown` outputs structured LaTeX (`$...$`, `$$...$$`), Unicode math/Greek glyphs (`ℝ`, `∑`, `η`, `∈`, `x²`), and warning callouts (`> ⚠ ...`), with a direct handoff button into `/markdown-to-pdf`. Today `/markdown-to-pdf` only embeds WinAnsi `Helvetica`/`Courier` (turning `⚠` and 37+ Greek/math glyphs into `?`) and passes `$...$` through plain `marked` (printing raw LaTeX and corrupting `$(a)_{1} + (b)_{2}$` and `\\`).

This change makes `/markdown-to-pdf` render both standalone Unicode symbols and LaTeX equations cleanly, offline, and CSP-safe.

## 2. Goals, Non-Goals, Anti-Goals
- **Goals:**
  1. Render all verified `StandardFonts.Symbol` Greek & math glyphs natively as crisp, selectable vector PDF text with **0 KB** added and `substitutedGlyphCount === 0`.
  2. Provide readable ASCII fallbacks for symbols outside `Helvetica`/`Symbol` (`ℝ`→`R`, `ℕ`→`N`, `ℤ`→`Z`, `ℂ`→`C`, `ℚ`→`Q`, `ə`→`e`, `⚠`→`[!]`) — zero `?` glyphs for `pdf-to-markdown` outputs.
  3. Protect `$...$` (inline) and `$$...$$` (display) from `marked` so underscores, asterisks, and `\\` inside math are never mangled, while leaving currency (`$5 and $10`), escaped `\$`, and code spans/blocks untouched.
  4. Render inline `$...$` and display `$$...$$` / ```` ```math ```` equations via a lazy-loaded, 100% offline MathJax v4 SVG renderer embedded into the PDF with proper baseline alignment, dynamic line height, and light/dark paper ink matching.
  5. Fall back gracefully (readable text via `Symbol` font + inline UI warning) on malformed TeX or environments without Canvas (e.g. Node unit tests).
- **Non-Goals:**
  - Full arbitrary non-Latin prose (Arabic, CJK, Cyrillic — requires Approach C / embedded TTF fonts).
  - Arbitrary/unsafe TeX macros (`\href`, `\require`, `\autoload`, HTML extensions).
  - Visual math typesetting in `/markdown-editor` and `/markdown-to-html`.
- **Anti-Goals:**
  - Never load MathJax on initial page load or on Markdown documents without math.
  - Never allow MathJax to fetch dynamic font chunks from a CDN (would break `connect-src 'self'` CSP and offline privacy).
  - Never misparse currency like `"Costs $5 and $10"` as math.

## 3. Constraints
- **Bundles & hosting (`docs/TECH_STACK.md`):** Initial app shell `≤ 500 KB` gzipped, per-asset `< 25 MiB`, lazy-loaded via dynamic `import(...)`, documented under §5 Approved Additions and `THIRD_PARTY_NOTICES.md`.
- **CSP (`public/_headers`):** Zero CSP relaxations (`default-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' blob: data:; connect-src 'self'`).
- **UI contract (`docs/UI.md` Rule #2):** Any new warning string or FAQ copy update is added to `docs/UI.md` before changing `src/pages/markdown-to-pdf.ts` or `markdown-to-pdf.html`.
- **Strict TS & cleanup (`AGENTS.md §5`):** Zero `any`, zero `!` assertions, explicit `URL.revokeObjectURL` and canvas `width = 0; height = 0` cleanup.

## 4. Approaches Considered
- **Approach A (`StandardFonts.Symbol` + linear sub/superscripts):** 0 deps, selectable text, but can't stack fractions, roots, or matrices.
- **Approach B (`StandardFonts.Symbol` + lazy-loaded MathJax v4 SVG) — *Selected*:** Fast selectable vector glyphs for prose symbols + real textbook-quality typeset equations on demand with 0 initial bundle cost.
- **Approach C (B + `@pdf-lib/fontkit` + bundled TTF):** Solves all Unicode scripts, but adds fontkit + heavy TTF assets and larger PDFs.

## 5. Architecture & Key Decisions

### 5.1 Prose Unicode Symbols (`markdown-utils.ts` + `markdown-to-pdf.ts`)
- Embed `StandardFonts.Symbol` in `FontSet` — built-in PDF Type1 reference, zero embedded font bytes.
- Add `segmentTextForPdfFonts(raw)` in `src/operations/markdown/markdown-utils.ts`: splits text into `'winansi'` and `'symbol'` runs in priority order:
  1. WinAnsi (`Helvetica` / `Courier`)
  2. `StandardFonts.Symbol` (exact code-point set verified in `pdf-lib`) — `substitutedCount` is **not** incremented.
  3. `UNICODE_ASCII_FALLBACKS` — expand with `⚠: '[!]'`, `ℝ: 'R'`, `ℕ: 'N'`, `ℤ: 'Z'`, `ℂ: 'C'`, `ℚ: 'Q'`, `ə: 'e'`.
  4. `'?'` for any other unsupported character.
- Use `segmentTextForPdfFonts` in both `wrapSpans` (paragraphs, headings, lists, blockquotes, tables) and `code` blocks. Keep `sanitizeTextForWinAnsi` for `doc.setTitle(...)`.

### 5.2 Protecting `$...$` & `$$...$$` in Markdown Parsing (`markdown-engine.ts` + `markdown-types.ts`)
- Add a small `marked` math extension (`mathBlock` for `$$...$$`, `mathInline` for Pandoc/GitHub-style `$...$` — opening `$` not preceded by `\` or followed by whitespace; closing `$` not preceded by whitespace or followed by a digit, so `$5 and $10` is safe), enabled only when `{ math: true }`.
- Emit `<pre><code class="language-math">...</code></pre>` for display math and `<code class="language-math">...</code>` for inline math — both already pass `DOMPurify` + `sanitizeElementClass` with zero sanitizer relaxation.
- Extend `markdown-types.ts`:
  - `PdfInlineMathImage` (`bytes`, `widthPt`, `heightPt`, `valignPt`).
  - `PdfInlineSpan`: optional `math?: boolean` and `mathImage?: PdfInlineMathImage`.
  - `PdfBlock`: `{ kind: 'math'; tex: string; image?: PdfInlineMathImage }`.
  - `MarkdownToPdfResult`: `mathRenderedCount: number` and `mathFailedCount: number`.

### 5.3 Lazy-Loaded Offline MathJax v4 Renderer (`src/operations/markdown/markdown-math.ts`)
- **Packages:** `@mathjax/src` (`4.1.3`, `Apache-2.0`) + an offline SVG font package (`@mathjax/mathjax-stix2-font` or `@mathjax/mathjax-modern-font`, `Apache-2.0`).
- **Strict security & offline config:** Only `base` + `ams` TeX packages (no `html`, `href`, `require`, `autoload`), `maxMacros: 200`, `maxBuffer: 5 * 1024`, `SVG({ fontCache: 'none', fontData })` with no `fontURL` and dynamic loader disabled/pre-registered so zero network requests occur.
- **Rasterization & styling:** Converts MathJax `<svg>` (replacing `currentColor` with the active ink hex, transparent background) to high-DPI PNG (`3.5×` scale, capped by max edge `2200` / max pixels `6_000_000`) via blob URL + temporary `<canvas>`, with explicit `URL.revokeObjectURL` + `canvas.width = 0; canvas.height = 0` cleanup. Extracts `width`, `height`, and `vertical-align` (`ex` units) with `exPt = fontSize * 0.48`. Per-export cache keyed by `(display, colorHex, fontSize, tex)` deduplicates embedded `PDFImage` XObjects.
- **Fallback:** If MathJax throws or runs without DOM/Canvas (Node unit tests), increment `mathFailedCount` and render the equation as plain text via the `Symbol`-aware font path instead of failing the PDF.

### 5.4 Inline & Display Math Layout in `markdown-to-pdf.ts`
- **Display math (`kind: 'math'`):** Centered horizontally, scaled down if wider than `contentWidth`, paginated via `ensureHeight`.
- **Inline math (`span.mathImage`):** Pre-embed unique PNG bytes into `Map<Uint8Array, PDFImage>`. `wrapSpans` treats each inline math graphic as an atomic `PositionedPiece` with `width`, `height`, and `valign`, clamping to `maxWidth`. `WrappedLine` tracks `ascent` and `descent` so tall inline equations automatically expand line height without colliding with adjacent lines.
- **UI & Docs:** Update `docs/UI.md` (§6.6 & §10 copy table) with `"Math equations that couldn't be rendered were kept as plain text."`, update `collectPdfWarnings` in `src/pages/markdown-to-pdf.ts`, FAQ copy in `markdown-to-pdf.html`, `docs/TECH_STACK.md`, and `THIRD_PARTY_NOTICES.md`.

## 6. Left to the Builder
- Choosing between `@mathjax/mathjax-stix2-font` vs `@mathjax/mathjax-modern-font` with pre-registered static chunks based on measured Vite chunk size + zero-network verification.
- Tuning `exPt` scale (`~0.48 * fontSize`) and PNG oversampling (`3×`–`4×`).
