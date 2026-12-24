# Vite-File --- Image & PDF Editor

## Product and Technical Specification

**Status:** Revised baseline for implementation\
**Product type:** Public, free web application\
**Primary audience:** Students and general users\
**Hosting:** Cloudflare Pages\
**Processing model:** Client-side by default; user files are not
uploaded to an application server\
**Product name:** Vite-File

------------------------------------------------------------------------

## 1. Product Overview

Vite-File is a free, browser-based utility for common image editing and
PDF manipulation. It is intended for students and everyday users who
need quick, straightforward file operations without installing desktop
software or creating an account.

### Product principles

1.  **Free to use:** No subscription, payment, or account is required
    for the initial release.
2.  **Local processing:** Supported operations run in the user's
    browser. File contents are not sent to an application backend.
3.  **No file retention:** The application does not keep user files,
    conversion history, or generated outputs on a server.
4.  **Simple workflows:** Select or drop a file, choose an operation,
    preview the result when practical, and download it.
5.  **Honest compatibility:** The interface must not advertise a format
    or operation as supported until it has passed the relevant browser
    and file-fixture tests.
6.  **Progressive enhancement:** Optional, heavier codecs and rendering
    features are loaded only when needed.
7.  **Accessible by default:** Basic keyboard, focus, contrast, and
    screen-reader support are product requirements, not optional polish.

### Out of scope for the initial release

-   User accounts, authentication, subscriptions, payments, or user
    profiles.
-   Cloud file storage, file history, sharing links, or collaborative
    editing.
-   Server-side conversion, job queues, databases, or persistent
    uploads.
-   Microsoft Office and Apple iWork document conversion.
-   Full-featured photo editing comparable to Photoshop.
-   Guaranteed lossless optimization of every PDF.
-   Animated image editing and conversion.

------------------------------------------------------------------------

## 2. Supported Features

### 2.1 Image operations

  ------------------------------------------------------------------------
  Feature                            Initial release Notes
  --------------------- ---------------------------- ---------------------
  Crop                                           Yes Free crop and common
                                                     aspect-ratio presets

  Resize                                         Yes Pixel dimensions and
                                                     percentage; preserve
                                                     aspect ratio by
                                                     default

  Rotate                                         Yes 90-degree increments;
                                                     arbitrary rotation
                                                     may be considered
                                                     later

  Flip                                           Yes Horizontal and
                                                     vertical

  Convert JPEG / PNG /                           Yes Verify actual output
  WebP                                               MIME type at runtime

  Quality control                                Yes Applies to lossy
                                                     formats such as JPEG
                                                     and WebP

  Transparency                                   Yes Offer a background
  background                                         color when exporting
                                                     transparent images to
                                                     JPEG

  EXIF handling                     Strip by default Do not promise
                                                     metadata preservation
                                                     in the initial
                                                     release

  HEIC / HEIF input                 Optional / gated Add only after
                                                     decoder, browser,
                                                     bundle, licensing,
                                                     and large-file tests

  AVIF input / output                       Deferred Requires a verified
                                                     decoder/encoder path;
                                                     do not assume native
                                                     Canvas encoding

  Animated GIF                                    No Canvas-based
                                                     processing can
                                                     flatten animation

  SVG editing /                                   No Separate security and
  conversion                                         rendering scope
  ------------------------------------------------------------------------

**Image conversion requirements**

-   PNG is the guaranteed Canvas export fallback. JPEG and WebP are
    widely supported but the application must verify the resulting
    Blob's `type`.
-   If the requested format is unsupported, show a clear error or ask
    the user to choose a supported format. Never silently label PNG
    bytes as another format.
-   For JPEG output, transparency must be composited against a
    user-selected background; default to white.
-   Quality presets must map to documented encoder quality values and
    must not be described as exact file-size targets.
-   Preserve the original file until the user explicitly downloads or
    discards the edited result.
-   Verify EXIF orientation handling on input: portrait smartphone
    photos must render and export right-side up even when EXIF metadata
    is stripped on export.
