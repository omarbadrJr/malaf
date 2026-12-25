# Malaf — UI Development Contract (`docs/UI.md`)

> **Read this file before any UI work.** That means any change to HTML, CSS, UnoCSS classes, `src/components/`, page entries, copy, icons, or motion. If what you need isn't covered here, add it here first (a new pattern, token, or string), then build it. Finish every UI task by running the checklist in §15.

---

## 1. Sources and precedence

- `docs/BRAND.md` owns identity: colors and tokens, fonts, logo, voice. Never change a token value only in code. Change `docs/BRAND.md`, `src/styles/tokens.css`, and `uno.config.ts` together.
- This file owns how the UI is built: layout, page anatomy, components, states, copy strings, icons, motion, accessibility.
- `docs/SPEC.md` owns what the product does and promises. UI copy never claims more than SPEC allows.
- On conflict: BRAND.md wins on tokens and identity; this file wins on layout, components, and microcopy; SPEC wins on product truth.

---

## 2. What Malaf's UI is

- An **Operate** product. People arrive to finish one task (crop, merge, convert). The tool is the hero; marketing is one headline.
- Visual world: paper stationery on a studio workbench. Paper-white grounds, solid ink type, flat surfaces with crisp 1px edges, and color that always means something (action, category, or status).
- **One signature detail, used only in the dropzone:** a playful layered paper stack behind the homepage dropzone echoing the layered-file motif — Mint (`--sticker-mint`) tilted −2.2° at bottom-left and Marigold (`--sticker-marigold`) tilted +1.8° at top-right (decorative fills only, zero text on them, motionless under `prefers-reduced-motion`). Everything else stays quiet and precise.
- Honest by default: no fake progress, no unverified claims, nothing shown as working before it works.

---

## 3. Tokens in practice

Use only the semantic classes mapped in `uno.config.ts`:

| Need | Class |
|---|---|
| Page background | `bg-ground` |
| Card, panel, dropzone | `bg-surface` |
| Canvas mat, wells, inactive tabs | `bg-recessed` |
| Hairline, divider | `border-borderSubtle` |
| Input or dropzone dashed edge | `border-borderStrong` |
| Body text, headings | `text-ink` |
| Secondary text | `text-muted` |
| Primary action fill | `bg-brand`, hover `bg-brandHover`, label `text-brandInk` |
| Selected or drag-over tint | `bg-brandSoft` |
| Image category | `text-image`, `bg-imageBg` |
| PDF category | `text-pdf`, `bg-pdfBg` |
| Markdown category | `text-markdown`, `bg-markdownBg` |
| Status | `text-success` / `bg-successBg`, `text-warning` / `bg-warningBg`, `text-error` / `bg-errorBg` |
| Decorative sticker fills | `bg-stickerMint`, `bg-stickerMarigold`, paired with `text-stickerInk` |

Rules:
- No hex values, `rgb()`, or Tailwind palette colors (`blue-600`, `gray-*`) in markup or TS. The only exception is the `theme-color` meta tags in §6.1.
- **Opacity modifiers don't work on these tokens.** `bg-ground/95` builds to an opaque color because the tokens are `var()` values. If you need transparency, add a token or use `color-mix()` in CSS.
- Mint and Marigold (`--sticker-*`) are fills only, always with `text-ink` or `--brand-primary-ink` on top (light mode uses `#4AD4A3` / `#F7B93E`, dark mode uses calibrated solid `#38B289` / `#DBA032` fills with zero opacity reduction). Never use them for text or icons on light grounds.
- Primary button labels use `--brand-primary-ink` (white in light, `#100F0D` in dark). Add `brandInk: 'var(--brand-primary-ink)'` to `uno.config.ts` the first time a button needs it.
- Radii: `rounded-[6px]` for inputs, chips, and compact buttons; `rounded-[10px]` for buttons, rows, and cards; `rounded-[14px]` for the dropzone and dialogs; `rounded-full` for pills and switches. When a class string repeats 3+ times, add a shortcut in `uno.config.ts`.
- Shadow (`--shadow-float`) only on things that float: dialogs, popovers, toasts, a page thumbnail while it's dragged. Never on resting cards.

---

## 4. Typography

Faces (self-hosted, already imported in `src/main.ts`): `font-display` is Bricolage Grotesque (headings, wordmark); `font-sans` is Figtree (everything else); `font-mono` is JetBrains Mono (only numbers people read or compare).

| Role | Classes |
|---|---|
| Hero h1 (homepage only) | `font-display font-bold text-[clamp(2.8rem,7vw,5.25rem)] leading-[0.96] tracking-[-0.04em] text-balance` |
| Tool page h1 | `font-display font-bold text-[1.75rem] leading-[1.2] tracking-[-0.02em] text-balance` |
| Section h2 | `font-display font-semibold text-[1.375rem] leading-[1.25] tracking-[-0.015em]` |
| Row or card title h3 | `font-display font-semibold text-base` |
| Body | `text-base leading-[1.55]` |
| UI small (labels, buttons) | `text-sm font-medium` |
| Readouts (sizes, dimensions, %) | `font-mono text-[0.8125rem] tabular-nums` |

Rules:
- Mono is for values a user reads or compares (`1920 × 1080`, `4.2 MB → 1.3 MB`, `−68%`, `Page 3 of 12`) and editable or read-only Markdown/HTML code/source panes (`text-[0.875rem] leading-[1.6]`). Never for labels, captions, domains, or decoration.
- `tabular-nums` on every number that updates or sits in a column.
- No all-caps labels, no letter-spaced eyebrows, no single word set apart by color or italic in a headline, no gradient text.
- Casing: tool names are product names in Title Case (`Merge PDF`, `Compress Image`). Everything else is sentence case: headings (`Image tools`), buttons (`Choose files`, `Download ZIP`), labels.
- Use `…` not `...`, and `×` for dimensions. Put a non-breaking space between a number and its unit (`4.2&nbsp;MB`).

---

## 5. Layout

- Containers: `max-w-[1120px]` for the homepage and info pages; `max-w-[1280px]` for tool workbenches; `max-w-[68ch]` for reading text. Horizontal padding is `px-4 sm:px-6`.
- Breakpoints: UnoCSS defaults (`sm` 640, `md` 768, `lg` 1024). Design mobile first; test at 375px, 768px, and 1280px.
- Spacing scale (4px base): 4, 8, 12, 16, 24, 32, 48, 64, 96. Use 4–16 inside a component, 24–32 between groups, and 48–96 between page sections. Vary spacing by importance; don't give every section the same gap.
- Header: 56px (`h-14`), sticky, solid `bg-ground`, with a bottom `border-borderSubtle`. No blur, no transparency.
- One level of containment. No cards inside cards.
- Anchor targets under the sticky header need `scroll-mt-20`.

---

## 6. Page anatomy

### 6.1 Global shell (every page, identical markup)
1. A skip link as the first focusable element: "Skip to content" → `#main`, visible on focus.
2. Header: logo container (`.site-logo-mark`, `28px × 28px`, `aria-hidden="true"`) holding `/favicon.svg?v=5` (`.site-logo-light`) and `/favicon-dark.svg?v=5` (`.site-logo-dark`), switched with zero flash and zero layout shift via `opacity`/`visibility` under `:root[data-theme="dark"]` and `@media (prefers-color-scheme: dark)` when `:not([data-theme="light"])` (both remain pre-decoded for radial View Transitions), followed by the wordmark `Malaf` (`font-display font-bold text-[1.25rem] tracking-[-0.025em]`, `translate="no"`), linking to `/`. Then the nav links `Image tools`, `PDF tools`, and `Markdown tools`, then the theme switch (§7.10).
3. `<main id="main" tabindex="-1">` so activating the skip link moves keyboard focus directly into `<main>` across browsers.
4. Footer (`data-site-footer`): single-row responsive bar (`flex-col sm:flex-row sm:items-center sm:justify-between`) with `"Files are processed in your browser and never uploaded."` on the left and a `<nav aria-label="Footer">` holding the 4 links (`Privacy` → `/privacy`, `Supported formats` → `/supported-formats`, `Help` → `/help`, `Contact` → `/help#contact`) on the right. No link columns, no newsletter, no social icons.
5. `<head>`: `<meta name="theme-color" content="#FBFBF9" media="(prefers-color-scheme: light)">`, `<meta name="theme-color" content="#141311" media="(prefers-color-scheme: dark)">`, `<meta name="robots" ...>`, per-page `<title>`, `<meta name="description">`, `<link rel="canonical" href="https://malaf.omarbadr.tech/...">`, Open Graph (`og:*`) + Twitter (`twitter:*`) tags, the favicon (`/favicon.svg?v=5`, synced synchronously to `/favicon-dark.svg?v=5` in dark mode by `/theme-init.js` and on theme changes by `theme-switch.ts`), `<script type="application/ld+json">` `@graph` structured data (`WebSite`, `WebApplication`, `BreadcrumbList`, and `FAQPage` matching visible page copy verbatim; data-only JSON-LD blocks, never executable inline JS), and `<script src="/theme-init.js"></script>` placed before the module script. The theme script must be synchronous and external, because the CSP blocks inline scripts; that way a saved theme applies before first paint.

