# Vite-File — System Architecture (`ARCHITECTURE.md`)

> **Status:** Official architectural baseline for Vite-File (`vite-file.omarbadr.tech`).  
> **Model:** 100% client-side static web application hosted on Cloudflare Pages. Zero application backend, zero server-side file storage.

---

## 1. High-Level Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                           User's Browser                                │
│                                                                         │
│  [Static HTML Route (/crop-image, /merge-pdf, ...)]                     │
│        │                                                                │
│        ▼                                                                │
│  [UI Layer — Vanilla TypeScript + Semantic HTML + UnoCSS]               │
│   • FileDropzone (click + drag-and-drop + keyboard)                     │
│   • Tool controls, live preview, accessible dialogs & status regions    │
│        │                                                                │
│        ▼ (Local File API — bytes never leave the device)                │
│  [Processing Core — Framework-Free TypeScript Modules]                  │
│   ├── Image Engine: Canvas API / createImageBitmap                      │
│   ├── PDF Structure Engine: pdf-lib (lazy-loaded)                       │
│   ├── PDF Render Engine: PDF.js + local Web Worker, cmaps, std fonts    │
│   └── Packaging: fflate client-side ZIP (lazy-loaded)                   │
│        │                                                                │
│        ▼                                                                │
│  [Output & Cleanup]                                                     │
│   • Blob → Object URL → Download (single file or .zip)                  │
│   • Explicit URL.revokeObjectURL() + canvas/PDF resource disposal       │
└─────────────────────────────────────────────────────────────────────────┘
          ▲
          │ HTTPS (Static HTML, JS, CSS, self-hosted WOFF2 & PDF.js assets)
          │
┌─────────┴───────────────────────────────────────────────────────────────┐
│               Cloudflare Pages (vite-file.omarbadr.tech)                │
│   • Built from GitHub (omarbadrJr/vite-file) via Vite                   │
│   • Custom subdomain CNAME (independent of apex Worker on omarbadr.tech)│
│   • Security & caching headers via public/_headers                      │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Routing & Static Page Model (Vite MPA)

Each tool is served as a dedicated static HTML route built by Vite's multi-page configuration (`vite.config.ts`):

- `/` — Directory homepage (browse/search tools, privacy summary, quick actions)
- `/crop-image`, `/resize-image`, `/convert-image`, `/compress-image` — Image workbench routes
- `/merge-pdf`, `/split-pdf`, `/reorder-pdf`, `/pdf-to-images`, `/images-to-pdf`, `/pdf-to-markdown` — PDF workbench routes
- `/markdown-to-pdf`, `/markdown-to-html`, `/markdown-editor`, `/html-to-markdown` — Markdown workbench routes
- `/privacy`, `/supported-formats` — Static informational pages

**Why Vite MPA:**
- Each tool page ships its own `<title>`, meta description, and semantic HTML for instant first paint and SEO.
- Code splitting is natural by route: image pages never download `pdf-lib` or `pdfjs-dist`; PDF pages lazy-load them only when needed.
- Zero client-side SPA router complexity.

---

## 3. Processing Engines & Module Separation

Processing logic lives in pure TypeScript modules under `src/operations/` *(planned, superseding `src/features/`)*, strictly decoupled from DOM rendering in `src/components/` and `src/pages/`.

### 3.1 Image Processing Engine (`src/features/image/`)
- **Pipeline:** `File` → validation → `createImageBitmap` (verifying EXIF orientation on portrait phone photos) → Canvas transform (crop, resize, 90° rotate, horizontal/vertical flip) → `canvas.toBlob(mime, quality)` → runtime MIME verification → downloadable `Blob`.
- **Safety Guards:**
  - **Runtime MIME check:** Verify `blob.type` matches the requested format (JPEG / PNG / WebP). Never mislabel fallback PNG bytes.
  - **Transparency compositing:** Composite transparent sources onto a user-selected background (default `#FFFFFF`) before JPEG export.
  - **Mobile Safari Canvas limit:** Check target pixel area (`width * height`) against safe ceilings (~16.7 MP on iOS Safari) before drawing; warn or prompt to resize rather than outputting a silent blank canvas.
  - **Metadata:** EXIF is stripped by default through Canvas re-encoding; do not claim metadata preservation.

