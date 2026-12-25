# Malaf

**Free, local-first browser tools for images, PDFs, Markdown, and HTML.**

Crop, resize, convert, and compress images; merge, split, reorder, and convert PDFs; convert Markdown to PDF or HTML; edit Markdown; and turn HTML into Markdown. Everything runs in your browser — no file uploads, no accounts, and no watermarks.

- **Live app:** [malaf.omarbadr.tech](https://malaf.omarbadr.tech/)
- **Supported formats & limits:** [malaf.omarbadr.tech/supported-formats](https://malaf.omarbadr.tech/supported-formats)
- **Help & keyboard shortcuts:** [malaf.omarbadr.tech/help](https://malaf.omarbadr.tech/help)
- **Privacy policy:** [malaf.omarbadr.tech/privacy](https://malaf.omarbadr.tech/privacy)

---

## Why Malaf

- **Local processing:** File contents stay in your browser and are processed with Web APIs and bundled JavaScript libraries. There is no application backend, file storage, analytics, or advertising script.
- **No install, no account:** Malaf is a static multi-page site hosted on Cloudflare Pages. Each tool has its own URL.
- **Accessible by default:** Keyboard alternatives for drag-and-drop and page reordering, visible focus rings, screen-reader status updates, reduced-motion support, and light/dark themes.
- **Honest limits:** Encrypted PDFs, unsupported formats, and large-canvas limits are surfaced with clear messages instead of silent failures or unsupported claims. See [docs/SPEC.md](docs/SPEC.md) for the full scope and constraints.

## Tools

| Category | Tool | Route | What it does |
|---|---|---|---|
| Image | Crop Image | `/crop-image` | Freeform crop and preset aspect ratios (`1:1`, `4:3`, `16:9`, `3:2`), 90° rotation, horizontal/vertical flip, rule-of-thirds guides, keyboard nudging, and session undo/redo. |
| Image | Resize Image | `/resize-image` | Resize by exact pixels or percentage with aspect-ratio lock, proportional preview, upscaling notice, and session undo/redo. |
| Image | Convert Image | `/convert-image` | Convert between JPEG, PNG, and WebP with quality control and a background fill for transparent images exported to JPEG. |
| Image | Compress Image | `/compress-image` | Compress JPEG or WebP with adjustable quality and a live original-versus-compressed size comparison. Includes a lazy-loaded 3D operation stage that falls back to 2D. |
| PDF | Merge PDF | `/merge-pdf` | Combine multiple standard unencrypted PDFs into one file, with pointer or keyboard reordering. |
| PDF | Split PDF | `/split-pdf` | Extract selected page ranges into one PDF, split custom ranges, or split into one PDF per page as a client-side ZIP archive. |
| PDF | Reorder & Rotate | `/reorder-pdf` | Rearrange, rotate 90°, extract, or delete pages using a thumbnail grid with pointer drag or keyboard controls. |
| PDF | PDF to Images | `/pdf-to-images` | Render PDF pages to PNG or JPEG at configurable scales; single pages download directly and multi-page exports download as a ZIP. |
| PDF | Images to PDF | `/images-to-pdf` | Combine ordered JPG, PNG, or WebP images into one PDF with page-size and margin options. |
| Markdown & HTML | Markdown to PDF | `/markdown-to-pdf` | Convert `.md`/`.markdown` files or pasted text into selectable PDF text with a live paginated PDF.js preview, page size, margins, text scale, page numbers, and paper background presets. |
| Markdown & HTML | Markdown to HTML | `/markdown-to-html` | Export CommonMark/GFM Markdown to a standalone HTML document or embeddable HTML fragment after sanitization. |
| Markdown & HTML | Markdown Editor | `/markdown-editor` | Write Markdown with a live preview, formatting toolbar, word/character counts, `.md` download, and handoff to PDF or HTML export. |
| Markdown & HTML | HTML to Markdown | `/html-to-markdown` | Convert `.html`/`.htm` files or pasted HTML into clean GitHub-flavored Markdown with configurable heading style, bullet marker, and code-block style. |

The homepage at `/` provides category filtering across all tools. Informational routes include `/supported-formats`, `/help`, and `/privacy`.

## Privacy and security

- **On-device processing:** Files selected through the picker or drag-and-drop are processed in the browser tab. Temporary object URLs, canvases, and PDF.js document proxies are released when files are removed or a task finishes.
- **Cross-tool handoff:** Passing an output to another tool uses a single-slot ephemeral IndexedDB record plus a `sessionStorage` flag, deleted immediately on read or after 60 seconds.
- **Minimal local storage:** The light/dark/system theme preference is kept in `localStorage`. There are no cookies, accounts, or cross-site trackers.
- **Strict Content Security Policy:** `public/_headers` restricts scripts, fonts, images, and connections to the site's own origin (plus `blob:`/`data:` for local processing). Fonts and PDF.js worker assets are self-hosted; there are no third-party CDNs.
- **Untrusted input handling:** Markdown and HTML previews are sanitized with DOMPurify before mounting. Untrusted filenames and metadata are inserted with `textContent`, never raw `innerHTML`.

### Known limitations

- **Images:** JPG, PNG, and WebP are supported. HEIC/AVIF input and animated GIF editing are not supported. Canvas exports guard against mobile Safari's ~16.7 MP pixel-area limit and warn instead of producing blank images. If compressed output is larger than the original, Malaf reports the actual size rather than hiding the increase.
- **PDFs:** Standard unencrypted PDFs only. Password-protected PDFs are rejected with instructions to remove the password; Malaf does not bypass encryption. `pdf-lib` performs page structure edits and does not claim lossy PDF compression.
- **Markdown and HTML:** Input files are capped at 5 MB. Markdown to PDF uses the built-in Helvetica and Courier Latin-1 fonts; characters outside WinAnsi are replaced with ASCII fallbacks or placeholders. External image URLs are skipped rather than fetched.
- **Browsers:** Designed for current Chrome, Edge, Firefox, and Safari, including mobile Safari and Android Chrome. See [docs/QA_REPORT.md](docs/QA_REPORT.md) for the current automated results and manual cross-browser checklist.

## Tech stack

| Layer | Technology |
|---|---|
| Language | TypeScript 5.8 in strict mode (`noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`) |
| Build and routing | Vite 6 Multi-Page App — one static HTML entry per tool route |
| UI | Vanilla TypeScript and semantic HTML; no frontend framework |
| Styling | UnoCSS (`presetWind3`) with light/dark CSS custom properties in `src/styles/tokens.css` |
| Motion | Anime.js choreography and Lenis smooth scrolling, both honoring `prefers-reduced-motion`; lazy-loaded Three.js 3D operation stage with 2D fallback |
| Fonts | Self-hosted WOFF2 via Fontsource: Bricolage Grotesque, Figtree, and JetBrains Mono |
| Image engine | HTML5 Canvas API and `createImageBitmap` |
| PDF editing | `pdf-lib` |
| PDF rendering | `pdfjs-dist` with a self-hosted worker, `cmaps/`, and `standard_fonts/` |
| Markdown and HTML | `marked`, `DOMPurify`, and `turndown` (lazy-loaded on Markdown routes) |
| ZIP packaging | `fflate` (lazy-loaded client-side ZIP creation) |
| Hosting | Cloudflare Pages (`dist/` output, headers and redirects in `public/`) |

Dependency decisions and bundle budgets are documented in [docs/TECH_STACK.md](docs/TECH_STACK.md).

## Getting started

### Prerequisites

- Node.js 20 or newer and npm
- For end-to-end browser tests: Python 3, the `playwright` Python package, and Google Chrome

### Install and run locally

```bash
npm install
npm run dev
```

`npm install` runs `scripts/sync-pdfjs-assets.mjs`, which copies the PDF.js worker, character maps, and standard fonts from `node_modules/pdfjs-dist` into the git-ignored `public/assets/pdfjs/` directory. The script also runs automatically before `npm run dev` and `npm run build`.

Open the local URL printed by Vite (typically `http://localhost:5173`) and choose a tool, or visit a route directly, such as `/markdown-to-pdf` or `/merge-pdf`.

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Sync PDF.js assets and start the Vite development server. |
| `npm run build` | Run `tsc --noEmit` and build the production site into `dist/`. |
| `npm run preview` | Serve the production build locally. |
| `npm run typecheck` | Run the strict TypeScript check without emitting files. |
| `npm test` | Run Node unit tests for image, PDF, Markdown, and SEO modules. |
| `npm run sync:pdfjs` | Copy PDF.js worker, cmaps, and standard fonts into `public/assets/pdfjs/`. |

### End-to-end tests

The browser suites in `tests/e2e/` load the production build from `dist/`, apply the headers from `public/_headers`, and use Playwright with system Chrome:

```bash
npm run build
python3 tests/e2e/image_tools_test.py
python3 tests/e2e/pdf_tools_test.py
python3 tests/e2e/markdown_tools_test.py
python3 tests/e2e/public_readiness_test.py
```

Set `VITE_FILE_BASE_URL` to test an already-running preview server instead of the built-in static server.

## Project structure

```text
.
├── index.html                  # Homepage directory and tool search
├── *.html                      # Static HTML entry point for each tool and info route
├── docs/                       # Product, design, architecture, animation, and QA docs
├── public/
│   ├── _headers                # Cloudflare Pages CSP, security, and cache headers
│   ├── assets/models/          # Self-hosted GLB models for the 3D operation stage
│   ├── assets/pdfjs/           # Generated PDF.js worker, cmaps, and standard fonts (git-ignored)
│   └── ...                     # Robots, sitemap, llms.txt, logo marks, favicon, OG image
├── scripts/
│   └── sync-pdfjs-assets.mjs   # Copies PDF.js assets into public/
├── src/
│   ├── animations/             # Anime.js timelines, Lenis scroll, 3D operation system
│   ├── components/             # Shared accessible UI primitives
│   ├── operations/             # Pure processing engines: image/, pdf/, markdown/, shared/
│   ├── pages/                  # Per-route entry scripts
│   ├── styles/tokens.css       # Light/dark design tokens
│   ├── utils/                  # File handoff, formatting, ZIP helpers
│   └── main.ts                 # Homepage entry script
├── tests/
│   ├── fixtures/               # Sample images, PDFs, Markdown, and HTML
│   ├── image/ pdf/ markdown/ seo/  # Node unit tests
│   └── e2e/                    # Playwright browser suites
├── package.json
├── tsconfig.json
├── vite.config.ts              # Vite MPA inputs and clean-route middleware
└── uno.config.ts               # UnoCSS tokens and shortcuts
```

Processing engines in `src/operations/` are kept separate from DOM rendering in `src/components/` and `src/pages/`.

## Documentation

| Document | Covers |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Product scope, feature requirements, acceptance criteria, and limitations |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Client-side processing flow, Vite MPA routing, CSP, and Cloudflare Pages deployment |
| [docs/TECH_STACK.md](docs/TECH_STACK.md) | Official stack, dependency change control, and bundle budgets |
| [docs/UI.md](docs/UI.md) | UI contract: layout, components, states, approved copy strings, accessibility, and checklist |
| [docs/BRAND.md](docs/BRAND.md) | Visual identity, WCAG AA tokens, typography, voice, and design guardrails |
| [docs/ANIMATION_SYSTEM.md](docs/ANIMATION_SYSTEM.md) | Motion system and 3D operation stage |
| [docs/3D_ASSETS.md](docs/3D_ASSETS.md) | Self-hosted GLB model inventory and loading rules |
| [docs/QA_REPORT.md](docs/QA_REPORT.md) | Automated test results, bundle measurements, and cross-browser QA status |
| [AGENTS.md](AGENTS.md) | Repository workflow and implementation rules |

## Contributing

- Branch off `dev` using a descriptive prefix (`feat/...`, `fix/...`, `docs/...`), push the branch, and open a pull request into `dev`. Do not commit or push directly to `main` or `dev`.
- Reference linked issues with a closing keyword such as `Closes #71` so merging the pull request closes the issue automatically.
- Read [docs/UI.md](docs/UI.md) and [docs/BRAND.md](docs/BRAND.md) before any UI change, and run the UI checklist in `docs/UI.md §15`.
- Keep processing code decoupled from the DOM, respect strict TypeScript settings, and avoid new runtime dependencies unless [docs/TECH_STACK.md](docs/TECH_STACK.md) documents why Vanilla TypeScript and browser APIs cannot solve the problem cleanly.
- `main` promotes to production (`malaf.omarbadr.tech`) manually; `dev` is the integration branch.

Before opening a pull request, run:

```bash
npm run build
npm test
```

## Deployment

Cloudflare Pages builds the site with `npm run build` and publishes `dist/`.

- `main` deploys to [malaf.omarbadr.tech](https://malaf.omarbadr.tech/)
- `dev` deploys to the preview site
- `public/_headers` controls Content Security Policy, security headers, and caching
- Legacy host redirects (`vite-file.omarbadr.tech`, `vitefile.omarbadr.tech`, and `vitefile.pages.dev` → `malaf.omarbadr.tech`) are configured in Cloudflare Redirect Rules / Bulk Redirects (Cloudflare Pages `_redirects` only supports relative paths)

## License

**© Omar Hany Badr. All rights reserved.**

Malaf is **source-available, not open source**. The code is published so anyone can view and inspect it — for example, to verify that files really are processed locally in the browser. Viewing it grants no right to use it: no copying, running, hosting, modifying, distributing, or selling the software, in whole or in part, for any purpose, commercial or noncommercial, without the copyright holder's prior written permission. The only permitted uses are viewing the code here (including forking solely to propose a contribution back via pull request) and using the [Malaf website](https://malaf.omarbadr.tech/) itself as an end user. See [LICENSE](LICENSE) for the full terms.

Third-party dependencies, fonts, and bundled assets are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
