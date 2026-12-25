# Malaf — Brand Identity & Design System (`BRAND.md`)

> **Status:** Approved direction (`Malaf`), WCAG AA light/dark tokens verified, synced with official stack (`Vanilla TypeScript + Vite MPA + UnoCSS + Cloudflare Pages`).

---

## 1. Brand Core & Positioning

**Malaf** is a free, instant, 100% client-side browser utility for image editing, PDF manipulation, and Markdown conversion, built for students and everyday users. Every operation runs locally inside the user's browser — zero file uploads, zero accounts, zero watermarks, zero server round-trips.

- **Audience:** Students racing assignment deadlines, researchers wrangling PDFs, and general users who need quick, trustworthy file fixes without signing up or uploading personal documents to unknown servers.
- **Personality:** Playful, modern, crisp, and reassuring. Approachable without feeling childish; fast and tactile like a well-organized print-shop desk.
- **Visual World:** Crisp paper stationery meets a modern studio workbench — clean paper grounds, bold ink typography, tactile overlapping document shapes, and purposeful color coding for PDF vs. Image workflows.

### Copy & Voice
Lead with the concrete differentiator: **instant, private, local browser processing**. Avoid vague SaaS taglines like *"Your files. Your way."* or *"Elevate your workflow."*

- **Primary Hero Headline (Recommended):**
  > **Edit images, PDFs, and Markdown right in your browser.**
- **Hero Subcopy:**
  > Crop, compress, merge, split, and convert in seconds. Your files never leave your device — no uploads, no accounts, no watermarks.
- **Alternative Hero Headlines:**
  - *"Fast image & PDF tools that never upload your files."*
  - *"Fix your PDFs and images locally — zero uploads, zero sign-up."*
- **Microcopy Principles:**
  - Be direct and concrete (`"Drop a PDF or image here — processed locally"`, `"Merge 4 PDFs"`, `"Saved 68% (4.2 MB → 1.3 MB)"`).
  - Use plain verbs (`Merge`, `Split`, `Compress`, `Crop`, `Convert`, `Download ZIP`).
  - Never claim server-side magic; remind users subtly that processing happens on-device (`"Processed on your device. Never uploaded."`).

---

## 2. Logo — J2 Slit m

**Concept:** The `m` initial carrying the wordmark's own horizontal slit, a marigold segment sitting in the cut — a file, sliced and offset, still one thing. White glyph on a cobalt rounded-square tile (radius 25%).

- **Files:** Production marks in `public/`: `logo-mark.svg` (light symbol, `>= 32px`, e.g. README), `logo-mark-dark.svg` (dark symbol, `>= 32px`, e.g. README dark mode), `favicon.svg` (light small-size cut, `< 32px`, tabs and 28px headers), and `favicon-dark.svg` (dark small-size cut, `< 32px`, 28px headers and dark tabs). Favicon/app-icon bundle in `public/`: `favicon.ico`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `maskable-512.png`, and `site.webmanifest`. Brand-kit lockups and variants in `docs/assets/brand/` (not deployed to `dist/`): `logo-mark-dark.svg` (Midnight Cobalt Frame dark symbol), `logo-mark-mono.svg` (cobalt mono), `logo-horizontal.svg`, `logo-horizontal-dark.svg`, `logo-stacked.svg`, and `logo-wordmark.svg` (slit-cut wordmark, Bricolage Grotesque ExtraBold outlines — never retype).
- **Color (Light):** Cobalt `#2248E6` tile, white glyph, Marigold `#F7B93E` in the slit only.
- **Color (Dark — Midnight Cobalt Frame):** Deep midnight cobalt `#192438` (`--brand-soft`) rounded-square tile (`rx 56`), `10`-unit expanded `#669AFF` (`--brand-primary`, `6.75:1` on `#141311`) concentric frame, optically thinned `#F4F1EA` (`--text-primary`, `13.78:1` on `#192438`) slit `m`, and `#F2B94B` (`--cat-markdown`) marigold slit bar. Use the matching dark mark on dark UI surfaces (including automatic `data-theme="dark"` and `prefers-color-scheme: dark` switching) and `logo-horizontal-dark.svg` for on-dark lockups.
- **Minimum Size & Clearspace:** Symbol never below `16px` (small-size cut below `32px`); horizontal lockup `96px` wide minimum; clearspace = 1 × slit height (symbol: 1 × tile corner radius) on all sides.
- **Don'ts:** No stretch, recolour, rotate, shadows/gradients, rearranging lockup parts, or removing the slit/offset.

