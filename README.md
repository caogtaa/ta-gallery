<div align="center">

# TA Gallery

**One testbed. One light. One camera. 107 rendering techniques, side by side.**

<p align="center">
  <b>English</b> | <a href="./README_zh.md">简体中文</a>
</p>

<p align="center">
  <a href="https://caogtaa.github.io/ta-gallery/?lang=en"><b>▶ Live Gallery</b></a>
  &nbsp;·&nbsp;
  <a href="https://caogtaa.github.io/ta-gallery/?lang=zh">中文站点</a>
</p>

![techniques](https://img.shields.io/badge/techniques-107-B4462F?style=flat-square)
![fields](https://img.shields.io/badge/fields-12-1C1814?style=flat-square)
![live demos](https://img.shields.io/badge/live%20demos-98-5B6B4A?style=flat-square)
![three.js](https://img.shields.io/badge/three.js-r176-1C1814?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square)
[![License: MIT](https://img.shields.io/badge/License-MIT-5B6B4A?style=flat-square)](./LICENSE)

</div>

<p align="center">
  <img src="web/public/shots/cover/shadows-1280.jpg" width="32%" alt="Shadow testbed" />
  <img src="web/public/shots/cover/npr-1280.jpg" width="32%" alt="NPR character pass" />
  <img src="web/public/shots/cover/water-1280.jpg" width="32%" alt="Gerstner ocean" />
</p>

<p align="center"><sub>Shadow gym · Anime character pass · Gerstner ocean — captured live from the running gallery.</sub></p>

---

## Why another rendering reference?

Most material hands you an isolated shader snippet. TA Gallery hands you a controlled A/B: sibling techniques share one procedural testbed, one light rig, one camera and one animation clock — so what changes between the two sides is the technique, not the scene.

Every entry is an engineering decision aid rather than a pretty picture: what it costs on a mobile GPU, what it buys you visually, what you give up to get it, and how to carry it to another engine.

## Highlights

- **Shared testbed per field** — all techniques in a field run in the same procedural scene (e.g. `shadow-gym`), with pixel-aligned **split curtain** and **side-by-side** views. Camera, light and animation stay in lockstep.
- **Engineering-grade comparison matrix** — minimum graphics API (GLES 2.0 / 3.0 / WebGPU / DX12), mobile TBDR suitability, pass / render-target bandwidth, texture taps, memory notes, and an explicit **gains vs. sacrifices** verdict for every technique.
- **Hardware constraint simulator** — switch 256 / 512 / 1024 / 2048 shadow maps and low / medium / high sampling tiers in one click, so a desktop frame rate never lies about a mobile budget. Optional Arm Mali Offline Compiler (`malioc`) metrics: registers, ALU / texture cycles, bound pipeline.
- **Agent-native by design** — `core/` is clean, explicit GLSL ES 3.0, decoupled from the Three.js glue. `agent/SKILL.md` + a tiny `agent/index.json` + porting guides give an agent a low-token, step-by-step path to Unity URP, UE5 or Godot.
- **Lean on purpose** — procedural testbeds live in this repo; next-gen features the browser cannot run (Virtual Shadow Maps, Lumen, GPU-driven foliage) are kept as `external-only` entries with full architecture notes, core code and links to engine projects.

## What's inside

| Field | # | What you compare |
| :--- | :--: | :--- |
| Shadows | 5 | Blob → planar → PCF → PCSS → Virtual Shadow Maps |
| Reflections & Global Illumination | 8 | Box-projected cubemap → SSR → SSGI → SH GI → split-sum IBL, dual lightmaps and SH time keys |
| Fog & Atmospheric Scattering | 7 | Analytical height fog → exponential fog → froxel / ray-marched volumetrics, [Lantern Walk](categories/fog/tiled-spheres/spec.md) |
| Sky, Atmosphere & Volumetric Clouds | 6 | Gradient sky → Rayleigh–Mie → Hillaire LUT → ray-marched clouds |
| Foliage & Grass Rendering | 16 | Alpha cards vs. instanced blades, wind & trampling, t3ssel8r 3D pixel-art grass / [6.3 Astra Remake](categories/foliage/pixel-art-grass-astra/spec.md), LOD impostors, [Grass Trails](categories/foliage/sliding-trails/spec.md), [Mossy Stones](categories/foliage/shell-moss/spec.md), [Vegetation Painter](categories/foliage/gpu-brush/spec.md) |
| Water & Fluid Simulation | 12 | Mobile Fresnel / Tiled Flow → Wind Waker cel toon ocean → depth refraction / caustics → Gerstner → projected grid & Bruneton BRDF → underwater meniscus / Snell's Window → PDE ripples → [Interactive shallows](categories/water/tidal-shallows/spec.md) → Navier-Stokes → cascaded FFT / SPH, [Terrain River](categories/water/river-transport/spec.md) |
| Terrain Rendering & Landscape LOD | 7 | Splatmaps, height blending, triplanar cliffs, anti-tiling, clipmap / CDLOD, [Terrain Erosion](categories/terrain/slab-erosion/spec.md) |
| Non-Photorealistic Rendering (NPR) | 13 | [Ink wash landscape](categories/npr/ink-wash/spec.md), cel ramps, inverted-hull vs. screen-space outlines, hatching, surface-stable fractal dither, Kuwahara, MatCap, toon SSS and nylon |
| Post-Processing & HDR Pipeline | 11 | Tonemap / LUT / Color Adjustment, Dual Kawase bloom, SSAO / GTAO, 10-mode image blur & DoF, glitch art, pixelize, edge detection, vignette, FXAA / SMAA, TAA & upscaling, [Overdraw Lab](categories/post-processing/depth-cost/spec.md) |
| Navigation & Crowd Avoidance | 6 | Grid A\* + JPS → NavMesh funnel → flow field → ORCA / RVO2 → context steering |
| VFX, Particles & Decals | 12 | Hardware-depth soft particles & overdraw → flipbook playback → motion vector interpolation → triplanar/Voronoi dissolve & burn edge → heat haze & chromatic shockwave refraction → depth-reconstructed screen-space decals → GPU compute particles, sphere transitions and compute blocks, [Dissolve Embers](categories/vfx-decals/mesh-embers/spec.md), [Procedural Vortex](categories/vfx-decals/stateless-vortex/spec.md) |
| Rain Effects | 4 | [GPU Instancing · World-Space Rain & Splashes](categories/rain/streak-splash/spec.md), [Normal Perturbation & Planar Reflection · Wet Pavement & Puddle Ripples](categories/rain/wet-pavement/spec.md), [Screen-Space Post-Processing · Pixel Art Rain & Ground Spatter](categories/rain/pixel-rain/spec.md), [timed character droplets](categories/rain/character-rain/spec.md) |
| **Total** | **107** | **96 run live in the browser; 11 are `external-only` engine features** |

Search **Procedural Pixels** to find all 9 studies. The four compute studies include simplified WebGL2 paths. The lab displays the active backend.

In the lab, expand Draw events to freeze a sampled list of WebGL draws, compare changes or export CSV. Texture size estimates count unique sampled textures including mip levels. They exclude unsampled attachments, driver alignment, CPU copies and storage buffers. MiB/f estimates RT traffic per frame. See Sumzap’s [frame event analysis](https://tech.sumzap.co.jp/entry/frame-debugger-all-events-to-csv) and [texture memory calculations](https://tech.sumzap.co.jp/entry/texture-memory-analyzation).

<p align="center">
  <img src="web/public/shots/tech/water-underwater-transition-800.jpg" width="32%" alt="Underwater waterline split" />
  <img src="web/public/shots/tech/foliage-pixel-art-grass-800.jpg" width="32%" alt="t3ssel8r pixel art grass" />
  <img src="web/public/shots/tech/npr-anime-character-npr-800.jpg" width="32%" alt="Anime character NPR" />
</p>

## Three ways to read it

| URL | View | Best for |
| :--- | :--- | :--- |
| `/?view=home` | Curated gallery | Browsing by field, picking techniques, opening a demo |
| `/?view=table` | Full comparison matrix | Filtering by API / mobile tier / cost, reading trade-offs |
| `/?view=lab&tech=shadows/pcf-shadow` | Lab with A/B viewport | Dragging the wipe, tuning parameters, inspecting source and specs |

Add `&lang=en` or `&lang=zh` to any URL to share a specific language view. `?capture=1&tech=<id>` mounts a chrome-free fullscreen demo for the screenshot pipeline.

## Built for AI agents

Point a coding agent at this repo and reference `agent/SKILL.md`. It enables a progressive, low-token workflow: route → read only the minimal context → port with a self-check checklist.

> Using the workflow in `agent/SKILL.md`, pick a GLES 2.0 shadow technique from TA Gallery for a mobile MOBA scene, then port the recommendation to a Unity URP project with SRP Batcher–compatible ShaderLab/HLSL.

The agent reads only what it needs: `agent/index.json` for routing, the technique's `meta.yaml` + `spec.md`, `core/` shaders, and the relevant porting guide — never the whole gallery.

## Quick start

```bash
pnpm install

# Validate every category/technique schema, cross-reference and binary size budget
pnpm run validate

# Rebuild the web catalog, agent/index.json and agent/search-index.json
pnpm run build:index

# Check search coverage, ranking and destinations
pnpm exec tsx --test scripts/search.test.ts

# Interactive gallery: http://localhost:5173
pnpm run dev

# (Optional) Collect real Mali-G78 static metrics if malioc is installed
pnpm run bench:malioc -- --core Mali-G78 --write

# (Optional) Re-capture gallery thumbnails; requires `pnpm run dev` in another terminal
pnpm run shots

# Production build into dist/
pnpm run build
```

Pushing to `master` runs the same build in GitHub Actions and publishes `dist/` to GitHub Pages at **https://caogtaa.github.io/ta-gallery/**.

## Homepage search

Press `/` on the gallery homepage to search in Chinese or English. Use the arrow keys and Enter to open a field, technique or external example. External links open in a new tab.

Maintain extra keywords by catalog ID and external case lists in [content/search.json](content/search.json). Run `pnpm run build:index` to merge them with both titles and technique tags from the catalog. The homepage reads [agent/search-index.json](agent/search-index.json) locally. Each entry has a kind, ID, localized titles and keywords. The parent ID points to the field or source site, and external entries include the destination URL.

## Lab profiling

Use **Core only** above the canvas to hide supporting objects in both views. Fire retains the fluid solver, glow, flame and sparks. Effects that need scene color or depth capture it once and show **Frozen inputs**. Switch back to the full scene to refresh that input. Scene CPU updates may continue.

GPU Frame Time averages up to 30 valid asynchronous samples per view. WebGL2 times the viewport including offscreen work. WebGPU samples native compute through render every six frames, excluding the WebGL presentation copy. Unsupported timers show no estimate. Draw and resource counters update about four times a second. WebGL counts unique linked textures and offscreen targets. WebGPU counts native color and depth attachments separately. MiB/frame is an estimate.

**Fill rate** and **Overdraw** replay screen draws at up to 512 pixels on the long edge. Choose **Geometry** to ignore depth and discard, **Depth-tested** (default) to restore depth tests, depth writes and prepasses, or **Visible** to also honor discard. Only color draws add layers. Transparent layers and fragments covered later still count. Offscreen passes and objects culled before submission are excluded.

Coverage measures touched pixels. Fill averages layers over the entire viewport. MP/f estimates millions of fragments per frame. Every 650 ms at most, the profiler compares the same frame with and without depth rejection using 1 − depth-tested fill / geometry fill. Both replays skip color-pass discard, so cutout holes can write depth. This estimates rejected coverage rather than hardware Early-Z hits, shader invocations or time saved. RGBA8 counts cap at 120 per pixel. ≥ marks a lower bound and — means no geometry or saturated depth counts. Replays run outside GPU queries but affect FPS. Switch back to normal rendering for timing.

The mobile tab lists offline GLSL reports by stage and variant. Run `pnpm run bench:malioc --inventory --write` followed by `pnpm run build:index` to refresh them. Source hashes filter stale reports. The compiler provides work and uniform counts and the share of 16-bit arithmetic. It does not break out FP16 and FP32 register counts or analyze WGSL.

## Repository layout

```text
.github/workflows/      GitHub Pages build and deploy
schema/                 JSON Schema for categories and techniques
scripts/                validate / build-index / malioc-bench / capture-shots
agent/                  SKILL.md protocol + generated index.json router
content/i18n/en/        English editorial copy, one file per field
porting-guides/         Cross-engine conventions and the Unity URP guide
shared/                 Procedural testbeds, scissor compare engine, assets
categories/             The 107 entries: meta.yaml / spec.md / core/ / demo.ts
web/                    Vite + React + Tailwind gallery (three views)
```

## Content language

The web gallery is fully bilingual. English covers all UI, the 12 field descriptions and every technique's summary, trade-offs, mobile/TBDR notes, texture and memory costs, plus the comparison table and lab labels. The 107 `spec.md` documents, `agent/SKILL.md` and `porting-guides/` stay Chinese-only as the single source of truth; the English lab marks the spec panel as *originally written in Chinese*. The first visit follows the browser language, and the choice is remembered in `localStorage`.

---

## Credits & License

- **Fonts** — Source Han Serif CN (subset) under the SIL Open Font License, see [`web/src/assets/fonts/OFL.txt`](web/src/assets/fonts/OFL.txt).
- **Character models** — Mixamo assets, attribution in [`shared/assets/characters/ATTRIBUTION.md`](shared/assets/characters/ATTRIBUTION.md).
- **Explosion flipbooks** — `Explosion Main.png` and `Explosion MV.png` come from the `Explosion 01.unitypackage` attachment shared by Rowlan in [Using Embergen in Unity](https://discussions.unity.com/t/using-embergen-in-unity/862111) on Unity Discussions. The gallery uses WebP conversions. For custom effects, export a flipbook and a matching motion vector atlas from EmberGen.
- **Engine** — built on [Three.js](https://threejs.org), React, Vite and Tailwind CSS.

The project code and documentation use the **[MIT License](./LICENSE)**. See the original sources for usage terms for third-party fonts, character models, and explosion textures.
