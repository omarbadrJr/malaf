# Vite-File — 3D Operation Animation System (`docs/ANIMATION_SYSTEM.md`)

> **Status: Phases 1–3 Implemented (Core 3D Runtime, Shared Procedural Document Character, Flagship Compression Scene, and `/compress-image` Tool) — Phases 4–6 Planned**
>
> This document defines Vite-File's 3D file-operation animation system using Three.js and Anime.js v5. Phases 1–3 (`src/operations/`, `src/animations/3d/`, and `src/components/operation-animation.ts`) are live on `/compress-image` (`CompressionScene`), while `/crop-image`, `/resize-image`, `/convert-image`, and all 6 PDF tools currently run in 2D-only mode (`force2D: true`, `hideWhenIdle: true`). Phases 4–6 scenes remain planned.

---

## 1. Purpose & Three-System Separation

Vite-File's file-operation pipeline separates processing, 3D choreography, and UI hosting into three decoupled layers:

1. **Processing Engines (`src/operations/` — *implemented for Phase 2 image & Phase 3 PDF tools; supersedes `src/features/`*)**
   - Pure client-side TypeScript modules for image and PDF processing (`src/operations/image/`, `src/operations/pdf/`, `src/operations/shared/`).
   - Emit typed progress and lifecycle events (`0..1` progress, phase labels, completion/error/cancellation) via a shared operation controller.
   - Strictly decoupled from DOM rendering, UnoCSS, and Three.js.

2. **3D Animation Stage (`src/animations/3d/` — *Phases 1–3 implemented; Phases 4–6 planned*)**
   - Self-contained Three.js + Anime.js v5 runtime organized into:
     - `core/` — shared `WebGLRenderer`, scene manager, GLTF asset loader/cache, animation manager/controller/lifecycle, progress bridge, and performance monitor.
     - `scenes/` — `shared/` lighting, camera, environment, and base scene; `image/compression-scene.ts` implemented, with additional per-tool scenes planned under `image/`, `pdf/`, and `archive/`.
     - `choreography/` — Anime.js v5 timelines (`compression-timeline.ts` implemented; `conversion-timeline.ts`, `resize-timeline.ts`, `crop-timeline.ts`, `merge-timeline.ts`, `split-timeline.ts`, `zip-timeline.ts` planned).
     - `objects/` — reusable 3D wrappers and procedural props (`file-character.ts`, `paper-object.ts`, `particle-system.ts`, `impact-burst.ts`, `paper-strips.ts`, `procedural-geometry.ts`, `portal-effects.ts`).
     - `effects/` — camera shake, glow, squash-and-stretch, trails, and screen effects.
     - `audio/` — optional, muted-by-default sound manager and effects (`sound-manager.ts`, `sound-effects.ts`).
     - `utils/` — model, geometry, and animation helpers.
   - Consumes normalized progress and state transitions; never owns file bytes or download logic.

3. **UI Host (`src/components/operation-animation.ts` — *implemented*)**
   - Vanilla TypeScript DOM component that mounts the 3D canvas (or 2D fallback), renders `tabular-nums` progress readouts, wires a cancel button, and publishes `aria-live` status announcements.
   - Follows `docs/UI.md` and `docs/BRAND.md` design tokens.

---

## 2. Three.js + Anime.js v5 Integration

- **Single Shared `WebGLRenderer`:** `core/renderer.ts` will own a single `THREE.WebGLRenderer` instance reused across scenes and tool lifecycles to prevent browser WebGL context exhaustion.
- **Dynamic Lazy Loading:** `three` and `GLTFLoader` will be loaded exclusively via dynamic `import('three')` on routes/operations that invoke the 3D stage. The initial homepage bundle must remain `≤ 500 KB` gzipped per `docs/TECH_STACK.md`.
- **Whole-Object Choreography:** Anime.js v5 drives Three.js `Object3D` transforms (`position`, `rotation`, `scale`), squash-and-stretch, camera shake, and procedural particle/material properties. No Blender rigging or embedded GLB animation clips are required.

---

## 3. Lifecycle, Asset Caching & Memory Disposal

- **Per-Session GLB Cache (`core/asset-loader.ts`):** Loads only the `.glb` models required by the active operation and caches parsed scenes per session with safe cloning/reuse.
- **Explicit Disposal (`core/scene-manager.ts`, `core/animation-lifecycle.ts`):** Every scene teardown, operation completion, or cancellation must:
  - Stop/revert active Anime.js timelines.
  - Dispose geometries, materials, and textures created by the scene.
  - Remove resize, pointer, and WebGL listeners.
- **WebGL Context Loss:** Attach `webglcontextlost` and `webglcontextrestored` listeners on the renderer's canvas. On context loss (or if context creation fails), fall back immediately to the 2D progress UI without interrupting the underlying file operation.

---

## 4. Progress Synchronization & State Machine

### 4.1 Animation States

All operation stages share a deterministic state machine:

| State | Meaning |
|---|---|
| `idle` | No active operation; stage resting or document in entrance idle loop. |
| `preparing` | Lazy-loading operation engine / 3D assets and initializing scene. |
| `processing` | File operation in progress; `progress-bridge.ts` drives active choreography without inventing fake progress percentages. |
| `finalizing` | Processing finished; encoding/result wrap-up. |
| `success` | Completed; download CTA and real size summary are immediately available while Sequence E celebrates. |
| `error` | Operation failed; stage settles with error shake and surfaces accessible `role="alert"` feedback. |
| `cancelled` | User cancelled; timelines stop, WebGL resources reset/dispose, and UI clears. |