### 3.2 PDF Processing Engine (`src/features/pdf/`)
- **Structure (`pdf-lib`, fallback `@cantoo/pdf-lib`):** Merge, split by page range, extract selected pages, reorder, rotate (90° increments), delete pages, and images-to-PDF.
- **Rendering (`pdfjs-dist`):** Render page previews, thumbnails, and PDF-to-PNG/JPEG exports on Canvas.
  - **Text extraction:** Use PDF.js `getTextContent()` locally for `/pdf-to-markdown`; preserve page boundaries in Markdown and report when the PDF has no selectable text. Scanned pages require OCR outside this tool.
  - **Self-hosted assets:** Bundle and serve PDF.js Web Worker, `cmaps/`, and `standard_fonts/` from `public/assets/pdfjs/` so academic, LaTeX, math, and non-Latin PDFs render accurately without external CDN fetches.
- **Multi-file packaging (`fflate`):** Bundle multi-page image exports and multi-PDF extractions into a single client-side `.zip` download by default to avoid browser multi-download blocks.
- **Error boundaries:** Catch encrypted/password-protected, malformed, or unsupported PDFs cleanly without crashing the page. Never attempt password bypass.

### 3.3 Responsiveness, Memory & Concurrency
- Start on the main thread for standard files; move heavy tasks into dedicated Web Workers (`src/workers/`) only when profiling demonstrates UI blocking.
- Feature-detect `OffscreenCanvas` with a standard Canvas fallback.
- Process batches **sequentially** by default to bound peak RAM usage.
- Always release object URLs (`URL.revokeObjectURL`), zero out temporary canvases (`canvas.width = 0; canvas.height = 0`), and destroy PDF.js document proxies (`pdfDoc.destroy()`) when tasks close or files are removed.

### 3.4 3D Operation Animation System
- Decoupled 3D operation stage (`src/animations/3d/`) using lazy-loaded Three.js + Anime.js v5, bridged to `src/operations/` via `ProgressBridge` and hosted by `src/components/operation-animation.ts`.
- Uses a single shared `WebGLRenderer`, explicit scene/resource disposal, muted-by-default Web Audio synthesis, automatic 2D + `prefers-reduced-motion` fallbacks, and never delays downloads.
- Flagship reference implementation is live on `/compress-image` (`compress-image.html` + `src/pages/compress-image.ts`). See `docs/ANIMATION_SYSTEM.md` and `docs/3D_ASSETS.md` for details.

---

## 4. Suggested Repository Structure

```text
vite-file/
├── AGENTS.md                    # Agent rules (read first)
├── docs/
│   ├── BRAND.md                 # Visual identity, WCAG AA tokens, typography, copy
│   ├── UI.md                    # UI development contract (read before any UI change)
│   ├── SPEC.md                  # Product & technical specification
│   ├── TECH_STACK.md            # Official stack & excluded technologies
│   ├── ANIMATION_SYSTEM.md      # Planned Three.js + Anime.js v5 3D operation stage
│   ├── 3D_ASSETS.md             # GLB model inventory, loading & caching rules
│   └── ARCHITECTURE.md          # This document
├── 404.html                     # Custom HTTP 404 page (disables Cloudflare Pages SPA fallback)
├── public/
│   ├── _headers                 # Cloudflare Pages CSP, crawler & cache headers
│   ├── robots.txt               # Search & AI search/GEO crawler permissions + sitemap link
│   ├── sitemap.xml              # Canonical XML sitemap (18 indexable HTML routes)
│   ├── llms.txt                 # Concise llmstxt.org summary for AI assistants & crawlers
│   ├── llms-full.txt            # Detailed Markdown product & tool reference for GEO
│   ├── favicon.svg              # J2 Slit m small-size cut
│   └── assets/
│       ├── models/              # Planned location for lazy-loaded .glb models
│       └── pdfjs/               # Self-hosted PDF.js worker, cmaps/, standard_fonts/
├── src/
│   ├── pages/                   # Vite MPA static entry points
│   ├── animations/              # Existing 2D Anime.js/Lenis modules + planned 3d/
│   ├── components/              # Reusable Vanilla TS UI primitives (Dropzone, FileList, Dialog, Toast)
│   ├── operations/              # Planned (superseding src/features/): image, pdf, markdown engines
│   ├── workers/                 # Dedicated Web Workers (introduced when profiled)
│   ├── utils/                   # File validation, ZIP (fflate), download, object-url, errors
│   └── styles/                  # tokens.css (from docs/BRAND.md) + UnoCSS setup
├── tests/                       # Fixtures, unit tests, and cross-browser e2e tests
├── package.json
├── tsconfig.json
├── vite.config.ts
└── uno.config.ts
```