-   Guard against browser Canvas pixel-area limits (notably mobile
    Safari's ~16.7 MP ceiling), which can silently produce a blank
    canvas instead of throwing. Check dimensions before drawing and
    surface a clear error or resize prompt.
-   Use `Blob` / object URLs for previews and downloads. Revoke object
    URLs when no longer needed.

### 2.2 PDF operations

  ------------------------------------------------------------------------
  Feature                            Initial release Notes
  --------------------- ---------------------------- ---------------------
  Preview PDF pages                              Yes PDF.js

  Merge PDFs                                     Yes pdf-lib

  Split by page range                            Yes pdf-lib

  Extract selected                               Yes pdf-lib + client-side
  pages to separate                                  ZIP (`fflate`)
  PDFs                                               

  Reorder pages                                  Yes Drag-and-drop page
                                                     thumbnails

  Rotate pages                                   Yes 90-degree increments

  Delete pages                                   Yes Confirm before
                                                     destructive changes

  Export pages as PNG /                          Yes PDF.js rendering to
  JPEG                                               Canvas + ZIP (`fflate`)

  Images to PDF                                  Yes pdf-lib

  PDF text to Markdown                           Yes PDF.js text-layer
                                                     extraction; scanned
                                                     pages need OCR

  PDF compression            Deferred / experimental Must be validated as
                                                     a separate
                                                     optimization pipeline
  ------------------------------------------------------------------------

**PDF behavior and limitations**

-   `pdf-lib` is used for PDF structure operations such as loading,
    copying, removing, and saving pages. Because upstream `pdf-lib` has
    limited recent maintenance and can struggle with some modern PDF
    structures, test representative student PDFs early in Phase 3 and
    keep `@cantoo/pdf-lib` in reserve as a drop-in fallback.
-   PDF.js is used for rendering and page previews. It is not the PDF
    editing engine. Self-host its Web Worker, `cmaps/`, and
    `standard_fonts/` assets so academic, LaTeX, math, and non-Latin
    PDFs render accurately without blank or garbled glyphs.
-   Multi-file outputs (such as extracting multiple separate PDFs or
    exporting multi-page PDFs to PNG/JPEG) must be bundled into a
    single client-side ZIP download (e.g., via `fflate`) by default so
    users do not hit browser multi-download blocks.
-   Do not describe `pdf-lib` as a general-purpose PDF compressor.
    Structural rewriting may not reduce file size.
-   A future compression feature may downsample embedded raster images
    and re-encode them. It must report the actual before/after sizes and
    must not promise a reduction.
-   Image downsampling does not necessarily reduce PDFs dominated by
    text, vector graphics, or already-compressed images.
-   Password-protected, malformed, unsupported, or unusually complex
    PDFs must fail gracefully with a useful message. Do not attempt to
    bypass passwords.
-   Test whether annotations, form fields, bookmarks, attachments,
    metadata, and document-level structures survive each merge/split
    workflow. Do not promise their preservation unless verified.
-   Warn users before operations that may alter document fidelity or
    discard unsupported interactive elements.

### 2.3 Markdown operations

  ------------------------------------------------------------------------
  Feature                            Initial release Notes
  --------------------- ---------------------------- ---------------------
  Markdown to PDF                                Yes Render sanitized `.md`
                                                     to a clean PDF locally

  Markdown to HTML                               Yes Export clean semantic
                                                     standalone HTML

  Markdown Editor &                              Yes Live split-pane preview
  Preview                                            and `.md` download

  HTML to Markdown                               Yes Convert `.html` files
                                                     into clean `.md`

  PDF to Markdown                                Yes Export selectable PDF
                                                     text as `.md` with
                                                     page boundaries
  ------------------------------------------------------------------------

**Markdown security & behavior requirements**

-   Treat all Markdown and HTML inputs as untrusted. Always sanitize
    rendered HTML before mounting into preview panes or exporting so
    embedded `<script>` tags, inline event handlers, and unsafe URLs
    cannot execute.
-   Keep Markdown libraries lazy-loaded on Markdown tool routes only.
-   Markdown to PDF never fetches external image URLs or remote resources;
    it embeds local/data images already in browser memory, adds clickable PDF
    link annotations only for safe link targets, and lazy-loads Mermaid only
    when a document contains a `mermaid` code block.

------------------------------------------------------------------------

## 3. Technical Architecture

### 3.1 Application stack

  -----------------------------------------------------------------------
  Layer                   Technology              Responsibility
  ----------------------- ----------------------- -----------------------
  Language                TypeScript              Application logic and
                                                  type safety

  Build / routing         Vite (MPA)              Static per-tool routes
                                                  for SEO, instant first
                                                  paint, and scoped JS

  UI                      Vanilla TypeScript +    Modular DOM state and
                          semantic HTML           accessibility for crop,
                                                  dialogs, and page DnD

  Styling                 UnoCSS + small custom   Responsive UI and
                          CSS layer               design tokens

  Image operations        Canvas API /            Crop, resize, rotate,
                          `createImageBitmap`     flip, raster conversion
                          where supported         

  PDF structure           `pdf-lib` (fallback:    Merge, split, reorder,
                          `@cantoo/pdf-lib`)      rotate, delete,
                                                  image-to-PDF

  PDF rendering           `pdfjs-dist` (PDF.js)   Page rendering,
                          + worker, CMaps, fonts  thumbnails,
                                                  PDF-to-image

  ZIP packaging           `fflate` (~8 KB         Bundle multi-file PDF
                          gzipped, zero deps)     and image exports

  Optional HEIC           A verified              Decode HEIC/HEIF files
                          libheif-based WASM      on demand
                          package                 

  Hosting                 Cloudflare Pages        Static application
                                                  hosting and deployment
  -----------------------------------------------------------------------

Vanilla TypeScript + semantic HTML stays well within the 500 KB shell
budget with zero framework overhead while keeping DOM state modular and
accessible for interactive cropping, undo history, accessible dialogs,
and keyboard-accessible page reordering. Pre-rendered static routes per
tool (e.g., `/merge-pdf`, `/crop-image`) via Vite MPA give each tool its
own metadata for search discoverability and avoid shipping unused code on
other pages. No frontend framework, backend API, database, R2, D1, KV,
Queues, Containers, or VPS is required for the initial release.

### 3.2 Processing flow

1.  The user selects or drops local files.
2.  The browser reads the selected `File` objects.
3.  The relevant processing library is loaded only when required.
4.  Processing happens locally in the browser.
5.  The user previews the output where applicable.
6.  The browser creates a downloadable Blob.
7.  Temporary object URLs and references are released when the user
    closes the task or removes the file.

**Network behavior:** The application downloads its own HTML, CSS,
JavaScript, and optional processing assets. It must not send selected
file contents, filenames, file metadata, or generated outputs to
analytics or application servers. This statement must be verified with
browser network inspection before launch.

### 3.3 Cloudflare architecture

-   Deploy the Vite production build as a static Cloudflare Pages site.
-   Connect the Git repository for automatic deployments.
-   Configure the chosen custom domain in Cloudflare Pages.
-   Do not create a Worker merely to proxy local processing.
-   Do not create R2 or a database for temporary files: local browser
    processing does not need server-side file storage.
-   Do not introduce KV/R2 solely to host WASM assets without a measured
    reason. Serve versioned assets as normal static assets when
    practical.
-   Cloudflare Pages currently documents a 25 MiB maximum for an
    individual site asset. Check this limit against each generated WASM
    asset before deployment. If an individual asset exceeds it, evaluate
    a different delivery strategy rather than silently adding storage
    infrastructure.

### 3.4 Workers and HEIC

A Cloudflare Worker is **not part of the initial architecture**.

HEIC/HEIF support should first be evaluated using a browser-side decoder
loaded on demand. A Worker fallback would upload the user's file to a
server, which conflicts with the local-processing privacy promise and
introduces an additional data-processing path.

If client-side HEIC decoding proves unreliable for a meaningful portion
of target browsers or files, make a separate product decision. Any
server fallback would require explicit user consent, a clear explanation
that the file leaves the device, strict transient handling, and a
documented retention policy. Do not add this fallback implicitly.

### 3.5 Bundle and performance budgets

The original specification's single "under 2 MB gzipped" total budget is
ambiguous because it mixes the initial app shell with optional
libraries.

Use separate budgets:

-   **Initial application shell:** target no more than 500 KB gzipped,
    excluding optional processing libraries.
-   **Optional libraries:** lazy-load PDF.js, HEIC decoder, and any
    future codec only when the relevant feature is used.
-   **Per-asset deployment:** ensure every static asset remains within
    Cloudflare Pages' individual asset limit.
-   **Measure:** record actual production bundle sizes in CI or release
    checks. Budgets are targets, not claims about current bundle size.

Do not promise a fixed size for a HEIC WASM build. Size depends on the
exact package, codecs, build flags, and whether debug symbols or unused
functionality are included.

### 3.6 Workers and responsiveness

-   Start with main-thread processing for small and ordinary files.
-   Move expensive operations into dedicated Web Workers when profiling
    shows that they block interaction or cause visible UI freezes.
-   Use `OffscreenCanvas` only where supported and useful; provide a
    normal Canvas fallback.
-   Limit batch concurrency. Sequential processing is the default until
    memory profiling justifies parallel work.
-   Do not claim that `pdf-lib` provides streaming or bounded-memory
    processing. Its document load/save workflow may require substantial
    memory.
-   Never silently downsample a user's source file. If a file exceeds
    tested limits, warn the user and offer a deliberate resize or a
    clear unsupported-file message.

------------------------------------------------------------------------

## 4. User Experience and Interface

### 4.1 Product experience

The site is public and intended for users with different devices, levels
of technical knowledge, and accessibility needs. It should not be
designed as a private single-user utility.

### 4.2 Visual direction

-   Clean, modern productivity-tool interface.
-   Light and dark themes are both supported; respect the
    operating-system preference and provide a visible theme control.
-   Responsive layouts for mobile, tablet, and desktop.
-   Avoid excessive motion, decorative effects, and distracting UI.
-   Use `animejs` for choreographed entrance/state transitions and `lenis`
    for smooth scrolling, paired with CSS hover/focus transitions. Core
    actions, navigation, and progress feedback must remain immediately
    usable and bypass decorative motion under `prefers-reduced-motion`.

### 4.3 Main navigation and homepage

-   Product name and navigation.
-   Search or browse tools.
-   Image tools category.
-   PDF tools category.
-   Popular tools / quick actions.
-   Short "How it works" explanation.
-   Clear privacy explanation: files are processed locally for supported
    tools.
-   Help, privacy, and contact links.

Do not add fake testimonials, unsupported privacy claims, or promises of
perfect compatibility.

### 4.4 Tool page layout

Each tool page should include:

1.  Tool title and concise description.
2.  Supported input/output formats and important limitations.
3.  File picker and drag-and-drop zone.
4.  Selected file list with name, size, and remove action.
5.  Operation-specific settings.
6.  Preview where practical.
7.  Clear primary action.
8.  Real progress or processing state; never use fabricated progress
    percentages.
9.  Download action and completion state.
10. Contextual errors and recovery guidance.

### 4.5 File input methods

**Required** - Standard file input with correct `accept` hints. -
Drag-and-drop files. - Multiple file selection where the operation
supports it.

**Optional** - Paste images through the browser paste event. - Folder
import / recursive directory traversal. - Clipboard API integration
beyond normal paste events.

Clipboard access varies across browsers and may require secure context,
user activation, permissions, or prompts. Treat it as progressive
enhancement, not a guaranteed input path. Folder drag-and-drop also has
browser-specific behavior and should not block launch.

### 4.6 Feedback and error handling

-   Inline validation near the relevant control.
-   Accessible status announcements for success, errors, and processing
    state.
-   Toasts may supplement, but must not be the only way errors are
    communicated.
-   Explain unsupported formats, password-protected PDFs, corrupt files,
    file-size limits, and cancelled operations.
-   Keep the original file available after an operation fails.
-   Avoid exposing raw stack traces or sensitive local filenames in
    public-facing errors.
-   Console logging may assist development but must not log file
    contents or unnecessary personal data in production.

### 4.7 Accessibility baseline

-   Semantic HTML and meaningful labels.
-   Full keyboard operation for file selection, settings, page ordering,
    and dialogs.
-   Visible focus indicators.
-   Sufficient text and control contrast.
-   Accessible names for icon-only controls.
-   Screen-reader announcements for progress, errors, and completion.
-   Do not rely on color alone to communicate state.
-   Respect `prefers-reduced-motion`.
-   Ensure drag-and-drop has a keyboard-accessible alternative.
-   Test key workflows with keyboard navigation and at least one screen
    reader.

------------------------------------------------------------------------

## 5. File Handling, Privacy, and Security

### 5.1 Supported formats

  -----------------------------------------------------------------------
  Category                Input                   Output
  ----------------------- ----------------------- -----------------------
  Images --- initial      JPEG, PNG, WebP         JPEG, PNG, WebP

  Images --- optional     HEIC / HEIF             JPEG / PNG / WebP,
                                                  after decoder
                                                  validation

  Images --- deferred     AVIF, animated GIF,     Not promised in initial
                          SVG, TIFF               release

  PDF                     PDF                     PDF, PNG, JPEG, Markdown
  -----------------------------------------------------------------------

Use file extension and MIME type as hints, not as proof. Validate that
the selected file can actually be decoded or parsed. Set reasonable
tested size and page-count limits and communicate them before processing
where possible.

### 5.2 Large-file policy

-   Do not advertise arbitrary file-size or page-count support.
-   Establish limits through testing on representative low-, mid-, and
    high-memory devices.
-   Show the file size before processing.
-   Warn before processing files that exceed the tested comfort range.
-   Never silently reduce resolution or alter the original.
-   Process batches sequentially by default.
-   Release temporary buffers, canvases, PDF documents, and object URLs
    when no longer required.
-   If a file exceeds safe limits, explain the limitation instead of
    allowing the tab to become unresponsive.

### 5.3 Privacy promise

For supported client-side operations:

-   User-selected file contents remain in the browser and are not
    uploaded to Vite-File servers.
-   No account or login is required.
-   No server-side file history or file retention exists.
-   No analytics or advertising trackers are included in the initial
    release.
-   The app may make network requests to load its own static assets and
    optional libraries.
-   Do not claim "zero network requests"; that would be inaccurate for a
    hosted web application.
-   Publish a concise privacy page explaining the processing model and
    any exceptions.

### 5.4 Security requirements

-   Treat all user files as untrusted input.
-   Validate file type and parsing results; do not trust filenames or
    MIME headers alone.
-   Handle malformed files and parser errors without crashing the
    application.
-   Do not inject filenames or document metadata into HTML without
    escaping.
-   Do not execute scripts or embedded content from user files.
-   Keep dependencies updated and review package licenses.
-   Use a restrictive Content Security Policy tailored for local
    processing: include `img-src 'self' blob: data:` (for previews and
    canvas exports), `worker-src 'self' blob:` (for PDF.js and Web
    Workers), and add `wasm-unsafe-eval` only if/when WASM codecs (such
    as HEIC) are enabled.
-   Avoid logging document contents, EXIF values, or sensitive
    filenames.
-   Test malicious and malformed file fixtures before launch.

### 5.5 Metadata

-   Strip image metadata on export by default where the selected
    processing path naturally re-encodes the image.
-   Explain that metadata behavior can differ by format and browser.
-   Do not offer "preserve EXIF" until it is implemented and tested.
-   Do not promise preservation of PDF metadata or interactive document
    structures unless verified.

------------------------------------------------------------------------

## 6. Browser and Device Support

Target recent stable versions of:

-   Chrome
-   Edge
-   Firefox
-   Safari

Also test mobile Safari and Chrome on Android for core workflows.

Do not define support only as "last two versions" without checking the
compatibility of each required API and library. Publish a
supported-browser note based on actual QA.

Core operations must have a fallback where practical. Optional features
such as HEIC decoding, clipboard integration, `OffscreenCanvas`, and the
File System Access API must be feature-detected.

For saving:
-   Use a normal Blob URL download as the baseline for single-file
    outputs.
-   Bundle multi-file outputs (such as multi-page PDF-to-image or
    split-to-separate-PDFs) into a single client-side ZIP download via
    `fflate`, while optionally allowing single-file downloads from the
    preview list.
-   Treat `showSaveFilePicker()` as optional progressive enhancement
    because it is not supported in all major browsers.
-   Do not assume that browsers will permit multiple automatic
    downloads without user interaction.
-   Explicitly test mobile Safari Canvas pixel-area/memory limits on
    high-resolution phone photos so oversized inputs produce a clear
    message rather than a blank output.

------------------------------------------------------------------------

## 7. Development and Deployment

### 7.1 Scripts

Recommended scripts:

``` json
{
  "dev": "vite",
  "typecheck": "tsc --noEmit",
  "build": "tsc --noEmit && vite build",
  "preview": "vite preview"
}
```

Add a deployment script only if it matches the selected Cloudflare Pages
workflow. If Git integration handles production deployments, do not
maintain a redundant deployment path without a reason.

### 7.2 Cloudflare Pages setup

1.  Create a Pages project connected to the Git repository.
2.  Configure the build command as `npm run build`.
3.  Configure the output directory as `dist`.
4.  Add the intended custom domain through the Pages dashboard.
5.  Verify HTTPS, redirects, caching, and production asset paths.
6.  Test preview deployments before merging to the production branch.

### 7.3 Caching

-   Use versioned or content-hashed build assets.
-   Cache immutable hashed assets for a long duration.
-   Keep HTML revalidation behavior suitable for deployments so users
    receive current app versions.
-   Do not create a custom service worker for the initial release.

### 7.4 Service worker / offline support

Deferred. A service worker introduces cache-versioning and stale-asset
failure modes. Consider it only after the online application is stable
and there is a clear offline-use requirement. If introduced, test
upgrade, rollback, and cache invalidation behavior.

------------------------------------------------------------------------

## 8. Suggested Project Structure

``` text
vite-file/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── uno.config.ts
├── public/
│   ├── favicon.svg
│   └── assets/
├── src/
│   ├── pages/                 # Static per-tool routes (Vite MPA)
│   │   ├── index.html
│   │   ├── crop-image/
│   │   ├── merge-pdf/
│   │   └── ...
│   ├── app/
│   │   └── state/
│   ├── components/
│   │   ├── FileDropzone.ts
│   │   ├── FileList.ts
│   │   ├── ProgressStatus.ts
│   │   ├── Toast.ts
│   │   └── Dialog.ts
│   ├── features/
│   │   ├── image/
│   │   │   ├── ImageEditor.ts
│   │   │   ├── ImageProcessor.ts
│   │   │   ├── ImageExporter.ts
│   │   │   └── heic/
│   │   └── pdf/
│   │       ├── PdfViewer.ts
│   │       ├── PdfProcessor.ts
│   │       ├── PageThumbnails.ts
│   │       └── PdfExporter.ts
│   ├── workers/
│   │   └── image-processing.worker.ts
│   ├── utils/
│   │   ├── file-validation.ts
│   │   ├── download.ts
│   │   ├── zip.ts
│   │   ├── object-url.ts
│   │   ├── format-size.ts
│   │   └── errors.ts
│   └── styles/
│       ├── main.css
│       └── tokens.css
├── tests/
│   ├── fixtures/
│   ├── image/
│   ├── pdf/
│   └── e2e/
└── docs/
    ├── privacy.md
    ├── supported-formats.md
    └── changelog.md
```

This is a suggested structure, not a requirement to create empty files
for every module on day one. Keep modules focused and introduce a worker
only when a measured workload justifies it.

------------------------------------------------------------------------

## 9. Quality Assurance and Acceptance Criteria

### 9.1 Image acceptance tests

-   JPEG, PNG, and WebP inputs can be selected and decoded.
-   Crop, resize, rotate, and flip produce correct dimensions and
    orientation.
-   Aspect ratio is preserved unless the user explicitly disables it.
-   Exported Blob MIME type matches the selected output format.
-   Unsupported output formats produce a clear error; they are never
    mislabeled.
-   PNG transparency is preserved in PNG/WebP output where supported.
-   JPEG export composites transparency against the chosen background.
-   Portrait smartphone photos with EXIF orientation tags render and
    export right-side up after crop, resize, and format conversion.
-   Large images (including high-megapixel photos on mobile Safari)
    produce a warning or controlled failure rather than silently
    freezing the tab or outputting a blank canvas.
-   Temporary object URLs are released after use.

### 9.2 PDF acceptance tests

-   Merge produces a PDF with the expected page count and order.
-   Split ranges include exactly the requested pages.
-   Reordering, rotation, and deletion are reflected in the exported
    PDF.
-   PDF previews render at the correct page dimensions and orientation.
-   Page-to-image export produces the selected image format, bundles
    multi-page exports into a valid ZIP archive, and accurately renders
    non-Latin, LaTeX, and math-font academic PDFs.
-   Images-to-PDF handles portrait, landscape, and mixed aspect ratios.
-   Password-protected and malformed PDFs fail gracefully.
-   Complex annotations, forms, bookmarks, and attachments are tested
    and limitations documented.
-   Large PDFs are tested against the declared device and size limits.

### 9.3 Privacy acceptance tests

-   Inspect browser network traffic while processing representative
    image and PDF files.
-   Confirm that file bytes, file names, and file metadata are not sent
    to application endpoints or analytics.
-   Confirm that no user files are written to a remote storage service.
-   Confirm that no analytics or advertising scripts are loaded in the
    initial release.
-   Verify that temporary object URLs and in-memory references are
    released when tasks are closed.

### 9.4 Cross-browser QA

Run the core acceptance suite on current stable Chrome, Edge, Firefox,
Safari, mobile Safari, and Android Chrome. Test optional features
separately and hide or disable them when unsupported.

------------------------------------------------------------------------

## 10. Implementation Roadmap

### Phase 1 --- Foundation

-   Set up Vite MPA, strict Vanilla TypeScript, and UnoCSS.
-   Establish design tokens, responsive layout, per-tool route
    structure, CSP headers, and accessible components.
-   Build file selection, drag-and-drop, validation, and download
    utilities.
-   Implement clear errors, progress states, and object URL lifecycle
    management.
-   Deploy a minimal static site to Cloudflare Pages.

**Exit criteria:** A user can select a supported file, see its details,
and download a generated test output without any file upload to a
backend.

### Phase 2 --- Image tools

-   Implement crop, resize, rotate, and flip.
-   Implement JPEG / PNG / WebP conversion.
-   Add quality settings and JPEG background selection.
-   Add undo/revert for the current image editing session.
-   Add representative image fixtures and browser tests.

**Exit criteria:** All image acceptance tests pass on the supported
browser matrix.

### Phase 3 --- PDF tools

-   Integrate `pdf-lib` for structural operations (and evaluate
    `@cantoo/pdf-lib` early if real-world student PDFs hit upstream
    parser failures).
-   Integrate PDF.js for preview and rendering, self-hosting its Web
    Worker, `cmaps/`, and `standard_fonts/`.
-   Implement merge, split, reorder (mouse + keyboard), rotate, and
    delete.
-   Implement PDF pages to images, images to PDF, and client-side ZIP
    packaging (`fflate`) for multi-file exports.
-   Test malformed, encrypted, non-Latin/LaTeX, complex, and large PDFs.

**Exit criteria:** All PDF acceptance tests pass and limitations are
documented.

### Phase 4 --- Public-product readiness

-   Improve homepage, tool discovery, and help content.
-   Add privacy and supported-format pages.
-   Complete keyboard and screen-reader testing.
-   Add mobile and tablet QA.
-   Profile memory use and processing responsiveness.
-   Review third-party dependency licenses and notices.

**Exit criteria:** Core workflows are usable by a public audience and
the privacy claims have been verified.

### Phase 5 --- Optional capabilities

Evaluate independently:
-   **HEIC / HEIF decoding** (highest-priority post-MVP candidate given
    student iPhone photo workflows).
-   AVIF encoding and decoding.
-   PDF image downsampling / optimization.
-   Batch image processing queue.
-   Folder import and enhanced clipboard support.
-   Offline support via service worker.

Each optional feature must have a short technical spike, compatibility
tests, bundle-size measurement, and a clear user-facing limitation
statement before being added.

------------------------------------------------------------------------

## 11. Risks and Mitigations

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  Browser memory exhaustion           Tested limits, warnings, sequential
                                      processing, cleanup

  Mobile Safari Canvas pixel-area     Check pixel-area ceiling before
  limit (~16.7 MP)                    drawing; surface clear warning or
                                      resize option instead of blank output

  `pdf-lib` parser failures on        Test representative student PDFs
  modern PDFs                         early in Phase 3; switch to
                                      `@cantoo/pdf-lib` if needed

  Missing glyphs in PDF-to-image      Self-host PDF.js `cmaps/` and
  exports (LaTeX / non-Latin)         `standard_fonts/` with the worker

  UI/a11y regressions in cropper &    Use modular Vanilla TS state
  page reordering                     modules and accessible HTML primitives

  HEIC codec / browser                Optional decoder, feature
  incompatibility                     detection, test fixtures, no
                                      implicit server upload

  AVIF encoding unavailable           Verify output MIME type; defer
                                      until a reliable encoder exists

  PDF size does not decrease          Do not promise generic compression;
                                      measure actual output

  PDF feature loss                    Test annotations, forms, bookmarks,
                                      and document-level structures

  Main-thread UI freezes              Profile first; move heavy work into
                                      Web Workers where useful

  WASM asset exceeds Pages limit      Measure individual assets; choose a
                                      different delivery strategy only if
                                      needed

  Clipboard / folder API differences  Treat as progressive enhancement

  Stale service-worker cache          No service worker in initial
                                      release

  Privacy claim is inaccurate         Verify network traffic and publish
                                      exact processing behavior
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 12. Decisions Still Open

These are product choices to settle during implementation planning, not
reasons to block the core MVP:

1.  Whether HEIC input is promoted to a fast-follow release (Phase 4.5)
    for iPhone student photos, or kept in Phase 5.
2.  Whether AVIF support is worth the additional codec and bundle
    complexity.
3.  Whether PDF optimization is worth pursuing as a post-launch
    experiment.
4.  Whether to add offline/PWA behavior after the online app is stable.
5.  Whether to include advertising in the future. The initial
    specification does not require ads; if introduced, it must be
    disclosed and must not receive file contents.

*(Resolved: product name & brand identity locked as **Vite-File** in
`docs/BRAND.md`; official stack locked as **Vanilla TypeScript + Vite MPA +
UnoCSS + Cloudflare Pages** (`vite-file.omarbadr.tech`) in
`docs/TECH_STACK.md` and `docs/ARCHITECTURE.md`; multi-file exports use
client-side ZIP via `fflate` in Phase 3; v1 image editing is single-file
while multi-file input is supported where inherently required such as
Merge PDF and Images to PDF.)*

------------------------------------------------------------------------

## 13. Technical References

Use current official documentation and package documentation during
implementation; re-check browser compatibility before release.

-   Cloudflare Pages limits:
    https://developers.cloudflare.com/pages/platform/limits/
-   MDN --- Canvas `toBlob()`:
    https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob
-   WHATWG HTML Canvas specification:
    https://html.spec.whatwg.org/multipage/canvas.html
-   PDF-LIB API documentation:
    https://pdf-lib.js.org/docs/api/classes/pdfdocument
-   Mozilla PDF.js setup:
    https://github.com/mozilla/pdf.js/wiki/setup-pdf.js-in-a-website
-   libheif repository and Emscripten/WASM build notes:
    https://github.com/strukturag/libheif
-   MDN --- OffscreenCanvas:
    https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas
-   MDN --- Clipboard API:
    https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API
-   MDN --- File System Access API:
    https://developer.mozilla.org/en-US/docs/Web/API/File_System_API
-   MDN --- `showSaveFilePicker()` compatibility:
    https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker

------------------------------------------------------------------------

**Implementation rule:** Build the reliable local-processing core first.
Do not add backend infrastructure, remote file handling, or optional
codecs unless a tested requirement demonstrates that they are necessary.
