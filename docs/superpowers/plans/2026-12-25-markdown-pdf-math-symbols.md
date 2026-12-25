# Markdown to PDF Math & Symbol Rendering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render standalone Unicode math/Greek symbols via `StandardFonts.Symbol` (plus readable ASCII fallbacks) and typeset `$...$` / `$$...$$` / ```` ```math ```` LaTeX equations via a lazy-loaded, 100% offline MathJax v4 SVG renderer in `/markdown-to-pdf`.

**Architecture:** Split cleanly into four stages matching the existing Mermaid pipeline: (1) `StandardFonts.Symbol` per-glyph run segmentation in `markdown-utils.ts`; (2) a `marked` math tokenizer emitting DOMPurify-safe `<code class="language-math">` / `<pre><code class="language-math">` nodes without relaxing sanitization; (3) a lazy-loaded `markdown-math.ts` module wrapping MathJax v4 (`@mathjax/src` + offline SVG font, `fontCache: 'none'`, zero network requests) to rasterize equations to transparent high-DPI PNGs with `ex`-derived baseline metrics and per-export caching; and (4) inline/display graphic layout + fallback handling in `markdown-to-pdf.ts`.

**Tech Stack:** TypeScript 5.8 (strict, no `any`, no `!`), Vite 6 MPA, `marked`, `DOMPurify`, `pdf-lib` (`StandardFonts.Symbol`), `@mathjax/src` (`4.1.3`, Apache-2.0) + offline MathJax v4 SVG font (`Apache-2.0`), Node built-in `node:test`, Playwright E2E.

**Spec:** `docs/superpowers/specs/2026-12-25-markdown-pdf-math-symbols-design.md`