---

## 3. Color System (Light & Dark Modes)

All text and icon tokens are mathematically verified to pass **WCAG 2.1 AA (≥ 4.5:1)** on their paired surfaces.

> **Important Rule:** Bright playful accents (**Mint Sticker** `#4AD4A3`, **Marigold Sticker** `#F7B93E`) are **decorative fills only** (logo layers, badges with dark `#151821` ink, illustrations). They are **never** used for text or icons on light backgrounds.

### Light Mode Tokens (`:root`)

| Role | Token | Hex | Verified Contrast | Usage |
|---|---|---|---|---|
| **Ground** | `--bg-ground` | `#FBFBF9` | — | Page background (crisp warm-neutral paper, not cream) |
| **Surface** | `--bg-surface` | `#FFFFFF` | — | Tool cards, dropzones, dialogs, elevated panels |
| **Recessed** | `--bg-recessed` | `#F2F1EC` | — | Canvas mats, toolbar wells, inactive tabs |
| **Border Subtle** | `--border-subtle` | `#E3E1D8` | — | Card outlines, dividers |
| **Border Strong** | `--border-strong` | `#C5C2B6` | — | Inputs, dashed dropzone rest state |
| **Ink Primary** | `--text-primary` | `#151821` | `17.11:1` on ground | Headings, body copy, active labels |
| **Ink Muted** | `--text-muted` | `#525866` | `6.88:1` on ground · `6.30:1` on recessed | Secondary labels, helper text, metadata |
| **Brand Primary** | `--brand-primary` | `#2248E6` | `6.46:1` on ground · `6.69:1` w/ `#FFFFFF` | Primary buttons, focus rings, active links |
| **Brand Primary Hover** | `--brand-primary-hover` | `#1A39BD` | `8.59:1` w/ `#FFFFFF` | Primary button hover state |
| **Brand Soft Bg** | `--brand-soft` | `#EAEEFD` | — | Active dropzone highlight, selected state tint |
| **PDF Accent (Text/Icon)** | `--cat-pdf` | `#C93325` | `5.09:1` on ground · `5.56:1` (`#B42B1E`) on tint | PDF tool category accents & icons |
| **PDF Soft Bg** | `--cat-pdf-bg` | `#FDECEB` | — | PDF badge / icon container tint |
| **Image Accent (Text/Icon)** | `--cat-image` | `#0C7458` | `5.55:1` on ground · `6.27:1` (`#0A664D`) on tint | Image tool category accents & icons |
| **Image Soft Bg** | `--cat-image-bg` | `#E6F7F1` | — | Image badge / icon container tint |
| **Markdown Accent (Text/Icon)** | `--cat-markdown` | `#9A5600` | `5.46:1` on ground · `4.95:1` on tint | Markdown tool category accents & icons |
| **Markdown Soft Bg** | `--cat-markdown-bg` | `#FEF4DF` | — | Markdown badge / icon container tint |
| **Success (Text/Icon)** | `--status-success` | `#0E744F` | `5.58:1` on ground · `6.26:1` (`#0B6645`) on tint | Completion states, compression savings |
| **Success Soft Bg** | `--status-success-bg` | `#E6F6EF` | — | Success banners and pills |
| **Warning (Text/Icon)** | `--status-warning` | `#945600` | `5.65:1` on ground · `6.28:1` (`#854D00`) on tint | Large file / Safari canvas warnings |
| **Warning Soft Bg** | `--status-warning-bg` | `#FEF4DF` | — | Warning callouts |
| **Error / Destructive** | `--status-error` | `#C81E1E` | `5.54:1` on ground · `5.74:1` w/ `#FFFFFF` | Delete actions, corrupted file errors |
| **Error Soft Bg** | `--status-error-bg` | `#FDECEC` | `6.11:1` w/ `#B01A1A` | Error banners |
| **Decorative Mint** | `--sticker-mint` | `#4AD4A3` | `9.49:1` w/ `#151821` | Logo back-sheet, dark-ink pill stickers only |
| **Decorative Marigold** | `--sticker-marigold` | `#F7B93E` | `10.10:1` w/ `#151821` | Highlight stickers with `#151821` ink only |
| **Decorative Sticker Ink** | `--sticker-ink` | `#151821` | `9.49:1` on Mint · `10.10:1` on Marigold | High-contrast icon/ink paired with `--sticker-mint` and `--sticker-marigold` fills |