### 6.2 Homepage (`/`)
Sections, in this order and nothing else:
1. **Hero Stage.** `mx-auto max-w-[960px] text-center`. Oversized 3-line kinetic display `h1` with a drawable accent underline swoosh and concise subcopy (`max-w-[54ch] mx-auto`) from §10, directly above the **Giant Focal Dropzone** (`max-w-[780px] mx-auto`, `min-h-[328px] sm:min-h-[336px]`, `rounded-[18px]`) flanked by the Mint and Marigold tilted back sheets (which fan outward as you scroll), with a magnetic Cobalt Ink `"Choose a file"` CTA visual, three category format chips (`JPG, PNG, WebP` / `PDF` / `MD, HTML`), and the privacy line below. Four decorative floating studio file cards (`JPG`, `CROP`, `PDF`, `MD`, `aria-hidden="true"`, `pointer-events-none`, `z-0`, `hidden sm:block`) sit in the outer hero corners connected by subtle SVG drafting arcs, framing the headline and dropzone clear of the six physics tiles. Six tilted rounded-square icon tiles (`border-radius: 25%`, `1px` `--border-subtle` border, `--shadow-float`, icon centered at `56%`, hand-tuned `--x`/`--y`/`--s`/`--rot` CSS custom properties per breakpoint; `76px–124px` desktop, `42px` mobile with the middle pair hidden below `sm`, kept clear of the dropzone interactive area, base rotations `−12°` to `+10°`) frame the dropzone (`Image`, `Crop`, `Markdown` on the left; `PDF`, `Compress`, `Merge` on the right), mounted with Malaf's custom `src/components/icons.ts` glyphs in Malaf identity colors (`bg-stickerMint text-stickerInk`, `bg-brand text-brandInk`, `bg-stickerMarigold text-stickerInk`, `bg-pdfBg text-pdf`, `bg-imageBg text-image`, `bg-surface text-pdf`). Originals remain hidden position markers once the lazy-loaded Matter.js physics overlay (`hero-physics.ts`) mounts clones in `.hero-physics-layer` (`aria-hidden="true"`, `pointer-events: none` except tile grab areas, touch excluded). Subtle SVG drafting arcs sit behind the stage.
2. **After a drop.** The dropzone's content is replaced by a panel showing either the single file (truncated name, size, and kind) or multiple selected files of the same kind (file count, total size, a compact scrollable list of file rows with individual `Remove` buttons, and an `Add more files` action). Matching tools appear as tool rows (§7.3) filtered by count (2+ PDFs match `Merge PDF`; 2+ images match `Images to PDF`, with a plain-language note explaining single-file tools), alongside a secondary button `"Choose a different file"` / `"Choose different files"`. Unsupported or mixed-kind batches show an inline error or warning without silently losing valid files. Selected files reach the tool page via the ephemeral IndexedDB + `sessionStorage` handoff in `src/utils/file-handoff.ts` (§13 item 4).
3. **Pinned Scroll-Driven Workflow Stage (`#how-it-works`).** Between the hero and the directory: on desktop (`lg:h-[210vh]` outer container with a sticky `lg:top-14 lg:h-[calc(100dvh-3.5rem)]` stage; un-pinned cleanly on mobile and under `prefers-reduced-motion`), an oversized kinetic background watermark glides horizontally while Anime.js v5 `onScroll` scrubs `svg.createDrawable`, `svg.createMotionPath`, a rotating engine ring, and a drawable export checkmark across the 3 narrative lines (*Drop any file locally → Process right in memory → Save straight to disk*).
4. **Kinetic Scroll Ribbon.** A full-bleed tilted Cobalt Ink band bridging the storytelling stage into the directory with scroll-scrubbed horizontal typography.
5. **Tool directory.** `mx-auto max-w-[1120px]`. Opens with an interactive **category filter bar** (`All tools`, `Images`, `PDF`, `Markdown`) and a labelled **live search input** (`type="search"`, placeholder `Search tools`, search glyph on the left, a `Clear search` button on the right when non-empty) so users can browse all sections, focus on one category, or filter tool rows live by tool name and keywords. Search and category filters combine: a row shows only when it matches both the active category and every search word, sections with zero matching rows hide, section counts update to the visible row count (`2 tools`), and clearing the search restores all rows for the active category. When nothing matches, an empty state (`No matching tools` + `Clear search`) appears below the filter bar. Each category section (`Image tools`, `PDF tools`, `Markdown tools`) has a bold color-anchored header (short `24px × 6px` rounded category bar + `h2` + plain count such as `4 tools`), followed by clean 2-column tool rows (`sm:grid-cols-2`) pre-rendered statically inside `[data-tool-list]` in `index.html` (so non-JS search and AI crawlers index every tool link immediately) and hydrated with inline SVG icons and subtle 3D tilt-up entrances by `src/main.ts`.

No stats strip, testimonials, "how it works" steps, feature cards, pricing, or FAQ.

### 6.3 Tool page (`/crop-image`, `/merge-pdf`, …)
Top block (always shown): the h1 tool name, one sentence on what the tool does, and the formats and key limits in muted text written as sentences. Example: "Works with JPG, PNG and WebP. Very large photos (over about 16.7 MP) may not open on iPhone."

The page has three states:

| State | Desktop (≥1024px) | Mobile |
|---|---|---|
| Empty | Large dropzone in a `max-w-[720px]` column, formats and limits under it | Same, full width |
| Working | Two columns. Left: preview on a `bg-recessed` mat (flex-1, min-height 60vh). Right: a 320px settings panel (`bg-surface`, left border) with the primary action pinned to its bottom | Preview on top, settings below in normal flow, primary action in a sticky bottom bar (`pb-[calc(0.75rem+env(safe-area-inset-bottom))]`) |
| Done | The result card (§7.7) replaces the settings panel; the preview shows the output | Result card below the preview |

