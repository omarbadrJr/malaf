# Vite-File — Official Technology Stack (`TECH_STACK.md`)

> **Status:** Official baseline for Vite-File (`vite-file.omarbadr.tech`).  
> **Core Rule:** Vanilla TypeScript + Vite + UnoCSS + Canvas API + `pdf-lib` + PDF.js + Cloudflare Pages. Do **not** introduce React, Vue, Svelte, Preact, Astro, Next.js, or any other frontend framework.

---

## 1. Official Technology Stack

| Layer | Technology | Responsibility |
|---|---|---|
| **Language** | TypeScript (strict mode) | Application logic, processing pipelines, and type safety |
| **Build Tool & Routing** | Vite (Multi-Page App / static routes) | Dev server, per-tool static HTML entry points, production bundling, content-hashed assets |
| **Frontend UI** | Vanilla TypeScript + Semantic HTML | Modular UI components, accessible controls, keyboard interactions — zero frontend framework |
| **Styling** | UnoCSS + custom CSS tokens (`tokens.css`) | Utility-first responsive layout paired with `docs/BRAND.md` light/dark CSS variables |
| **Motion** | `animejs` | Choreographed hero entrance, staggered reveals, and interactive state transitions |
| **Hero 2D Physics** | `matter-js` *(lazy-loaded on homepage only)* | Interactive 2D physics simulation for the 6 hero tool-icon tiles after first paint/fonts/entrance (bypassed under `prefers-reduced-motion`) |
| **3D Operation Stage** | `three` *(lazy-loaded via dynamic `import('three')`)* | WebGL rendering of self-hosted `.glb` models during file operations (never loaded on homepage) |
| **Smooth Scroll** | `lenis` | Smooth page scrolling and anchor navigation (bypassed under `prefers-reduced-motion`) |
| **Typography** | Self-hosted WOFF2 (`@fontsource-variable/*`) | `Bricolage Grotesque`, `Figtree`, `JetBrains Mono` bundled locally (zero Google Fonts requests) |
| **File Handling** | Browser File API + `Blob` / Object URLs | Local file selection, drag-and-drop, previews, and client-side downloads |
| **Image Processing** | HTML5 Canvas API + `createImageBitmap` | Crop, resize, rotate, flip, JPEG/PNG/WebP conversion, and lossy quality control |
| **PDF Editing** | `pdf-lib` *(fallback: `@cantoo/pdf-lib`)* | Merge, split, reorder, rotate, delete pages, and images-to-PDF |
| **PDF Rendering** | `pdfjs-dist` (PDF.js) + self-hosted assets | Page previews, thumbnails, PDF-to-image export, and selectable text extraction for PDF-to-Markdown, with local worker, `cmaps/`, and `standard_fonts/` |
| **Markdown Processing** | Client-side Markdown parser + HTML sanitizer *(lazy-loaded on Markdown routes)* | Markdown to PDF, Markdown to HTML, live Markdown editor/preview, and HTML to Markdown (strictly sanitized against XSS) |
| **LaTeX Math (PDF)** | `@mathjax/src` + `@mathjax/mathjax-stix2-font` *(lazy-loaded in `/markdown-to-pdf` only)* | On-demand, 100% offline TeX-to-SVG rendering for `$...$`, `$$...$$`, and ```` ```math ```` equations (`fontCache: 'none'`, zero network requests) |
| **ZIP Packaging** | `fflate` (~8 KB gzipped, zero deps) | Client-side ZIP bundling for multi-file PDF/image exports |
| **Hosting & CDN** | Cloudflare Pages | Static hosting, GitHub auto-deployments, preview branches, custom domain (`vite-file.omarbadr.tech`) |

---

## 2. Optional / Deferred Dependencies (Post-MVP Only)

These are **not** installed in Phase 1–4 and require a dedicated technical spike (compatibility, bundle size, licensing, and device memory testing) before adoption:

- **HEIC / HEIF decoding:** A verified `libheif`-based WASM package loaded strictly on demand (never via implicit server upload).
- **AVIF encoding/decoding:** Deferred until a verified browser/codec path exists.
- **PDF raster downsampling / optimization:** Experimental pipeline; never claim `pdf-lib` alone compresses PDFs.

---

## 3. Technologies Explicitly Excluded (Do NOT Introduce)

Do **not** add any of the following for the MVP:

- **Frontend frameworks:** React, Vue, Svelte, Preact, Solid, Angular, Astro, Next.js, Nuxt, SvelteKit.
- **Animation / scroll libraries:** GSAP, Framer Motion, or additional scroll hijackers beyond `animejs` and `lenis` (all motion must honor `prefers-reduced-motion`).
- **Backend / server runtimes:** Node.js/Express API, Cloudflare Workers (for Vite-File), VPS, or dedicated servers.
- **Databases & remote storage:** PostgreSQL, SQLite/D1, Supabase, Firebase, Cloudflare R2, KV, Queues, or AWS S3.
- **Auth & tracking:** User accounts, login flows, OAuth, third-party analytics, or ad scripts.
- **Third-party font CDNs:** Google Fonts or external font hosts.

---

## 4. Performance & Bundle Budgets

| Asset Class | Target | Notes |
|---|---|---|
| **Initial app shell** | `≤ 500 KB` gzipped | Excludes lazy-loaded PDF/codec libraries |
| **PDF engines (`pdf-lib`, `pdfjs-dist`)** | Lazy-loaded on demand | Never loaded on image-only tool pages or homepage |
| **Per-asset file size** | `< 25 MiB` | Hard Cloudflare Pages per-asset deployment limit |
| **Service Worker / PWA** | Deferred | Avoids stale-cache failure modes in initial release |

---

## 5. Change-Control Policy

Before introducing **any** new library, build tool, framework, or infrastructure service, document:
1. **Why it is necessary** and what concrete problem it solves.
2. **Why the existing Vanilla TypeScript + Browser API stack cannot solve it** cleanly.
3. **Its impact** on bundle size, runtime memory, maintainability, privacy/CSP, and operational cost.

### Approved Additions

- **`three` (and `@types/three` devDependency):**
  1. **Why necessary:** Renders Vite-File's 10 self-hosted `.glb` 3D operation scenes (`docs/ANIMATION_SYSTEM.md`, `docs/3D_ASSETS.md`) during file processing.
  2. **Why Vanilla TS + Browser APIs cannot solve it cleanly:** Browsers have no native glTF 2.0 parser, PBR material/lighting pipeline, or scene-graph abstraction; writing a raw WebGL2 glTF engine by hand is disproportionate and error-prone.
  3. **Impact:** Strictly lazy-loaded via dynamic `import('three')` only on routes/operations that mount the 3D stage so the initial homepage bundle stays `≤ 500 KB` gzipped. Uses a single shared `WebGLRenderer` with explicit scene/resource disposal and automatic 2D fallback (`prefers-reduced-motion`, missing WebGL, or context loss). Self-hosted non-Draco `.glb` assets keep `public/_headers` CSP strict with zero external network requests.

- **`marked`, `dompurify`, and `turndown` (and `@types/turndown` devDependency):**
  1. **Why necessary:** Spec-compliant CommonMark/GFM parsing (`marked`), strict XSS-safe HTML sanitization (`dompurify`) before DOM preview mounting or export, and structured HTML-to-Markdown conversion (`turndown`) across `/markdown-to-pdf`, `/markdown-to-html`, `/markdown-editor`, and `/html-to-markdown`.
  2. **Why Vanilla TS + Browser APIs cannot solve it cleanly:** Hand-rolling CommonMark/GFM block/inline parsing, mutation-XSS-resistant HTML sanitization, and nested HTML-to-Markdown serialization in regex/DOM helpers is fragile and creates XSS risk on untrusted inputs.
  3. **Impact:** Strictly lazy-loaded via dynamic `import(...)` on Markdown tool routes only (`src/operations/markdown/markdown-engine.ts`), adding `0` bytes to the homepage, image, and PDF initial shells (`≤ 500 KB` gzipped). `turndown` excludes `@mixmark-io/domino` in browser builds via its `package.json` `browser` map, keeping Vite browser bundles minimal and CSP-compliant with zero network requests.

- **`mermaid` (and its `@mermaid-js/*` first-party packages, all MIT):**
  1. **Why necessary:** Renders fenced ` ```mermaid ` code blocks in `/markdown-to-pdf` (flowcharts, sequence diagrams, state diagrams, and other Mermaid grammars) into inline raster diagrams embedded in the exported PDF.
  2. **Why Vanilla TS + Browser APIs cannot solve it cleanly:** Mermaid is a multi-grammar parser and graph layout engine; reimplementing its diagram syntaxes and layout algorithms with Canvas/DOM APIs is disproportionate and error-prone.
  3. **Impact:** Strictly lazy-loaded via dynamic `import('mermaid')` inside `src/operations/markdown/markdown-mermaid.ts` only when a Markdown document actually contains a `mermaid` code block, adding `0` bytes to the homepage, image, PDF, and Markdown initial shells. Configured with `securityLevel: 'stricter'`, `imageLabels: false`, `suppressErrorRendering: true`, and `startOnLoad: false`; rendered SVG is rasterized to a PNG via a temporary blob URL and canvas with explicit cleanup, and render failures fall back to the original code block with an inline warning. All parsing and rendering run client-side with zero external network requests and no CSP changes; notices are recorded in `THIRD_PARTY_NOTICES.md`.

- **`matter-js` (and `@types/matter-js` devDependency, both MIT):**
  1. **Why necessary:** Drives the homepage hero's 2D physics-tile interaction — chamfered rounded-square icon tiles hovering at the top, releasing on scroll, bouncing off per-letter heading rects and DOM colliders, riding a downward-only viewport floor to rest on the tools heading, and supporting mouse grab/throw via spring constraints.
  2. **Why Vanilla TS + Browser APIs cannot solve it cleanly:** Implementing stable chamfered-polygon collision detection, iterative impulse/position resolution, resting friction damping, spring drag constraints, and sleep stability from scratch in Vanilla TS is disproportionate and bug-prone.
  3. **Impact:** Strictly lazy-loaded via dynamic `import('./animations/hero-physics.ts')` on the homepage only after `document.fonts.ready` and the `0.9s` entrance settle (or immediately on first scroll), keeping the initial homepage shell and all tool routes untouched (`≤ 500 KB` gzipped). Pure JS with zero `eval`, WASM, workers, or external requests (`public/_headers` CSP unchanged). Never fetched when `prefers-reduced-motion: reduce` is active; the rAF loop sleeps when idle for zero resting CPU cost. Notices recorded in `THIRD_PARTY_NOTICES.md`.

- **`@mathjax/src` and `@mathjax/mathjax-stix2-font` (v4.1.3, both Apache-2.0):**
  1. **Why necessary:** Typesets inline (`$...$`) and display (`$$...$$`, ```` ```math ````) LaTeX equations in `/markdown-to-pdf` (fractions, sums, integrals, roots, matrices, blackboard bold, calligraphic symbols) when documents come from `/pdf-to-markdown` or author math notes.
  2. **Why Vanilla TS + Browser APIs cannot solve it cleanly:** Full TeX math layout (box/glue metrics, extensible delimiters, stacked fractions, matrix alignment, optical script sizing, and glyph outlines) cannot be cleanly reimplemented with Canvas/DOM helpers, and `StandardFonts.Symbol` alone cannot stack fractions, roots, or matrices.
  3. **Impact:** Strictly lazy-loaded via dynamic `import(...)` inside `src/operations/markdown/markdown-math.ts` only when a Markdown document actually contains math tokens, adding `0` bytes to the homepage, image, PDF, and non-math Markdown initial shells (`≤ 500 KB` gzipped). Uses only the `base` and `ams` TeX packages (`maxMacros: 200`, `maxBuffer: 5120`), `SVG({ fontCache: 'none' })`, and statically registered STIX2 dynamic font chunks (`latin`, `shapes`, `dingbats`, `double-struck`, `calligraphic`, `arrows`, `greek`, `math`, `symbols`, `stretchy`, `accents`, `variants`, `upright`, `fraktur`, `script`, `sans-serif`, `monospace`) for 100% offline path-only SVGs with zero `fetch` calls, zero CDN font URLs, and no CSP changes. Rendered SVGs rasterize to transparent PNGs via temporary blob URLs and canvases with explicit cleanup; failures fall back cleanly to `Symbol`-segmented plain text with an inline warning. Notices recorded in `THIRD_PARTY_NOTICES.md`.
