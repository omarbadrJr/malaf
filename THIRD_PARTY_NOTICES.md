# Malaf — Third-Party Software & Asset Notices

This file documents the third-party dependencies, self-hosted fonts, and bundled 3D model assets present in the Malaf repository (audited from `node_modules/*/package.json` and `public/assets/models/*.glb`).

---

## 1. Runtime & Transitive npm Dependencies

| Package | Version | License | Source / Role |
|---|---|---|---|
| `@fontsource-variable/bricolage-grotesque` | `5.3.0` | `OFL-1.1` | Self-hosted display typeface |
| `@fontsource-variable/figtree` | `5.3.0` | `OFL-1.1` | Self-hosted body & UI typeface |
| `@fontsource-variable/jetbrains-mono` | `5.3.0` | `OFL-1.1` | Self-hosted monospace readout typeface |
| `animejs` | `5.0.0` | `MIT` | UI and 3D choreography timelines |
| `dompurify` | `3.5.1` | `(MPL-2.0 OR Apache-2.0)` | Lazy-loaded strict HTML sanitizer on Markdown routes |
| `fflate` | `0.8.3` | `MIT` | Client-side ZIP archive packaging |
| `lenis` | `1.3.30` | `MIT` | Smooth scroll runtime |
| `matter-js` | `0.20.0` | `MIT` | Lazy-loaded 2D rigid-body physics for homepage hero tiles |
| `marked` | `18.4.0` | `MIT` | Lazy-loaded CommonMark/GFM parser on Markdown routes |
| `@mathjax/src` | `4.1.3` | `Apache-2.0` | Lazy-loaded offline TeX-to-SVG math engine (`/markdown-to-pdf` only) |
| `@mathjax/mathjax-stix2-font` | `4.1.3` | `Apache-2.0` | Statically bundled STIX2 SVG glyph chunks for offline MathJax v4 rendering |
| `mermaid` | `13.0.0` | `MIT` | Lazy-loaded diagram renderer for `mermaid` code blocks on `/markdown-to-pdf` |
| `@mermaid-js/*` (`core`, `mermaid-base`, `shared`, `diagram-*`) | `13.0.0` | `MIT` | First-party Mermaid parser/layout/diagram packages installed with `mermaid` |
| `pdf-lib` | `1.17.1` | `MIT` | Client-side PDF structural manipulation |
| `@pdf-lib/standard-fonts` | `1.0.0` | `MIT` | Transitive dependency of `pdf-lib` |
| `@pdf-lib/upng` | `1.0.1` | `MIT` | Transitive dependency of `pdf-lib` |
| `pako` | `1.0.11` | `MIT AND Zlib` | Transitive dependency of `pdf-lib` / `@pdf-lib/standard-fonts` |
| `tslib` | `1.14.1` | `0BSD` | Transitive dependency of `pdf-lib` |
| `pdfjs-dist` | `6.5.438` | `Apache-2.0` | PDF rendering, worker, `cmaps/`, and `standard_fonts/` |
| `three` | `0.187.0` | `MIT` | Optional lazy-loaded WebGL 3D stage (`/compress-image`) |
| `turndown` | `7.2.5` | `MIT` | Lazy-loaded HTML-to-Markdown converter (`/html-to-markdown`) |
| `@types/trusted-types` | `2.0.7` | `MIT` | Type dependency of `dompurify` |
| `@mixmark-io/domino` | `2.3.0` | `(BSD-2-Clause AND MIT)` | Node-only transitive dependency of `turndown` (excluded from browser bundles via `browser` map) |

---

## 2. Development & Build Dependencies

| Package | Version | License | Role |
|---|---|---|---|
| `typescript` | `5.9.3` | `Apache-2.0` | Type checking |
| `unocss` | `66.13.1` | `MIT` | Atomic CSS compiler |
| `vite` | `6.4.6` | `MIT` | Multi-page bundler and dev/preview server |
| `@types/three` | `0.187.0` | `MIT` | TypeScript declarations for `three` |
| `@types/matter-js` | `0.20.2` | `MIT` | TypeScript declarations for `matter-js` |
| `@types/turndown` | `5.0.6` | `MIT` | TypeScript declarations for `turndown` |

---

## 3. Bundled 3D Model Assets (`public/assets/models/`)

| File | Size | Embedded glTF 2.0 Metadata / License | Attribution / Notes |
|---|---|---|---|
| `dimensional-doorway.glb` | `208,220` B | `CC BY 4.0` (`glTF-Transform v4.5.1`) | `"Dimensional Doorway"` by `vinish.dev` (`https://vinish.dev/free-3d-models/`), licensed under CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`). |
| `flatbed-document-scanner.glb` | `125,828` B | `CC0 1.0 Universal` (`Khronos glTF Blender I/O v5.2.40`) | Authored by Innerscene Corp (`innerscene.com`). Public domain dedication under CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`). |
| `press-machine_7f4de5.glb` | `130,564` B | `Poly Molly Free License` (`Poly Molly export.js 0.4.0`) | `"Press Machine"`, licensed under Poly Molly Free License (`https://polymolly.dev/license`). |
| `boxing-glove.glb` | `1,384,096` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Active in `CompressionScene` (`/compress-image`). Confirm and record origin/license provenance before commercial redistribution if generated via a third-party service. |
| `boxer-character.glb` | `1,567,476` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Staged (unused in production). Record provenance/license before shipping if enabled. |
| `manila-file-folder.glb` | `1,259,696` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Staged (unused in production). Record provenance/license before shipping if enabled. |
| `office-binder.glb` | `1,384,504` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Staged (unused in production). Record provenance/license before shipping if enabled. |
| `office-paper-shredder.glb` | `1,260,540` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Staged (unused in production). Record provenance/license before shipping if enabled. |
| `scissors.glb` | `1,267,008` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Staged (unused in production). Record provenance/license before shipping if enabled. |
| `zippered-pencil-pouch.glb` | `2,398,232` B | Generator `pygltflib@v1.16.5` (no copyright/license field in GLB header) | Staged (unused in production). Record provenance/license before shipping if enabled. |

---

## 4. License Summaries & Attribution Notices

- **MIT / Zlib / BSD-2-Clause / 0BSD packages** (`animejs`, `fflate`, `lenis`, `matter-js`, `marked`, `pdf-lib`, `@pdf-lib/standard-fonts`, `@pdf-lib/upng`, `pako`, `three`, `turndown`, `tslib`, `@types/*`): Permissive licenses permitting static web distribution when preserving copyright and permission notices in distributed license files.
- **Apache License 2.0** (`pdfjs-dist`, including `public/assets/pdfjs/` worker, `cmaps/`, and `standard_fonts/`, plus `@mathjax/src` and `@mathjax/mathjax-stix2-font`): Permits redistribution and static hosting provided copyright notices, Apache-2.0 license terms, and any upstream NOTICE entries are preserved.
- **Dual `(MPL-2.0 OR Apache-2.0)` (`dompurify`):** Distributed under Apache-2.0 terms alongside the rest of Malaf's client-side bundle.
- **SIL Open Font License 1.1 (`OFL-1.1`)** (`Bricolage Grotesque Variable`, `Figtree Variable`, `JetBrains Mono Variable`): Permits self-hosting and embedding WOFF2 font files inside web applications with no font-CDN calls; standalone font files may not be sold by themselves.
- **Creative Commons Attribution 4.0 International (`CC BY 4.0`)** (`dimensional-doorway.glb`): `"Dimensional Doorway"` by `vinish.dev` (`https://vinish.dev/free-3d-models/`), used under CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`). No modifications claimed beyond staging in `public/assets/models/`.