- The original file stays available until the user downloads or clicks `Start over`.
- On `/pdf-to-images`, the settings panel renders four always-visible resolution presets (`Fast & small`, `Balanced` default, `High`, `Ultra`) in a 2-column radio grid (`grid-cols-2 gap-1.5`) using plain-language labels only (DPI values stay in code, never as primary UI text) and a small non-color radio indicator inside each option. Directly below the presets, a stacked live `font-mono tabular-nums` `Output size` readout shows either one dimension when all target pages match or the smallest-to-largest range plus page count, updating immediately when preset or page range changes. PNG format helper text reads `Best for text and documents`; JPEG reads `Smaller file` and reveals the `Image quality` slider (`10–100%`, default `95%`). Before conversion, preflight checks every target page against the device tier limit (`50 MP` desktop, `16.7 MP` touch-primary mobile) and disables any preset exceeding the limit with readable full-opacity styling (`border-dashed`), collapsing redundant non-selected reasons into one concise line linked via `aria-describedby`. If the selected/default preset is unavailable, a single inline error alert sits directly under the preset grid with a one-tap switch button inside it — never switching silently. The `Pages` control appears only for multi-page PDFs, and range input includes persistent helper text plus `aria-invalid` / `aria-describedby` on error. When total output exceeds `200 MP` (explained in megapixels), a warning alert offers `Use Fast & small` and `Split batch (page range)` (preserving the user's starting page and announcing the next remaining slice) while keeping export enabled. Runtime failures clear partial buffers (no partial ZIP, no silent downscale) and offer recovery buttons. Single-page exports expose `Use in another tool` handoff to the four image tools; ZIP exports keep the result readout labelled (`PDF … → ZIP …`) and note the preview shows page 1 of the original PDF.
- On `/resize-image` and `/crop-image`, upload checks apply a higher source decode limit (`120 MP` desktop, `50 MP` mobile) rather than the output canvas limit (`50 MP` desktop, `16.7 MP` mobile), so large photos open cleanly and can be resized down or cropped before export. Inline errors block export only while target output dimensions exceed the device output limit (with a one-tap `Fit to limit` action on `/resize-image`). Both tools also show an inline passthrough note when JPEG output at `95%` or higher leaves dimensions/transforms unchanged.
- On `/convert-image`, JPEG to JPEG with `Image quality` at `95%` or higher keeps original JPEG pixels without canvas re-encoding, labels the button `Save clean JPG`, and displays an inline info note explaining that at 95% or higher original pixels are kept with private metadata removed. Lowering quality switches to canvas re-encoding and enforces the device output limit (linking directly to Resize Image and Crop Image when exceeded).
- On `/markdown-to-pdf`, WebP and GIF local images are preflight-checked against the device canvas limit before PDF generation instead of being silently downscaled; oversized or unreadable local image files are all reported together in an inline error alert directly below `Add images` and cleared on the next successful add or `Clear images`.
- On mobile (`<1024px`), the sticky bottom action bar holds only the primary action button and its compact disabled hint so top panel controls remain unobstructed; `Choose a different file` stays directly beneath it in normal panel flow (identical visual order on desktop).
- On `/compress-image`, the two-column workbench grid activates at `md` (`md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_320px]`) so compact laptop and tablet viewports (`>=768px`, e.g. `912×590`) keep the output preview and result/Download card side by side above the fold; on mobile (`<768px`), the Done state moves the result card ahead of the preview (`order-first md:order-none`) and focuses `[data-result-download]` (scrolling into view if offscreen) so the outcome and Download CTA are immediately reachable without scrolling past the preview; and `OperationAnimation` runs with `compactOnSuccess: true` to collapse the tall 3D stage well into a compact status bar on completion.
- **Session Undo / Redo / Revert:** Image workbenches provide a compact `Undo`, `Redo`, and `Revert` toolbar in the preview mat header, paired with `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z` shortcuts (ignored while focus is inside `<input>`, `<textarea>`, or `<select>`) and polite `aria-live="polite"` status announcements.
- **Interactive Crop canvas (`/crop-image`):** Inside the recessed preview mat, the Crop canvas renders the EXIF-oriented, transformed image with an outside scrim, rule-of-thirds guides, and a keyboard-accessible crop overlay: pointer drag on the crop frame to move, 8 focusable resize handle buttons (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`) supporting pointer drag and arrow-key nudging (`Shift+Arrow` for larger steps), plus live-region dimension announcements on commit. Both the frame (`.crop-frame`: `2px solid` `--brand-primary` border with outer `1px` `--crop-ring-light` and inner `1px` `--crop-ring-dark` rings) and resize handle dots (`.crop-handle-dot`: `--brand-primary` fill, `2px solid` `--crop-ring-light` ring, `1.5px` `--crop-ring-dark` outer outline, and `--crop-shadow` shadow, inside `border-0` focusable `<button>` targets) use dual-contrast rings so they remain legible over light, dark, and brand-colored image edges in both light and dark modes.
- Multi-file tools (Merge PDF, Images to PDF) show the file list (§7.4) in the working state, and it can be reordered with the keyboard.
- Errors appear inline at the top of the panel (§7.8) and keep the user's file and settings.
- **Below-workbench reference & related tools:** Below the interactive `[data-*-app]` mount (`mt-14 border-t border-borderSubtle pt-10`, keeping the tool workbench Operate-first above the fold), each tool page includes a quiet `max-w-[68ch]` factual Q&A section (`<h2 id="tool-faq-heading">` → 2–3 `<h3>` question cards styled with `rounded-[10px] border border-borderSubtle bg-surface p-4` matching `FAQPage` JSON-LD verbatim, with `text-pretty` on card paragraphs so no single word is stranded on the last line, naming exact browser engines, formats, and honest limits) and a `<nav aria-label="Related tools">` row (`<h2>` `"Related tools"` with `min-h-[40px]` pill links to 3–4 workflow siblings plus `/supported-formats` and `/privacy`, zero glued arrow glyphs).

### 6.4 PDF page organizer (Reorder & Rotate, Split, delete pages)
- Thumbnail grid: `grid-cols-[repeat(auto-fill,minmax(120px,1fr))]` with gap 16. Each card sits on `bg-surface` with a 1px `border-borderSubtle` edge and holds a square recessed thumbnail well (`aspect-square bg-recessed p-2.5`), a rotation-accurate PDF.js page bitmap framed as a distinct sheet (`rounded-[2px] border border-solid border-borderSubtle bg-surface object-contain`, never a clipped CSS-rotated portrait image), and its page number (plus rotation badge when non-zero) below in mono. Because the well is square, portrait (`0°` / `180°`) and landscape (`90°` / `270°`) orientations read clearly without clipping.
- Selection: click or Space toggles a page; Shift+click selects a range. A selected page gets a 2px `brand` outline and a `bg-brandSoft` caption.
- Sticky organizer bar under the header (`top-14`): on Reorder & Rotate, a single sticky container hosts both session history (`Undo`, `Redo`, `Revert`, always visible while editing) in the top row and selection actions (`Rotate left`, `Rotate right`, `Extract`, `Delete` with a confirm dialog, `Clear`, plus the `"3 selected"` count, shown while pages are selected) in the bottom row separated by a hairline divider, so history and selection controls never overlap at any scroll position.
- Reorder: drag with the pointer. With the keyboard, focus a page and press Alt+←/→ (Alt+↑/↓ moves by row). After each move, announce it in a live region: "Page 3 moved to position 5." A thumbnail being dragged gets `--shadow-float`, and text selection is disabled during the drag.

### 6.5 Info pages (`/privacy`, `/supported-formats`, `/help`) & `404.html`
Reading layout: `max-w-[1120px]` shell container, `max-w-[68ch]` prose column, `h1`, intro lead, `h2` sections (`scroll-mt-20`), semantic responsive `<div class="overflow-x-auto">` tables (`scope="col"`, `border-borderSubtle`, `bg-recessed` header, `bg-surface` body), and active footer link `aria-current="page"` managed by `src/components/site-footer.ts`. Same shell as every other page.

`/404.html` uses the same global shell with `<meta name="robots" content="noindex, follow">`, a single `h1` (`"Page not found"`), direct links back to `/` and the three tool categories (`/help`, `/#image-tools`, `/#pdf-tools`, `/#markdown-tools`), and disables Cloudflare Pages SPA `200 text/html` fallback for missing paths.

### 6.6 Markdown workbenches (`/markdown-to-pdf`, `/markdown-to-html`, `/markdown-editor`, `/html-to-markdown`, `/pdf-to-markdown`)
- **Converter tools (`/markdown-to-pdf`, `/markdown-to-html`, `/html-to-markdown`):** Empty state shows a single-file dropzone (`.md`/`.markdown` or `.html`/`.htm`) paired with a secondary `"Paste or type Markdown"` / `"Paste or type HTML"` button right below it so users can either drop a file or paste source text immediately. Working state uses the standard two-column layout (`minmax(0, 1fr)` left preview/source mat with `min-h-[60vh]` + `320px` right `bg-surface` settings panel + 2D operation animation stage); Done state swaps settings for the result card (`Download …`, optional `Copy HTML`/`Copy Markdown`, `Edit again`, `Start over`, `Use in another tool`).
  - `/markdown-to-pdf` renders a **live paginated PDF sheet preview** inside `[data-md-pdf-preview]` via PDF.js (`Page X of N` header bar with page dimensions and distinct `<canvas>` sheet frames per page), updating live on **Page size**, **Margins**, **Text size**, **Page background** (color picker + quick presets `White`, `Warm`, `Cream`, `Dark`, with automatic dark/light ink contrast), **Show page numbers**, **Local images**, and source edits (keeping previous pages visible with an `"Updating preview…"` status pill and capping initial preview rendering at 12 pages with `"Show all N pages"`). Its workbench header shows the loaded source filename (e.g. `test.md`, or `document.md` when pasting/typing) as the primary label (`[data-md-pdf-source-name]`), paired with an explicitly labelled secondary output readout (`Output: test.pdf`, `[data-md-pdf-output-name]`) that updates live when **`Output filename`** is edited, above the `tabular-nums` word count, file size, and preview page count line. Its **`Output filename`** input sets both the downloaded `.pdf` filename and PDF metadata title. PDF export embeds clickable link annotations for safe external links and internal `#heading` anchors, aligns box-drawing characters to ASCII fallbacks, renders common Greek and math symbols natively with PDF's built-in `Symbol` font, renders `$...$`, `$$...$$`, and ```` ```math ```` LaTeX equations offline via a lazy-loaded MathJax renderer (falling back to plain text with an inline warning when an equation cannot render), embeds data URLs and matched local PNG/JPEG/WebP/GIF images without network requests, and rasterizes ` ```mermaid ` code blocks on demand via a lazy-loaded renderer, falling back to a code block with an inline warning when a diagram cannot render.
  - `/html-to-markdown` opens in **`Split`** view (`HTML input` + `Live Markdown output`), alongside **`Markdown`** and **`HTML preview`** tabs; changing `Heading style`, `Bullet marker` (`-`, `*`, or `+`), `Code blocks`, `Keep safe hyperlinks`, or HTML input updates the live Markdown output immediately. While in **`Split`** working view, the conversion settings panel (`Heading style`, `Bullet marker`, `Code blocks`, `Keep safe hyperlinks`, and `Convert to Markdown`) moves into a full-width horizontal bar **above** the editor mat so both `HTML input` and `Live Markdown output` share the full `max-w-[1280px]` width (`lg:grid-cols-2`) with wrapped monospace lines (`whitespace-pre-wrap break-words`) and no horizontal scrolling, while **`Markdown`**, **`HTML preview`**, and the **Done** result state keep the standard `minmax(0, 1fr)` + `320px` right panel layout.
- **PDF to Markdown (`/pdf-to-markdown`):** Empty state uses the single-file PDF dropzone. After selection, PDF.js extracts selectable text locally, page by page, and reports progress. The responsive workbench shows the Markdown output in its left preview mat, with a `320px` right result panel for page and line counts, `Copy Markdown`, `Download .md`, `Edit again` (opens the Markdown Editor with the output), `Start over`, and `Use in another tool`. The text pane scrolls internally, with `max-h-[45vh]` on mobile and `max-h-[50vh]` from `sm`, so longer output does not push result actions down the page. Page boundaries appear as `## Page {number}` headings. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion; this tool does not run OCR or preserve PDF visual layout. After an error, keep the selected PDF name visible and offer `Try this PDF again` and `Choose a different PDF` actions.
- **Live split editor (`/markdown-editor`):** Opens immediately ready to type or load a `.md` file (`max-w-[1280px]`). Includes a compact accessible formatting toolbar (`Bold`, `Italic`, `Heading`, `Link`, `Code`, `List`, `Table`, plus `Open .md`, editable `.md` filename field, `Clear` with confirm dialog, `Copy Markdown`, `Download .md`, `Export as PDF`, `Export as HTML`), paired with live `tabular-nums` word & character counters. Desktop (`≥1024px`) renders a side-by-side split pane (source `<textarea>` on the left, sanitized `.md-prose` live preview on the right) or toggleable `Split` / `Write` / `Preview` modes; mobile renders `Write` / `Preview` segmented tabs. Pressing `Tab` inside the Markdown `<textarea>` moves focus normally (never traps keyboard focus). Loading a file via picker/drop over edited text prompts a confirmation dialog first.
- **XSS & privacy hygiene in preview:** Untrusted HTML/Markdown is always sanitized before mounting into preview panes via `DOMPurify` (`RETURN_DOM_FRAGMENT: true`, mounted via `replaceChildren()` — never `.innerHTML`). External `<img src="https://...">` tags are replaced in live previews with an explicit neutral placeholder (`External image hidden for privacy`) so previewing untrusted Markdown/HTML never initiates external network requests.
- **Readable preview prose (`.md-prose` in `src/styles/tokens.css`):** Scoped styling using semantic `--text-primary`, `--text-muted`, `--bg-surface`, `--bg-recessed`, `--border-subtle`, `--border-strong`, `--brand-primary`, `--cat-markdown`, and `--cat-markdown-bg` tokens for headings, links, lists, GFM task checkboxes, blockquotes, tables, and inline/fenced code blocks. Un-fenced directory tree blocks (using box-drawing or ASCII tree connectors) and indented directory listings are normalized to fenced code blocks before parsing so their line breaks, alignment, and indentation stay intact in live previews and exported HTML/PDF outputs.

---

## 7. Components

Build each component once in `src/components/` and reuse it. Never restyle a component for one page.

### 7.1 Button
| Variant | Style |
|---|---|
| Primary | `bg-brand`, hover `bg-brandHover`, label `text-brandInk`, `text-sm font-semibold h-10 px-4 rounded-[10px]` |
| Secondary | `bg-surface border border-borderStrong text-ink`, hover `bg-recessed` |
| Ghost | no border or background, `text-muted`, hover `text-ink bg-recessed` |
| Destructive | `bg-surface border border-error text-error`, hover `bg-errorBg` |

- Compact size for toolbars: `h-8 px-3 rounded-[6px]`.
- States: the global `:focus-visible` ring; a press state (`active:translate-y-px`); disabled is `opacity-50 cursor-not-allowed`. If the primary action is disabled because input is missing, say why next to it.
- Loading: the label becomes the verb plus "…" ("Merging…"), the button keeps its width, and it gets `aria-busy="true"`.
- Labels name the action and its object: `Merge 4 PDFs`, `Download PNG`, `Download ZIP`. Never `Submit`, `Continue`, `Get started`, or `Learn more`. Never glue arrow glyphs onto labels.

### 7.2 Dropzone (the signature)
- Structure: a `<label>` wrapping a visually hidden `<input type="file">` with the correct `accept`, plus `multiple` where the tool supports it. Click, keyboard, and screen readers then all work through the native input. Drag-and-drop handlers go on the label. All tool pages share one reusable primitive (`src/components/tool-dropzone.ts` exporting `createToolDropzone`, wrapped by `createImageDropzone`, `createPdfDropzone`, and `createMarkdownDropzone`) so resting, hover, keyboard focus, drag-over, and error states match across image, PDF, and Markdown tools.
- Look: `bg-surface`, a 2px dashed `border-borderStrong` edge (`border-2 border-dashed border-borderStrong bg-surface`, or `border-error` with `data-error="true"` on rejection), `rounded-[14px]`, min-height 240px on desktop and 180px on mobile.
- Behind the homepage stage sit two **back sheets** (`.dropzone-stage`): `::before` in Mint (`--sticker-mint`) rotated −2.2° and `::after` in Marigold (`--sticker-marigold`) rotated +1.8°, fanning outward to −3.8° and +3.2° on drag-over over 180ms `var(--ease-crisp)` (motionless under `prefers-reduced-motion`). Dark mode uses calibrated solid `--sticker-mint` (`#38B289`) and `--sticker-marigold` (`#DBA032`) tokens directly with no alpha opacity reduction. On tool subpages, a single `bg-recessed` back sheet suffices.
- Content: the dropzone glyph (§8), a title ("Drop a PDF here", "Drop an image here", or on the homepage "Drop any image or PDF"), "or choose a file" as part of the label, and the formats line in `text-muted text-sm`.
- States (scoped to `label.dropzone-surface` so compound matched-state containers on `/` stay unaffected):

| State | Change |
|---|---|
| Rest | As described above (`border-2 border-dashed border-borderStrong bg-surface`) |
| Hover (pointer) | Gated under `@media (hover: hover) and (pointer: fine)` on `label.dropzone-surface:not([data-error="true"]):not([data-drag-active="true"]):hover`: border turns `--brand-primary` so touch pointers never stick blue and error borders stay red |
| Keyboard focus | `label.dropzone-surface:has(:focus-visible)` applies a `2px solid var(--brand-primary)` outline (`outline-offset: 2px`) and turns border `--brand-primary` (with `@supports not selector(:has(*))` `:focus-within` fallback) so mouse clicks never leave the dropzone stuck blue |
| Drag-over | Sets `data-drag-active="true"`, solid `border-brand`, `bg-brandSoft`, and the back sheet rotates to −4° over 180ms |
| Drop | The file "lands": the front surface settles with a 120ms `translateY(2px)` |
| Rejected file | Sets `data-error="true"` and `border-error`, plus an inline alert below with the reason and the fix (strings in §10) |
| Disabled (while processing) | `opacity-60`, not interactive |

- The privacy line sits under every dropzone: "Processed on your device. Never uploaded." in `text-muted text-sm`.
- **Full-window file drop (`src/components/global-drop.ts`):** Dragging a file anywhere over the browser window activates the dropzone's drag-over state and renders a crisp `pointer-events-none fixed inset-3 z-40 rounded-[18px] border-2 border-dashed border-brand` viewport frame (zero backdrop blur) with a floating `"Drop anywhere to open file"` pill (`bg-surface border border-brand text-ink`, `--shadow-float`). Dropping a file anywhere in the viewport captures it directly into the active dropzone or tool workbench and prevents default browser file navigation.

### 7.3 Tool row (directory)
- Available tool: the whole row is an `<a href="/merge-pdf">`. It holds a 24px glyph in the category color (`text-pdf`, `text-image`, or `text-markdown`), the title (h3) with a one-line description (`text-muted text-sm`) under it, and on desktop the formats on the right (`text-muted text-sm`, body face). `p-4 rounded-[10px]`. On hover it gets a `bg-surface` fill and a `border-borderSubtle` edge; the focus-visible ring applies.
- Tool not built yet: the same layout as a non-interactive `<div>`, with the title and description in `text-muted` and the plain text "Coming soon" on the right. No hover, not focusable. It becomes a link in the same change that ships its route.
- No category chips on rows: the section heading and the glyph color already carry the category.

### 7.4 File row (list of selected files)
- Each `<li>` holds: a drag grip glyph, a kind glyph (or optional `44×44` image thumbnail preview frame when `thumbnailUrl` is provided), the file name (`truncate min-w-0`, full name in `title`), the size (mono, tabular), optional metadata (such as page count for PDFs or dimensions for images), compact `Move up` / `Move down` buttons, and a ghost `Remove` icon button with `aria-label="Remove {filename}"`. On narrow mobile screens (`< 640px`), rows wrap the action buttons onto a right-aligned second line so filenames and metadata keep the full row width without heavy truncation.
- Optional image thumbnail preview (used in `/images-to-pdf`): when a row supplies `thumbnailUrl`, render a `44×44` frame (`rounded-[6px] border border-solid border-borderSubtle bg-recessed`, `overflow-hidden`) containing the image (`object-cover`, `alt=""`, `width="44"`, `height="44"`, `decoding="async"`, `draggable={false}` so native image drag does not hijack row reordering). On load error, replace the image with the `text-image` file-image glyph so broken previews never show broken-image glyphs. Rows without `thumbnailUrl` (such as PDF entries in `/merge-pdf`) keep their generic kind glyph.
- Multi-file tools (`/merge-pdf`, `/images-to-pdf`) support pointer drag reordering (`--shadow-float` while dragging), `Alt+↑/↓` keyboard reordering on focused rows with a polite live-region announcement after each move, and an `Add more files` action.
- Filenames are set with `textContent` only.

### 7.5 Settings controls
- **Segmented control** (output format JPEG / PNG / WebP; rotate 90° / 180° / 270°): a radio group (`<fieldset>` with a `<legend>`, visually hidden radios, styled labels) on a `bg-recessed` track. The selected option is raised in `bg-surface text-ink`; the others are `text-muted`.
- **Stacked mode option cards** (Split PDF): a native `<fieldset>` + `<legend>` (`"Split mode"`) containing visually hidden `<input type="radio">` inputs inside stacked `<label>` option cards (`rounded-[10px]`, `border border-solid`, `px-3 py-2.5`, `min-h-[44px]`), preserving `data-segment-value` (`every-page`, `single`, `separate-ranges`). Each option card displays a non-color-only visual radio ring/dot, a bold title (`text-sm font-semibold`), and a concise one-line plain-language description (`text-xs leading-[1.45] text-muted`), with `border-brand bg-brandSoft` when checked and `focus-within:outline focus-within:outline-2 focus-within:outline-brand focus-within:outline-offset-2` for keyboard focus. Multi-page PDFs (`pageCount > 1`) default to `'every-page'` (`One PDF per page`); 1-page PDFs default to `'single'` (`Extract into one PDF`). Clicking a page thumbnail while in `'every-page'` switches cleanly to `'single'` with the toggled selection. A polite live output preview (`data-split-output-preview`, `aria-live="polite"`) sits directly above the primary CTA so users see exact output counts and packaging (single PDF vs ZIP, plus a plain-language single-range notice under `Split by ranges`) before clicking.
- **Slider with number field** (quality / image quality, percentage): a native `<input type="range">` paired with `<input type="number" inputmode="numeric">` under the same label, kept in sync. Show the unit (`10–100%`, default `95%` for export tools and `80%` on Compress Image).
- **Resolution preset grid** (PDF to Images): a native `<fieldset>` + `<legend>` (`"Resolution"`) with four always-visible radio options (`Fast & small`, `Balanced`, `High`, `Ultra`) in `grid-cols-2 gap-1.5` (`min-h-[40px]`, non-color radio dot/ring indicator, explicit `border border-solid`, `border-brand bg-brandSoft text-ink font-semibold` when checked, `border-borderStrong bg-surface text-ink hover:bg-recessed` when enabled, full-opacity `border-dashed border-borderStrong bg-recessed text-muted cursor-not-allowed` when disabled, `border-error bg-errorBg text-error cursor-not-allowed` when disabled and selected, and `.focus-ring-label` for keyboard-only focus rings). Plain-language labels only; DPI values live in code.
- **Ratio chips** (crop: `Free`, `1:1`, `4:3`, `16:9`, `3:2`): a radio group styled as `rounded-full` chips, paired with synced `X`, `Y`, `Width`, and `Height` pixel inputs.
- **Rotate & Flip controls** (crop): compact toolbar buttons (`Rotate left`, `Rotate right`, `Flip horizontal`, `Flip vertical`) applying 90° steps and axis mirrors while keeping crop coordinates synchronized.
- **Resize mode & dimensions** (resize): a `Resize by` segmented control (`Pixels` / `Percentage`). Pixels mode provides `Width` × `Height` number fields with a `Keep aspect ratio` lock toggle (`aria-pressed`). Percentage mode pairs a range slider and numeric `%` input with quick chips (`25%`, `50%`, `75%`, `150%`). Inside the preview mat, a **relative live size preview** renders the target image scaled proportionally against a dashed original-size reference outline, updating immediately as dimensions or percentage change, paired with a plain-language scale legend (no middle dots).
- **Background color** (JPEG export and Markdown to PDF page background): a native `<input type="color">` plus a hex text field, defaulting to `#FFFFFF` (with optional paper preset buttons `White`, `Warm`, `Cream`, `Dark` for Markdown to PDF). Show it for JPEG export only when the source has transparency.
- **Local images** (Markdown to PDF): a labeled file picker (`Add images`, `multiple`, PNG/JPEG/WebP/GIF) that stores selected image bytes in browser memory only, paired with helper text, a scrollable list of added filenames with per-row `Remove` buttons (`aria-label="Remove {filename}"`), a `Clear images` button, and an empty-state line. Images are matched to Markdown image references by relative path or filename.
- Every control has a visible `<label>`. Helper text goes under it in `text-muted text-sm`, linked with `aria-describedby`.

### 7.6 Progress
- Real progress only. When the operation reports steps (pages merged, files processed), show text like "Merging page 7 of 24" and a determinate bar (4px, `rounded-full`, `bg-brand` on `bg-recessed`).
- When it doesn't, show an indeterminate state: the button reads "Processing…" and a status line explains what's happening. Never invent a percentage.
- Status text goes in a polite live region.

### 7.7 Result card
- Title: the action in past tense ("Compressed", "Merged 4 PDFs").
- Readout (mono, tabular): `4.2 MB → 1.3 MB`, plus `−68%` in `text-success` when the file got smaller. When it got larger or stayed the same, show that plainly in `text-muted` with "The output is larger than the original. Try a lower quality." Never hide it.
- Actions: primary `Download JPG` or `Download ZIP`; secondary `Edit again`; high-contrast bordered secondary `Start over` (`border border-borderStrong bg-recessed text-ink font-semibold hover:bg-surface`, never dimmed `text-muted`).
- If copying result text fails, keep a `role="alert"` beside the Copy button with a manual selection and copy instruction. A toast may confirm successful copies but never carries the only copy failure message.
- Clicking `Start over` opens a native `<dialog>` choice popup (`showModal()`) asking `"What would you like to do next?"` with two clear choices: a primary `<Verb> new file(s)` action (`Crop new file`, `Resize new file`, `Convert new file`, `Compress new file`, `Merge new files`, `Split new file`, `Reorder new file`, `Export new file`, `Combine new files`) that resets the current tool to its empty dropzone, and a secondary `Go to home screen` action that navigates to `/`, plus `Cancel` / Escape to stay on the result screen.
- **Use in another tool:** Active across the four image tools (`/crop-image`, `/resize-image`, `/convert-image`, `/compress-image`), across single-PDF outputs on the PDF tools (`/merge-pdf`, `/split-pdf`, `/reorder-pdf`, `/images-to-pdf` → `/pdf-to-images`, etc.), and across Markdown workflows (`/pdf-to-markdown` → `/markdown-editor` and `/markdown-to-pdf`, `/markdown-to-pdf` → PDF tools, `/markdown-to-html` → `/html-to-markdown`, `/html-to-markdown` → `/markdown-editor`, `/markdown-to-pdf`, `/markdown-to-html`, and `/markdown-editor` → `/markdown-to-pdf`, `/markdown-to-html`); clicking another matching tool stages the output `Blob` as a `File` via `stageFileForToolHandoff()` and navigates straight into that tool's working state.

### 7.8 Inline alert
- A box with `rounded-[10px] p-3 text-sm`, the status background and status text color, a glyph, and the message.
- The message says what happened and what to do next. Place it next to what it's about.
- Use `role="alert"` for blocking errors and `role="status"` for everything else.

### 7.9 Toast and dialog
- **Toast:** supplementary only (e.g., "Downloaded report-merged.pdf"). Bottom-center on mobile, bottom-right on desktop. `bg-surface` with a border and `--shadow-float`. It dismisses itself after 5s, pauses on hover or focus, and lives inside an `aria-live="polite"` region. A toast is never the only place an error appears.
- **Dialog:** a native `<dialog>` opened with `showModal()`, used both to confirm destructive actions (example: "Delete 3 pages? This can't be undone." with a destructive `Delete pages` button and a secondary `Cancel`) and for the post-process `Start over` choice prompt (`"What would you like to do next?"` with `<Verb> new file(s)`, `Go to home screen`, and `Cancel`). Set `overscroll-behavior: contain`; Escape closes it; focus returns to the button that opened it.

### 7.10 Theme switch
- Three options, System / Light / Dark, as a radio group of compact icon buttons (monitor, sun, and moon glyphs) on a `bg-recessed border border-borderSubtle rounded-full` track with a sliding `[data-theme-thumb]` pill (`bg-surface border border-borderSubtle`) aligned in `rem` units (`translateX(calc(index * (2rem + 0.125rem)))`, `200ms var(--ease-out)`). Each option has an `aria-label` and a `title`; hover color changes are gated under `@media (hover: hover) and (pointer: fine)` and press feedback scales to `0.94`.
- On pointer clicks (excluding keyboard activation and `prefers-reduced-motion: reduce`), the newly selected icon plays a crisp WAAPI settle (`180ms` to `220ms`, `cubic-bezier(0.23, 1, 0.32, 1)`) and, when the effective resolved light/dark theme changes, `document.startViewTransition` reveals the new theme radially from the clicked button center over `240ms` (with a `180ms` scoped `.theme-transitioning` color fallback when View Transitions are unsupported). Keyboard switching and `prefers-reduced-motion: reduce` apply the theme immediately with zero sweep.
- The choice is saved to `localStorage['vite-file-theme']` (with legacy fallback reads from `'vitefile-theme'` and `'filebop-theme'`), and `applyTheme` dispatches a `vite-file-themechange` CustomEvent (`{ detail: { mode, resolved } }`) on `document`. `public/theme-init.js` reads it synchronously, sets `data-theme`, and swaps `<link rel="icon" type="image/svg+xml">` between `/favicon.svg?v=5` and `/favicon-dark.svg?v=5` before first paint; `theme-switch.ts` keeps the favicon synced on manual toggles and OS `prefers-color-scheme` changes.

### 7.11 Operation animation stage
- Implemented in `src/components/operation-animation.ts` as a `rounded-[10px] border border-borderSubtle bg-surface p-4` panel hosting the active operation's progress UI and optional 3D stage (currently active on `/compress-image` with the persistent 3D compression scene and `compactOnSuccess: true`; `/crop-image`, `/resize-image`, `/convert-image`, and all 6 PDF tools `/merge-pdf`, `/split-pdf`, `/reorder-pdf`, `/pdf-to-images`, `/images-to-pdf`, `/pdf-to-markdown` run in clean 2D-only mode with `force2D: true` and `hideWhenIdle: true` and zero 3D animations, showing real determinate page/file progress and error alerts).
- **Optional 3D stage well:** `h-44 sm:h-52 w-full overflow-hidden rounded-[10px] border border-borderSubtle bg-recessed`, mounted only when WebGL is available and `prefers-reduced-motion` is off. Under `prefers-reduced-motion: reduce`, missing WebGL, `webglcontextlost`, or constrained hardware / sustained low FPS (`src/animations/3d/core/performance-monitor.ts`), it stays hidden and collapses cleanly to the 2D progress UI (§7.6) without interrupting file processing.
- **Compact-on-success toggle (`compactOnSuccess`):** Optional boolean on `OperationAnimationOptions` (default `false`; enabled on `/compress-image`). When `compactOnSuccess && persistentStage && !stageDisabled && !prefersReducedMotion()` and the operation enters `state === 'success'`, the 3D stage well automatically collapses into a compact status bar and reveals a compact toggle button (`data-operation-stage-toggle`, `"Show 3D stage"` / `"Hide 3D stage"`, `aria-expanded`, `aria-controls`) so the completed preview and Download CTA stay above the fold. Clicking `"Show 3D stage"` expands the stage (and restores the Sound toggle while visible); starting another run (`isActive`) or resetting to `idle` automatically restores the 3D stage well.
- **Progress readout (§7.6):** Real progress only — determinate `h-1 rounded-full bg-brand` bar on `bg-recessed` with `font-mono text-[0.8125rem] tabular-nums` percentage when `ratio` is known, or `"Processing…"` indeterminate state with no invented percentage when `ratio` is unknown.
- **Controls & announcements:** Keyboard-accessible `Cancel` button visible only during `preparing` / `processing`; optional **Sound toggle** button (`aria-pressed="false"`, muted by default, using `Volume off` / `Volume on` custom glyphs) shown when 3D is active; polite `aria-live="polite"` status announcements and `role="alert"` (`bg-errorBg text-error`) for blocking errors.
- **Hard UX rule:** Animations never delay file processing or block downloads; fast completions immediately settle to `success`.

---

## 8. Icons

- Custom inline SVG glyphs only. Draw them on a 20×20 grid and render at 20px or 24px, with `stroke="currentColor"`, stroke width 1.75, round caps and joins, and no fills (the logo is the only filled mark). Keep all glyphs in one module, `src/components/icons.ts`, as functions that return an `SVGElement`.
- Decorative glyphs get `aria-hidden="true"`. Icon-only buttons get an `aria-label`.
- No icon libraries (Lucide, Heroicons, etc.), no emoji as icons, no sparkles, rockets, zaps, or shields, and no arrows glued to labels.
- Every glyph grows from the logo's sheet shape (a rounded rectangle with a folded corner):
  - Crop: two offset corner brackets.
  - Resize: a sheet with a diagonal corner handle.
  - Convert: a sheet with a format tag.
  - Compress: a sheet pressed between two bars.
  - Merge: two sheets becoming one.
  - Split: a sheet cut by a dashed line.
  - Reorder: stacked sheets with a swap.
  - PDF to Images: a sheet becoming an image frame.
  - Images to PDF: an image frame becoming a sheet.
  - Markdown to PDF: a sheet with a `#` heading mark exporting to a page.
  - Markdown to HTML: a sheet with angle-bracket code tags (`<>`).
  - Markdown Editor: a split sheet with text lines and preview pane.
  - HTML to Markdown: angle brackets (`<>`) converting into a `#` heading sheet.
  - Dropzone: an outline of the logo's two-sheet stack.
  - Volume on / Volume off: minimal speaker outline with sound arcs or mute cross (20×20 stroke-only, used for the muted-by-default sound toggle).
  - Rotate left / Rotate right: curved 90° arrow arcs (counter-clockwise / clockwise).
  - Flip horizontal / Flip vertical: mirrored sheet halves across a dashed center axis.
  - Undo / Redo: curved history step-back / step-forward arrows.
  - Lock / Unlock: minimal padlock outline (closed / open shackle) for `Keep aspect ratio`.
  - Trash: bin outline with lid for deleting selected PDF pages or removing files.
  - Close: clean `×` stroke glyph for dismiss/clear controls.
  - Arrow up / Arrow down: directional arrows for keyboard-accessible file row reordering.
  - Grip: six-dot/bar drag handle outline for reorderable file rows.
  - Plus: clean `+` stroke glyph for `Add more files`.
  - Extract: sheet with outward pull corner for extracting selected PDF pages.
  - Copy: overlapping sheets outline for `Copy HTML` / `Copy Markdown` actions.
  - Search: magnifying glass outline (circle lens with a diagonal handle) for the homepage tool search input.

---

## 9. Motion

Malaf uses a modular motion system under `src/animations/` powered by `animejs` + `lenis`, paired with CSS hover/focus transitions:
- **Easing:** `cubic-bezier(0.22, 1, 0.36, 1)` for entrance and reveal choreography; `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for interactive UI transitions (including the `[data-theme-thumb]` `200ms` slide, icon micro-settle `180ms` to `220ms`, and `240ms` pointer-triggered View Transition reveal); `var(--ease-crisp)` for 120ms–180ms dropzone hover, drag-over, and drop-settle transitions. No exaggerated bounce or elastic overshoot.
- **Hero entrance (`hero-entrance.ts`):** Coordinated `animejs` timeline running once on initial top-of-page load. Nav, hero headings, subcopy, dropzone, CTA, and format chips stay readable at `opacity: 1` from frame 0 with zero blur hiding text; any entrance motion on readable or interactive elements is transform-only and snappy (`<= 350ms`, starting at `0ms`). Decorative `aria-hidden="true"` `pointer-events-none` accents (drawable underline swoosh and SVG drafting arcs) retain subtle entrance choreography. When landing with a non-empty hash (other than `#` / `#main`) or `window.scrollY > 80`, the one-shot entrance is skipped completely so nav and hero stay at rest, while scroll-scrubbed choreography still attaches. Dropzone interactions remain active immediately.
- **Floating studio cards, physics hero tiles & magnetic CTA (`hero-entrance.ts`, `hero-physics.ts`, `interactions.ts`):** Four decorative studio file cards (`JPG`, `CROP`, `PDF`, `MD`, `hidden sm:block`, `aria-hidden="true"`, `pointer-events-none`) sit in the outer hero corners with their original motion: spring-like entrance (`opacity: 0→1`, `scale: 0.72→1`, `rotate: -8°→0°`), independent continuous 2D wave float/rotate loops (`inOutSine`, alternating), multi-depth scroll parallax (`depths = [-85, 65, -105, 75] * amp`), and mouse pointer parallax (`±12px` desktop / `±6.6px` tablet) via GPU-composited `translate3d` on outer `[data-anim="float-parallax"]` wrappers (disabled immediately under `prefers-reduced-motion`). Alongside them, six tilted rounded-square tool icon tiles enter via a `0.9s` CSS keyframe (`opacity: 0; translateY(28px) rotate(20deg) scale(0.6)` → rest) and are then driven by a lazy-loaded `matter-js` 2D rigid-body overlay (`body > .hero-physics-layer`, `aria-hidden="true"`, loaded on the homepage only after `document.fonts.ready` and entrance settle or first scroll, never under `prefers-reduced-motion`). At the top (`scrollY < 24`) tiles hover calmly in place on damped springs (`damping 0.88`, `pull 0.012`, collisions off); on first scroll they release with small random horizontal velocity and spin, falling under gravity (`y: 2.1`) and bouncing off real DOM geometry (per-letter ink rects for hero `h1` and `#workflow-heading`, hero subcopy, dropzone surface/CTA, workflow diagram card, and a centered kinetic-ribbon bumper) while staged collision masks keep starting overlaps from popping. A downward-only floor tracks the viewport bottom and drops to the `#image-tools-heading` baseline past the carry-end point so tiles drift over and rest standing on its letters. Clones are mouse-draggable via a Matter spring constraint (`stiffness 0.12`, `damping 0.08`; `touch` excluded via `pointerType === 'touch'` and `touch-action: pan-y`). Fixed-step (`1000/120`, capped `34ms`) rAF loop sleeps after `500ms` calm (`< 1.5px` / `< 0.02rad`) or `7s` max so idle pages cost zero CPU. Meanwhile `hero-entrance.ts` scrubs only the `.dropzone-stage` `--fan` sheet variable so the dropzone box stays aligned with its physics collider. On `[data-magnetic]` CTAs, mouse pointers keep the subtle magnetic hover pull (`±10px`), disabled under `prefers-reduced-motion`.
- **Pinned scroll-driven workflow & kinetic ribbon (`workflow-story.ts`):** On desktop, `#how-it-works` pins cleanly inside `lg:h-[210vh]` while `onScroll({ sync })` scrubs the horizontal watermark, `svg.createDrawable` path, `svg.createMotionPath` packet, rotating engine ring, drawable export checkmark, and 3 narrative steps, followed by a full-bleed tilted Cobalt Ink kinetic scroll ribbon.
- **Scroll & state transitions (`scroll-reveals.ts`):** Homepage directory content must be readable immediately on load and on anchor jumps. No element may be invisible while clickable — any element temporarily hidden for reveal must set `pointer-events: none` until visible. `IntersectionObserver` triggers staggered reveals for the directory filter bar, animated `scaleX` section color bars, headings, and tool rows; category filter switches and dropzone state transitions (`empty` ↔ `matched`) animate smoothly via `animejs`.
- **Smooth scrolling (`lenis.ts`):** Single `Lenis` instance with clean `requestAnimationFrame` lifecycle, `2px` GPU-composited scroll-progress ribbon under the sticky header, `pagehide` cleanup, and smooth anchor scrolling (excluding `#main` skip link).
- **Mandatory reduced motion:** When `prefers-reduced-motion: reduce` is active, `lenis`, `hero-entrance`, `scroll-reveals`, floating loops, and CSS reveal animations are disabled immediately so all content is visible and usable at rest.

---

## 10. Copy

Voice: direct, concrete, second person, active verbs. Say what happens to the file.

Approved strings. Use them exactly, and add new ones here before using them:

| Where | String |
|---|---|
| Hero h1 | Edit images, PDFs, and Markdown right in your browser. |
| Hero subcopy | Crop, compress, merge, split, and convert in seconds. Your files never leave your device — no uploads, no accounts, no watermarks. |
| Privacy line (under dropzones) | Processed on your device. Never uploaded. |
| Footer | Files are processed in your browser and never uploaded. |
| Footer links | Privacy / Supported formats / Help / Contact |
| Info page headings | Privacy policy / Supported formats and limitations / Help and contact |
| 404 page heading | Page not found |
| Homepage tool search | Search tools / Clear search / No matching tools / No tools match "{query}". Try another word or clear the search. / No tools match "{query}" in {category}. Try another word or clear the search. / Showing all {count} tools. / Showing {count} tools in {category}. / Showing {count} tools for "{query}". / Showing {count} tools for "{query}" in {category}. / No tools match "{query}". / No tools match "{query}" in {category}. |
| Homepage dropzone title | Drop an image, PDF, or Markdown |
| Homepage dropzone button | Choose files |
| Dropzone secondary | or choose a file |
| Homepage multi-file actions | Add more files / Choose a different file / Choose different files |
| Tool not built yet | Coming soon |
| Loading labels | Merging… / Compressing… / Cropping… / Resizing… / Converting… / Splitting… / Saving PDF… / Building PDF… / Creating ZIP… / Rendering pages… / Processing… |
| Result titles | Compressed / Cropped / Resized / Converted to {format} / Merged {count} PDFs / Split PDF / Updated PDF / Exported {count} images / Created PDF |
| Split PDF modes | One PDF per page — Exports each page as its own PDF inside one ZIP. / Extract into one PDF — Combines selected pages into a single PDF file. / Split by ranges — Creates one PDF per comma-separated range (e.g. 1-2, 3-4). |
| Split PDF output preview | Output: {count} separate PDFs in a ZIP / Output: 1 PDF / Output: 1 PDF with {count} {page/pages} / 1 range entered — will create 1 PDF. Use commas (e.g. 1, 2) to split into separate PDFs. |
| Split PDF action labels | Split into {count} PDFs (ZIP) / Extract {count} {page/pages} (1 PDF) / Extract 1 page |
| Start over choice dialog | What would you like to do next? / Crop new file / Resize new file / Convert new file / Compress new file / Merge new files / Split new file / Reorder new file / Export new file / Combine new files / Open new file / Go to home screen / Cancel |
| Markdown workbench actions | Paste or type Markdown / Paste or type HTML / Open .md / Copy HTML / Copy Markdown / Download HTML / Download .md / Export as PDF / Export as HTML / Copied HTML to clipboard / Copied Markdown to clipboard / External image hidden for privacy / Page background / Output filename / Output: {filename} / Updating preview… / Show all {count} pages / Preview updated: {count} pages / Markdown preview updated. |
| Markdown result titles | Converted to PDF / Converted to HTML / Converted to Markdown |
| PDF to Markdown | Drop a PDF here / Choose a PDF / PDF document (.pdf) / Markdown output / Extracting PDF text… / Extracting page {page} of {count}… / {count} pages, {lines} lines / PDF file {pdfSize}; Markdown file {mdSize} / Only selectable text is included. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion; visual layout is not preserved. / This PDF has no selectable text. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion. / This PDF has no pages to convert. / Selected file: {filename} / Try this PDF again / Choose a different PDF |
| PDF to Markdown FAQ | Can I convert a scanned PDF? / No. PDF to Markdown extracts selectable text with PDF.js. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion. / Will Markdown keep the PDF layout? / No. The output preserves extracted text and page boundaries, but not columns, typography, images, or other visual layout. |
| Clipboard copy error | Couldn't access the clipboard. Select the output text and copy it manually. |
| Markdown PDF limitation note | PDF export uses built-in standard Latin fonts; characters outside Latin-1 were replaced so the document builds cleanly. |
| Markdown local images | Local images / Add images / Clear images / No local images added. / Add PNG, JPEG, WebP, or GIF files to embed images referenced by relative path or filename in your Markdown. / Added {count} {images}. / Removed {name}. / Cleared {count} {images}. |
| Markdown PDF export warnings | External image links were replaced with placeholders so PDF generation stays offline. / Local images that couldn't be matched or decoded were replaced with placeholders. Add matching files under Local images. / Mermaid diagrams that couldn't be rendered were kept as code blocks. / Math equations that couldn't be rendered were kept as plain text. |
| Large PDF notice | This PDF has {count} pages. Processing runs in your browser and may take a moment. |
| Delete pages dialog | Delete {count} pages? This can't be undone. |
| Keep one page error | A PDF must keep at least one page. |
| Upscaling warning | Upscaling makes the image larger than the original and may soften detail. |
| PNG lossless note | PNG export is lossless; file size may increase compared to JPEG. |
| JPEG transparency note | JPEG doesn't support transparency. Transparent areas will use this background color. |
| Cross-tool heading | Use in another tool |
| Operation 3D stage toggle | Show 3D stage / Hide 3D stage |
| Encrypted PDF | This PDF is password-protected, and Malaf can't open protected files. Remove the password in your PDF app, then try again. |
| Unreadable file | This file couldn't be read. It may be damaged or not really a {format} file. Try exporting it again. |
| Image too large | This image is {w} × {h} (about {mp} MP), which exceeds the {limit} MP limit on this device. Resize or crop it below {limit} MP, then try again. |
| Source image decode limit | This image is {w} × {h} (about {mp} MP), which is too large to decode safely on this device (limit {limit} MP). |
| Canvas allocation failed | This browser could not allocate a {w} × {h} canvas on this device. Try a smaller size or lower preset. |
| PDF to Images presets | Resolution / Fast & small / Balanced / High / Ultra / Output size / Best for text and documents / Smaller file / Image quality / Higher values preserve finer detail; lower values make smaller files. |
| PDF to Images preflight | {Page X is / Pages X-Y are} too large for {preset} on this device. Use {fallback}. / {Page X is / Pages X-Y are} too large for {preset} on this device. / Use {preset} / Use Fast & small / Split batch (page range) / This export renders {count} {page/pages} totaling about {mp} MP, which may use a lot of memory. / Could not render page {page} at {preset} on this device. Try a lower preset or export fewer pages at a time. |
| Convert JPEG passthrough | Keeping original JPEG pixels with private metadata removed. Lower quality to re-encode. |
| Markdown image limit | {name} is {w} × {h} (about {mp} MP), which exceeds the {limit} MP limit on this device. Resize it below {limit} MP or use JPEG or PNG. |
| Unsupported format | Malaf doesn't open {ext} files yet. Supported formats: JPG, PNG, WebP, PDF, MD and HTML. |
| Mixed file types error | Drop files of the same type (multiple PDFs or multiple images) to open them together. |
| Multi-file PDF note | Split, reorder, PDF to Images, and PDF to Markdown work on one PDF at a time. Remove extra files to open them. |
| Single-file multi-drop toast | {Tool} opens one {kind} at a time. Opened {name} and skipped {count} other {file/files}. |

Rules:
- Never promise "unlimited", "no limits", "any size", "lossless", "zero network requests", or that a PDF will get smaller (SPEC §2.2 and §5.3).
- No vague superlatives (seamless, powerful, cutting-edge, best-in-class, effortless, crisp). No three-word slogans beyond the approved hero line.
- Error messages use second person or name Malaf; never "we".
- Tool reference Q&As below workbenches name exact browser engines, supported formats, and honest limits in plain second-person/factual copy (zero superlatives, never "we").
- Format numbers with `Intl.NumberFormat` and file sizes with `src/utils/format-size.ts`. Never build these strings by hand.
- Format countable nouns (pages, lines, words, chars, files, images, PDFs, tools) via `src/utils/pluralize.ts` (`formatCount` / `pluralize`) so singular counts (`1`) render singular forms (`1 page`, `1 line`, `1 word`) and zero/plural counts render plural forms (`0 words`, `2 pages`).
- Filenames and document metadata go in with `textContent` only.

---

## 11. Accessibility and interaction (required)

- Semantic elements first: `<a>` navigates, `<button>` acts, `<label>` labels. No clickable `<div>`s.
- One h1 per page; headings go h1 → h2 → h3 without skipping levels.
- A visible `:focus-visible` ring on everything interactive. The global rule is in `tokens.css`; never remove outlines. Use `:has(:focus-visible)` on the dropzone `<label>` (with a `:focus-within` fallback where `:has()` is unsupported) and `:focus-within` for other compound controls.
- Every drag interaction has a click alternative and a keyboard alternative (§6.4, §7.4).
- Status, progress, and errors are announced through live regions, and errors are also shown inline.
- Never use color alone to show state; pair it with text or a glyph.
- Touch: set `touch-action: manipulation` and an intentional `-webkit-tap-highlight-color` globally. Tap targets are at least 40×40px (32px in dense toolbars, with spacing between them).
- Theme: `color-scheme` follows the theme (already set in `tokens.css`), and `<meta name="theme-color">` is set per §6.1.
- Long text: use `truncate` with `min-w-0` in flex rows. A filename must never break the layout.
- Images get explicit `width` and `height`; decorative images get `alt=""`.
- Never block zoom (no `user-scalable=no`).
- Destructive actions need a confirm dialog or an undo.

---

## 12. Banned patterns

Don't ship any of these unless this file is first updated with a reason:
- Purple or indigo, blurple, gradients on backgrounds or text, colored glow shadows.
- A centered hero with a pill badge over three feature cards; stats strips; testimonials; logo walls; numbered "how it works" steps; four-column footers.
- Identical bordered cards for everything; icons in tinted rounded squares; a category chip on every item; colored left-border cards; cards inside cards.
- Glass effects and backdrop blur; fake browser or window chrome in the UI.
- All-caps or letter-spaced eyebrow labels; mono for labels or decoration; middle-dot metadata strings (`A · B · C`); `WORD — fragment` labels; arrows (→) glued to links or buttons; decorative 01 / 02 / 03.
- Bounce or elastic easing, count-up numbers.
- Placeholder avatars, stock photos, 3D blobs, emoji used as icons.

---

## 13. Decisions

Recorded defaults (2026-12-04). Change them here, not in code:
1. The homepage dropzone works: it accepts a file, detects its kind, and shows the matching tools (§6.2).
2. Tools that aren't built yet appear as non-link rows marked "Coming soon" (§7.3).
3. Casing: tool names in Title Case, everything else in sentence case (§4).
4. **Homepage-to-tool file handoff (`src/utils/file-handoff.ts`):** When the user clicks an available matching tool after dropping one or more files on `/`, `stageFilesForToolHandoff` stages the file array in a single-slot ephemeral IndexedDB record paired with a `sessionStorage` handoff flag, immediately read (`consumeFilesFromHandoff` / `consumeFileFromHandoff`) and deleted when the tool page opens, and swept on load/expiry (60s) so user files are never persistently stored.

Still open (decide before building):
1. The HEIC rejection message may change if HEIC support ships in Phase 5.

---

## 14. Current homepage gaps (backlog from the 2026-12-04 audit)

All items from the 2026-12-04 homepage audit have been resolved on `feat/homepage-ui`. Keep this section for any new UI drift discovered in future audits.

---

## 15. UI checklist (run before calling any UI task done)

- [ ] Re-read the relevant sections of this file and of `docs/BRAND.md`.
- [ ] Only semantic token classes: no hex, no palette colors, no `/opacity` on tokens.
- [ ] Components are reused from `src/components/`, not restyled per page.
- [ ] Every string is in §10 or follows its rules; nothing claims more than SPEC.
- [ ] No banned pattern from §12.
- [ ] Keyboard: tab through the whole page. Every action is reachable, focus is visible, and every drag has a keyboard path.
- [ ] Screen reader: status and errors are announced; icon buttons have labels.
- [ ] Checked at 375px, 768px, and 1280px, in light and dark.
- [ ] Reduced motion: nothing moves.
- [ ] `npm run build` passes.
- [ ] §14 is updated if a backlog item was fixed.
- [ ] Homepage search input has an accessible label, announces result counts in its live region, clears with its `Clear search` button or Escape, and restores results for the active category.