### Dark Mode Tokens (`[data-theme="dark"]` / `prefers-color-scheme: dark`) — Warm Inkstone Studio

| Role | Token | Hex | Verified Contrast | Usage |
|---|---|---|---|---|
| **Ground** | `--bg-ground` | `#141311` | — | Page background (warm charcoal inkstone matching light paper) |
| **Surface** | `--bg-surface` | `#1C1A17` | — | Tool cards, dropzones, dialogs, active track thumb |
| **Recessed** | `--bg-recessed` | `#26231F` | — | Canvas mats, toolbar wells, code blocks, `<kbd>` chips |
| **Border Subtle** | `--border-subtle` | `#332F29` | — | Warm stone 1px structural dividers and card outlines |
| **Border Strong** | `--border-strong` | `#736C61` | `3.58:1` on ground · `3.35:1` on surface · `3.01:1` on recessed | Inputs, dashed dropzone border, secondary button borders (WCAG 1.4.11) |
| **Ink Primary** | `--text-primary` | `#F4F1EA` | `16.46:1` on ground · `15.39:1` on surface · `13.87:1` on recessed | Headings, body copy, active labels |
| **Ink Muted** | `--text-muted` | `#B5AEA2` | `8.44:1` on ground · `7.89:1` on surface · `7.11:1` on recessed | Secondary copy, helper text, metadata |
| **Brand Primary** | `--brand-primary` | `#669AFF` | `6.75:1` on ground · `6.31:1` on surface · `5.68:1` on recessed · `6.96:1` w/ `#100F0D` | Primary buttons, links, active states, focus rings |
| **Brand Primary Hover** | `--brand-primary-hover` | `#85AFFF` | `8.73:1` w/ `#100F0D` | Primary button hover state |
| **Brand Primary Ink** | `--brand-primary-ink` | `#100F0D` | `6.96:1` on `#669AFF` · `8.73:1` on `#85AFFF` | High-contrast label inside dark primary buttons and scroll ribbon |
| **Brand Soft Bg** | `--brand-soft` | `#192438` | `5.65:1` w/ `#669AFF` · `13.78:1` w/ `#F4F1EA` | Active dropzone highlight, text selection, selected state tint |
| **PDF Accent** | `--cat-pdf` | `#FF8373` | `7.73:1` on ground · `7.23:1` on surface · `6.73:1` on tint | PDF category text/icons (warm vermilion-coral) |
| **PDF Soft Bg** | `--cat-pdf-bg` | `#331A16` | — | PDF badge / icon container tint |
| **Image Accent** | `--cat-image` | `#4FD6A8` | `10.18:1` on ground · `9.52:1` on surface · `8.26:1` on tint | Image category text/icons (jade-mint) |
| **Image Soft Bg** | `--cat-image-bg` | `#122B22` | — | Image badge / icon container tint |
| **Markdown Accent** | `--cat-markdown` | `#F2B94B` | `10.45:1` on ground · `9.77:1` on surface · `8.66:1` on tint | Markdown category text/icons (warm golden ochre) |
| **Markdown Soft Bg** | `--cat-markdown-bg` | `#2E2310` | — | Markdown badge / icon container tint |
| **Success** | `--status-success` | `#4FD6A8` | `9.52:1` on surface · `8.26:1` on tint | Completion states and compression savings |
| **Success Soft Bg** | `--status-success-bg` | `#122B22` | — | Success banners |
| **Warning** | `--status-warning` | `#F2B94B` | `9.77:1` on surface · `8.66:1` on tint | Caution callouts |
| **Warning Soft Bg** | `--status-warning-bg` | `#2E2310` | — | Warning banners |
| **Error / Destructive** | `--status-error` | `#FF7A70` | `7.31:1` on ground · `6.84:1` on surface · `6.42:1` on tint | Destructive actions & errors |
| **Error Soft Bg** | `--status-error-bg` | `#341816` | — | Error banners |
| **Decorative Mint** | `--sticker-mint` | `#38B289` | `7.20:1` w/ `#100F0D` | Calibrated solid studio-board mint for dark dropzone back sheet |
| **Decorative Marigold** | `--sticker-marigold` | `#DBA032` | `8.29:1` w/ `#100F0D` | Calibrated solid studio-board ochre for dark dropzone back sheet and hero swoosh |
| **Decorative Sticker Ink** | `--sticker-ink` | `#100F0D` | `7.20:1` on Mint · `8.29:1` on Marigold | High-contrast icon/ink paired with `--sticker-mint` and `--sticker-marigold` fills |