---

## 5. Privacy, Security & Content Security Policy

- **Local-only file handling:** User file bytes, filenames, and metadata are never transmitted to any server, analytics tool, or third-party origin.
- **Untrusted input hygiene:** Validate actual decoding/parsing (never trust extensions or MIME headers alone); always escape filenames and metadata before inserting into the DOM (use `textContent`, never raw `innerHTML`).
- **Cloudflare Pages `_headers` (baseline CSP):**
  - `default-src 'self'`
  - `script-src 'self'` *(add `'wasm-unsafe-eval'` only if/when a WASM codec such as HEIC is explicitly enabled)*
  - `style-src 'self' 'unsafe-inline'` *(tighten once styles are fully extracted)*
  - `font-src 'self'` *(all WOFF2 fonts self-hosted)*
  - `img-src 'self' blob: data:` *(local previews & canvas exports)*
  - `worker-src 'self' blob:` *(PDF.js and local Web Workers)*
  - `connect-src 'self'` *(no external API or analytics beacons)*
  - `object-src 'none'; base-uri 'self'; frame-ancestors 'none'`

---

## 6. Infrastructure & Deployment (Cloudflare Pages)

- **Repository:** `https://github.com/omarbadrJr/vite-file`
  - `main` → Production deployment (`https://vite-file.omarbadr.tech`)
  - `dev` → Preview deployment (`https://dev.vitefile.pages.dev`)
- **Build Configuration:**
  - Build command: `npm run build` (`tsc --noEmit && vite build`)
  - Output directory: `dist`
- **Domain Routing (`omarbadr.tech` coexistence):**
  - Apex `omarbadr.tech` remains served by its existing Cloudflare Worker.
  - `malaf.omarbadr.tech` is the canonical **Custom Domain** on the `vitefile` Cloudflare Pages project (proxied `CNAME` → `vitefile.pages.dev`, automatic HTTPS). Legacy hosts (`vite-file.omarbadr.tech`, `vitefile.omarbadr.tech`, and `vitefile.pages.dev`) 301-redirect to `https://malaf.omarbadr.tech` via Cloudflare Redirect Rules / Bulk Redirects (Cloudflare Pages `public/_redirects` only supports relative paths).
  - Static `404.html` ensures Cloudflare Pages returns HTTP `404` (`X-Robots-Tag: noindex, follow`) on missing routes/assets rather than falling back to `index.html` with `200 text/html`.
  - Verify the apex Worker does not define a wildcard `*.omarbadr.tech/*` route that would intercept the `vite-file` subdomain.
- **Caching:**
  - Content-hashed JS/CSS/font assets under `/assets/*`: `Cache-Control: public, max-age=31536000, immutable`.
  - Unhashed static assets under `/assets/models/*` (and `/assets/pdfjs/*`) must use a separate revalidated `Cache-Control` rule or versioned filenames rather than inheriting the 1-year `immutable` header intended for Vite's content-hashed bundles.
  - HTML routes: standard revalidation so deployments propagate immediately.

---

## 7. Architectural Principles

1. **Browser-first architecture** — client-side processing by default.
2. **Zero unnecessary backend infrastructure** — no servers, databases, R2, or auth for MVP.
3. **Strict separation of concerns** — keep DOM UI independent of image/PDF processing modules.
4. **Strict TypeScript** — typed inputs, outputs, and error states across all pipelines.
5. **Lazy-load heavy engines** — keep the initial shell fast and small.
6. **Accessible by default** — semantic HTML, keyboard alternatives for drag-and-drop and page reordering, visible focus rings, screen-reader live regions, and `prefers-reduced-motion`.
7. **Honest limitations** — verify runtime browser capabilities, surface memory/size warnings clearly, and never fabricate progress or promise unsupported formats.