### 4.2 Hard UX Rule (Never Delay Downloads)

Animations must **never** delay file processing or block downloads. If an operation completes before a timeline finishes (e.g., a small image compresses in 40 ms), `progress-bridge.ts` must fast-forward or settle immediately to `success` so the user can download their output without artificial waiting.

---

## 5. Accessibility, Reduced Motion, Fallbacks & Audio

- **`prefers-reduced-motion: reduce`:** Skip mounting the 3D WebGL stage and render a clean 2D progress bar and completion state with `tabular-nums` counters and `aria-live` announcements.
- **Automatic 2D Fallback:** Triggered when WebGL is unavailable, `webglcontextlost` fires, or `core/performance-monitor.ts` detects constrained hardware / sustained low FPS. `SceneManager` feeds rendered frame timestamps to `PerformanceMonitor`, which falls back once after sustained frames below the 30 FPS target (ignoring mount warmup and background-tab pauses) or immediately on low-core/low-memory environments; `OperationAnimation` then hides and disposes the 3D stage without interrupting the underlying operation.
- **Optional Audio (Muted by Default):** `audio/sound-manager.ts` and `audio/sound-effects.ts` are **muted by default** and require explicit user opt-in before playing any sound.
- **Canonical Color Tokens:** Scene lighting, rim lights, particles, and UI overlays must align with canonical `docs/BRAND.md` tokens — Cobalt (`#2248E6` / `#669AFF`), Mint (`#4AD4A3` / `#4FD6A8`), Marigold (`#F7B93E` / `#DBA032`), Vermilion (`#C93325` / `#FF8373`), Teal (`#0C7458` / `#4FD6A8`), Amber (`#9A5600` / `#F2B94B`), and Paper (`#FBFBF9` / `#F4F1EA`) — rather than legacy off-brand hex palettes (`#635BFF`, `#FFCA58`, `#72D9B0`, `#FF806E`, `#FAF9F6`).

---

## 6. Phased Implementation Roadmap (Phases 1–6)

1. **Phase 1 — Foundation *(Implemented)*:** Installed `three` and `@types/three` (`docs/TECH_STACK.md §5`), moved the 10 `.glb` files into `public/assets/models/`, added `/assets/models/*` cache headers in `public/_headers`, built the shared `WebGLRenderer`, GLB loader/cache, and base scene lifecycle under `src/animations/3d/`, and verified rendering `boxing-glove.glb`.
2. **Phase 2 — Core Plumbing & UI Host *(Implemented)*:** Implemented `src/operations/shared/` (`operation-types.ts`, `operation-controller.ts`, `file-validation.ts`, `download.ts`), `src/animations/3d/core/progress-bridge.ts`, and `src/components/operation-animation.ts` with 2D and `prefers-reduced-motion` fallbacks.
3. **Phase 3 — First Vertical Slice *(Implemented)*:** Implemented shared procedural `FileCharacter` (`objects/file-character.ts`), `ParticleSystem`, `ImpactBurst`, `CameraShake`, `squash-stretch.ts`, muted-by-default Web Audio `SoundManager`, `CompressionChoreography` (Sequences A–E), `CompressionScene` (`boxing-glove.glb` + procedural document character), real HTML5 Canvas `compressImage` (`src/operations/image/compression.ts`), and the `/compress-image` MPA tool route.
4. **Phase 4 — Remaining Image Scenes:** Implement `conversion`, `resize`, `crop`, `rotate`, and `flip` scenes and timelines.
5. **Phase 5 — PDF & Archive Scenes:** Implement `merge`, `split`, `reorder`, `delete-pages`, `rotate`, `pdf-to-images`, `images-to-pdf`, and `zip` scenes and timelines.
6. **Phase 6 — Polish & Optimization:** Tune `performance-monitor.ts` thresholds, add optional muted-by-default audio, and evaluate GLB texture/geometry optimization.

---

## 7. Architecture Decision Log

| Decision | Rationale |
|---|---|
| **Single shared `WebGLRenderer`** | Prevents hitting browser WebGL context limits when users run multiple operations or switch tools. |
| **Lazy `import('three')` (`docs/TECH_STACK.md §5`)** | Satisfies the change-control policy and preserves the `≤ 500 KB` gzipped initial app shell budget on the homepage. |
| **Whole-object Anime.js choreography** | Eliminates Blender rigging overhead; all 10 GLBs can be animated immediately via Three.js `Object3D` transforms and procedural effects. |
| **`src/operations/` naming alignment** | Supersedes `src/features/` across planned architecture docs so processing engines and operation controllers share one consistent namespace. |
| **`/assets/models/*` caching strategy** | `public/_headers` sets `immutable` on `/assets/*` for hashed Vite bundles; unhashed `.glb` files need a separate `/assets/models/*` header rule or versioned filenames to avoid stale 1-year caches. |
| **Draco WASM CSP tradeoff** | Draco-compressed GLBs require a WASM decoder and `'wasm-unsafe-eval'` in `public/_headers` CSP; avoid Draco unless explicitly approved. |