---

## 4. Typography & Privacy-First Font Loading

All fonts **must be self-hosted as local WOFF2 files** (via `@fontsource-variable/*` packages or static assets in `public/fonts/`). **Zero requests to Google Fonts or any third-party font CDN** — preserving Malaf's strict privacy promise and clean CSP.

| Role | Typeface | Package | Weights | Usage |
|---|---|---|---|---|
| **Display & Headings** | `Bricolage Grotesque` | `@fontsource-variable/bricolage-grotesque` | `600`, `700` | Wordmark, page titles (`h1`–`h3`), tool headers |
| **Body & UI** | `Figtree` | `@fontsource-variable/figtree` | `400`, `500`, `600` | Body text, buttons, labels, tooltips, dialogs |
| **Data & Readouts** | `JetBrains Mono` | `@fontsource-variable/jetbrains-mono` | `400`, `500` | Dimensions (`1920 × 1080`), file sizes (`1.42 MB`), percentages, keyboard shortcuts |

### Type Scale & Rules
- **Numeric alignment:** Apply `font-variant-numeric: tabular-nums` to all file sizes, page counts, zoom levels, and progress counters so numbers never jitter during updates.
- **Scale:**
  - `h1` (Landing Hero): `clamp(2rem, 4vw, 3rem)`, line-height `1.1`, tracking `-0.03em`, weight `700`
  - `h1` (Tool Page): `1.75rem`, line-height `1.2`, tracking `-0.02em`, weight `700`
  - `h2` (Section): `1.375rem`, line-height `1.25`, tracking `-0.015em`, weight `600`
  - `body`: `1rem` (`16px`), line-height `1.55`, weight `400`
  - `ui-sm`: `0.875rem` (`14px`), line-height `1.4`, weight `500`
  - `mono-meta`: `0.8125rem` (`13px`), line-height `1.35`, `tabular-nums`
- **No all-caps monospace eyebrows:** Use normal sentence-case pills or concise headings instead.

---

## 5. Layout, Elevation, Radius & Motion

### Surface Hierarchy
Malaf is an **Operate-first** utility: the tool workspace and dropzone are the hero, never buried below marketing fluff.
- **Container widths:** `1120px` max-width for landing/directory views; `1280px` max-width for active workbench editors (cropper, PDF page organizer).
- **Elevation:** Prefer crisp `1px solid var(--border-subtle)` borders over heavy drop shadows. Reserve subtle shadows (`0 8px 24px rgb(21 24 33 / 0.08)` in light mode) strictly for floating dialogs, popovers, and dragged PDF page thumbnails.
- **Border Radii:**
  - `--radius-sm: 6px` (inputs, chips, compact toolbar buttons)
  - `--radius-md: 10px` (buttons, tool cards, file rows)
  - `--radius-lg: 14px` (primary dropzone, modal dialogs)
  - `--radius-full: 9999px` (status pills, toggle switches)