## Global Constraints
- Branch off `origin/dev` (`ccea679`) onto `feat/markdown-pdf-math-symbols` in a clean worktree; leave `/Users/omarhany/Code/Apps/Malaf` (`M AGENTS.md`) untouched; never push to `dev` or `main`.
- Strict TypeScript (`noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`), zero `any`, zero `!` non-null assertions (`AGENTS.md §5`).
- Initial app shell `≤ 500 KB` gzipped; every static asset `< 25 MiB`; MathJax strictly lazy-loaded only when math is present (`docs/TECH_STACK.md §4–5`).
- Zero CSP changes in `public/_headers` (`connect-src 'self'`, `font-src 'self'`, `img-src 'self' blob: data:`); zero external network requests.
- `docs/UI.md` updated before any UI/copy change (`AGENTS.md` Rule #2); verbatim JSON-LD/HTML FAQ parity in `markdown-to-pdf.html` (`tests/seo/seo-geo.test.ts`).
- Always call `URL.revokeObjectURL()` and zero temporary canvases (`width = 0; height = 0`).

## Review Focus
1. **Currency & prose `$` false positives:** `"Total is $5 and tax is $10 (save $2.50)"` and cross-paragraph `$5\n\n$10` must NOT tokenize as math or load MathJax (pinned in Task 2).
2. **Inline math inside tables, blockquotes, and tall lines:** Inline math in blockquotes must use `INK_MUTED`, inline math wider than a table column must scale to column width without overflowing borders, and tall inline fractions (`\frac{x_{1}}{2}`) must expand line height without colliding with neighboring lines (pinned in Task 4).
3. **Malformed LaTeX & TeX bombs:** Unclosed `$$`, syntax errors (`\frac{1}{`), and macro recursion (`\def\a{\a}\a`) must fail cleanly without hanging or crashing, incrementing `mathFailedCount` and falling back to readable text (pinned in Tasks 3 & 4).
4. **Offline CSP zero-network guarantee on rare glyphs:** Rendering `\mathbb{R}`, `\mathcal{O}`, `\sum_{i=1}^n`, and matrices in Chromium must make **0** external network requests and produce **0** CSP console errors (pinned in Task 6).
5. **Full `pdf-to-markdown` round-trip output:** Feeding `## Page 1`, `$x_{1}$`, `$\frac{x_{1}}{2}$`, `x²`, `ℝ`, `∑`, `η`, `∈`, `x_ə`, and `> ⚠ This page contains 1 image...` into `convertMarkdownToPdf` must produce **0** `?` characters and a valid PDF (pinned in Task 4).

---

### Task 1: `StandardFonts.Symbol` Run Segmentation & Expanded ASCII Fallbacks

**Files:**
- Modify: `src/operations/markdown/markdown-utils.ts`
- Modify: `src/operations/markdown/markdown-to-pdf.ts`
- Test: `tests/markdown/markdown-utils.test.ts`
- Test: `tests/markdown/markdown-pdf.test.ts`

**Interfaces:**
- Produces in `src/operations/markdown/markdown-utils.ts`:
  - `export type PdfFontKind = 'winansi' | 'symbol';`
  - `export interface PdfFontRun { fontKind: PdfFontKind; text: string; }`
  - `export function isPdfSymbolCodePoint(code: number): boolean`
  - `export function segmentTextForPdfFonts(input: string): { runs: PdfFontRun[]; substitutedCount: number }`

- [ ] **Step 1: Write failing unit tests in `tests/markdown/markdown-utils.test.ts` and `tests/markdown/markdown-pdf.test.ts`**
- [ ] **Step 2: Run tests to verify failure (`node --test tests/markdown/markdown-utils.test.ts tests/markdown/markdown-pdf.test.ts`)**
- [ ] **Step 3: Implement `isPdfSymbolCodePoint`, `segmentTextForPdfFonts`, and `StandardFonts.Symbol` switching in `markdown-utils.ts` and `markdown-to-pdf.ts`**
- [ ] **Step 4: Run `node --test tests/markdown/markdown-utils.test.ts tests/markdown/markdown-pdf.test.ts && npm run typecheck`**
- [ ] **Step 5: Commit `feat(markdown-pdf): render Unicode math and Greek glyphs with StandardFonts.Symbol`**

---

### Task 2: Safe `$...$` / `$$...$$` Math Tokenization & Block/Span Types

**Files:**
- Modify: `src/operations/markdown/markdown-types.ts`
- Modify: `src/operations/markdown/markdown-engine.ts`
- Modify: `src/operations/markdown/markdown-to-pdf.ts`
- Test: `tests/markdown/markdown-math.test.ts` (create)

**Interfaces:**
- Produces in `src/operations/markdown/markdown-types.ts`:
  - `export interface PdfInlineMathImage { bytes: Uint8Array; widthPt: number; heightPt: number; valignPt: number; }`
  - `PdfInlineSpan`: optional `math?: boolean;` and `mathImage?: PdfInlineMathImage;`
  - `PdfBlock`: `| { kind: 'math'; tex: string; image?: PdfInlineMathImage }`
  - `MarkdownToPdfResult`: `mathRenderedCount: number; mathFailedCount: number;`
- Produces in `src/operations/markdown/markdown-engine.ts`:
  - `export interface MarkdownParseOptions { math?: boolean; }`
  - `lexMarkdownTokens(markdown: string, options?: MarkdownParseOptions): Promise<Token[]>`
  - `parseMarkdownToSanitizedFragment(markdown: string, mode?: SanitizeMode, options?: MarkdownParseOptions): Promise<DocumentFragment>`

- [ ] **Step 1: Write failing tests in `tests/markdown/markdown-math.test.ts`** (inline math, display math, fenced math, currency safety, default `{ math: false }` unchanged).
- [ ] **Step 2: Run `node --test tests/markdown/markdown-math.test.ts` to verify failure**
- [ ] **Step 3: Implement math types, `marked` extension, and DOM/token block extraction**
- [ ] **Step 4: Run `node --test tests/markdown/markdown-math.test.ts tests/markdown/markdown-pdf.test.ts && npm run typecheck`**
- [ ] **Step 5: Commit `feat(markdown-pdf): protect inline and display LaTeX math spans during Markdown parsing`**

---

### Task 3: Lazy-Loaded Offline MathJax v4 SVG Renderer (`markdown-math.ts`)

**Files:**
- Modify: `package.json`, `package-lock.json`
- Modify: `docs/TECH_STACK.md`, `THIRD_PARTY_NOTICES.md`
- Create: `src/operations/markdown/markdown-math.ts`
- Test: `tests/markdown/markdown-math.test.ts`

**Interfaces:**
- Consumes: `PdfBlock`, `PdfInlineSpan`, `PdfInlineMathImage` from `src/operations/markdown/markdown-types.ts`; `assertNotAborted` from `src/operations/image/shared.ts`.
- Produces in `src/operations/markdown/markdown-math.ts`:
  - `export interface RenderedMathSvg { svg: string; widthEx: number; heightEx: number; valignEx: number; }`
  - `export interface MathRenderOptions { baseFontSize: number; primaryColorHex: string; mutedColorHex: string; linkColorHex: string; signal?: AbortSignal; renderSvg?: (tex: string, display: boolean) => Promise<RenderedMathSvg | null>; rasterizeSvg?: (svg: string, widthPt: number, heightPt: number, colorHex: string) => Promise<Uint8Array | null>; }`
  - `export interface MathRenderOutcome { blocks: PdfBlock[]; renderedCount: number; failedCount: number; }`
  - `export function hasMathContent(blocks: readonly PdfBlock[]): boolean`
  - `export function parseMathSvgMetrics(svg: string): RenderedMathSvg | null`
  - `export function renderTexToSvg(tex: string, display: boolean): Promise<RenderedMathSvg | null>`
  - `export function renderMathInPdfBlocks(blocks: readonly PdfBlock[], options: MathRenderOptions): Promise<MathRenderOutcome>`

- [ ] **Step 1: Install MathJax v4 (`@mathjax/src` + offline SVG font), verify offline zero-fetch, document in `docs/TECH_STACK.md` & `THIRD_PARTY_NOTICES.md`**
- [ ] **Step 2: Write failing tests in `tests/markdown/markdown-math.test.ts`**
- [ ] **Step 3: Run `node --test tests/markdown/markdown-math.test.ts` to verify failure**
- [ ] **Step 4: Implement `src/operations/markdown/markdown-math.ts`**
- [ ] **Step 5: Run `node --test tests/markdown/markdown-math.test.ts && npm run typecheck`**
- [ ] **Step 6: Commit `feat(markdown-pdf): add lazy-loaded offline MathJax v4 SVG renderer`**

---

### Task 4: Inline & Display Math PDF Layout in `markdown-to-pdf.ts`

**Files:**
- Modify: `src/operations/markdown/markdown-to-pdf.ts`
- Test: `tests/markdown/markdown-pdf.test.ts`

**Interfaces:**
- Consumes: `renderMathInPdfBlocks` from `src/operations/markdown/markdown-math.ts`.
- Produces: updated `renderPdfBlocksToPdf` and `convertMarkdownToPdf` supporting `kind: 'math'` blocks, inline `span.mathImage` pieces, and `mathRenderedCount` / `mathFailedCount`.

- [ ] **Step 1: Write failing tests in `tests/markdown/markdown-pdf.test.ts`** (display math XObject dedup, tall inline math + narrow table clamping, Node fallback counts, full `pdf-to-markdown` round-trip with 0 `?` chars).
- [ ] **Step 2: Run `node --test tests/markdown/markdown-pdf.test.ts` to verify failure**
- [ ] **Step 3: Implement pre-embedded math PNGs, `wrapSpans` atomic image pieces with `ascent`/`descent`, `drawWrappedLine` image drawing, `case 'math':`, and `convertMarkdownToPdf` wiring**
- [ ] **Step 4: Run `node --test tests/markdown/*.test.ts && npm run typecheck`**
- [ ] **Step 5: Commit `feat(markdown-pdf): lay out inline and display math graphics with baseline alignment`**

---

### Task 5: UI Contract (`docs/UI.md`), Warning Copy, and FAQ Parity

**Files:**
- Modify: `docs/UI.md` (FIRST per Rule #2)
- Modify: `src/pages/markdown-to-pdf.ts`
- Modify: `markdown-to-pdf.html`

- [ ] **Step 1: Update `docs/UI.md` (§6.6 & §10 copy table)**
- [ ] **Step 2: Surface `mathFailedCount` warning in `src/pages/markdown-to-pdf.ts` and update `markdown-to-pdf.html` featureList + FAQ parity**
- [ ] **Step 3: Run `npm run build && npm test` and verify bundle budgets (`≤ 500 KB` gzipped initial shell, `< 25 MiB` per asset)**
- [ ] **Step 4: Commit `docs(markdown-pdf): document math rendering and surface fallback warning`**

---

### Task 6: Playwright E2E Offline/CSP Verification

**Files:**
- Modify: `tests/e2e/markdown_tools_test.py`

- [ ] **Step 1: Add `verify_markdown_pdf_math_and_symbols` to `tests/e2e/markdown_tools_test.py`**
- [ ] **Step 2: Run `npm run build && npm test && python3 tests/e2e/markdown_tools_test.py`**
- [ ] **Step 3: Commit `test(e2e): verify offline LaTeX math and Unicode symbols in markdown-to-pdf`**