### Motion
- **Smooth scrolling:** `lenis` (single instance, bypassed under `prefers-reduced-motion`, never blocking dialogs or keyboard navigation).
- **Choreographed motion:** `animejs` for coordinated hero entrance sequences, staggered tool/directory reveals, and interactive dropzone/filter transitions, paired with CSS transitions for lightweight hover/press states.
- **Easing & timing:** Smooth `cubic-bezier(0.22, 1, 0.36, 1)` curves (`120ms–180ms` for interactive feedback, `~1.6s` total for initial hero choreography). No exaggerated bounce or elastic overshoot.
- **Mandatory Reduced Motion:** All `animejs` timelines, `lenis` smoothing, floating desktop accents, and CSS transitions are bypassed or instant when `@media (prefers-reduced-motion: reduce)` is active.

---

## 6. Core Component Primitives

1. **Global Navigation:** Single sticky bar (`56px` height) with J2 Slit m logo + `Malaf` wordmark, concise category links (`Image Tools`, `PDF Tools`), and a `Light / Dark / System` theme toggle. No login button, no pricing link.
2. **Local-First Dropzone:** Dashed `2px` border (`--border-strong`) transitioning to solid `--brand-primary` with `--brand-soft` tint on drag-over; keyboard-activatable `<button>` / `<label>` with explicit accepted formats and a quiet privacy line (`"Processed on your device. Never uploaded."`).
3. **Tool Cards (Directory):** Clean flat cards (`--bg-surface`, `1px solid --border-subtle`) with category-tinted icon badge (`--cat-pdf-bg` or `--cat-image-bg`), direct verb title (`Merge PDF`, `Compress Image`), and a 1-line description.
4. **Buttons:**
   - **Primary:** `--brand-primary` fill, high-contrast ink (`#FFFFFF` light / `#100F0D` dark), `40px` min height, visible `2px` `:focus-visible` outline with `2px` offset.
   - **Secondary:** `--bg-surface` fill, `1px solid --border-strong`, `--text-primary` ink.
   - **Destructive:** `--status-error` fill or outline for irreversible clear/remove actions.

---

## 7. Refused Defaults (Anti-Slop Guardrails)

Every page and component must stay inside this contract. Explicitly **do not use**:
- Stripe blurple (`#635BFF`) or purple-to-blue gradients.
- `Inter` or `Plus Jakarta Sans` as default system fallbacks.
- Cream-and-terracotta or near-black-and-acid-green palettes.
- Centered hero over three generic feature cards with stock icons.
- Single accented/colored word inside headlines or gradient `bg-clip-text` headings.
- Decorative `01 / 02 / 03` step counters or all-caps monospace eyebrow labels.
- Third-party CDN font loads (Google Fonts) or unverified low-contrast pastel text.

---

## 8. Architecture & Technical Alignment (Synced with Spec)

> *Synced with `docs/TECH_STACK.md` and `docs/ARCHITECTURE.md`.*

- **UI & Routing Architecture:** **Vanilla TypeScript** + semantic HTML + UnoCSS paired with **Vite MPA** static per-tool routes (`/merge-pdf`, `/compress-image`, etc.) for SEO, fast first paint, and accessible interactive widgets (image cropper, dialogs, keyboard-accessible PDF page reordering) without introducing a frontend framework.
- **Zero-Server Privacy & CSP:**
  - All image and PDF processing executes strictly client-side.
  - Self-host all WOFF2 fonts, PDF.js Web Worker, `cmaps/`, and `standard_fonts/` for reliable academic/LaTeX/non-Latin PDF rendering.
  - Enforce strict Content Security Policy headers on Cloudflare Pages (`img-src 'self' blob: data:`, `worker-src 'self' blob:`, conditional `wasm-unsafe-eval` only if a WASM codec is bundled; zero third-party font or analytics origins).
- **Client-Side Packaging & Reliability:**
  - Multi-file exports packaged locally with `fflate` (ZIP).
  - `@cantoo/pdf-lib` retained as fallback if upstream `pdf-lib` hits edge cases on modern PDFs.
  - Guard against EXIF orientation issues on portrait phone photos and mobile Safari Canvas pixel-area (~16.7 MP) limits with clear `--status-warning` feedback.
