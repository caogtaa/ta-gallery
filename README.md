<div align="center">

# TA Gallery

**One testbed. One light. One camera. 61 rendering techniques, side by side.**

**同一个测试场，同一束光，同一台相机 — 61 项实时渲染技巧，并排对比。**

[English](#english) · [中文](#中文)

<p align="center">
  <a href="https://caogtaa.github.io/ta-gallery/"><b>▶ Live gallery · 在线体验</b></a>
  &nbsp;·&nbsp;
  <a href="https://caogtaa.github.io/ta-gallery/?lang=en">English view</a>
</p>

![techniques](https://img.shields.io/badge/techniques-61-B4462F?style=flat-square)
![fields](https://img.shields.io/badge/fields-10-1C1814?style=flat-square)
![live demos](https://img.shields.io/badge/live%20demos-51-5B6B4A?style=flat-square)
![three.js](https://img.shields.io/badge/three.js-r176-1C1814?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square)

</div>

<p align="center">
  <img src="web/public/shots/cover/shadows-1280.jpg" width="32%" alt="Shadow testbed" />
  <img src="web/public/shots/cover/npr-1280.jpg" width="32%" alt="NPR character pass" />
  <img src="web/public/shots/cover/water-1280.jpg" width="32%" alt="Gerstner ocean" />
</p>

<p align="center"><sub>Shadow gym · Anime character pass · Gerstner ocean — captured live from the running gallery.</sub></p>

---

## English

### Why another rendering reference?

Most material hands you an isolated shader snippet. TA Gallery hands you a controlled A/B: sibling techniques share one procedural testbed, one light rig, one camera and one animation clock — so what changes between the two sides is the technique, not the scene.

Every entry is an engineering decision aid rather than a pretty picture: what it costs on a mobile GPU, what it buys you visually, what you give up to get it, and how to carry it to another engine.

### Highlights

- **Shared testbed per field** — all techniques in a field run in the same procedural scene (e.g. `shadow-gym`), with pixel-aligned **split curtain** and **side-by-side** views. Camera, light and animation stay in lockstep.
- **Engineering-grade comparison matrix** — minimum graphics API (GLES 2.0 / 3.0 / WebGPU / DX12), mobile TBDR suitability, pass / render-target bandwidth, texture taps, memory notes, and an explicit **gains vs. sacrifices** verdict for every technique.
- **Hardware constraint simulator** — switch 256 / 512 / 1024 / 2048 shadow maps and low / medium / high sampling tiers in one click, so a desktop frame rate never lies about a mobile budget. Optional Arm Mali Offline Compiler (`malioc`) metrics: registers, ALU / texture cycles, bound pipeline.
- **Agent-native by design** — `core/` is clean, explicit GLSL ES 3.0, decoupled from the Three.js glue. `agent/SKILL.md` + a tiny `agent/index.json` + porting guides give an agent a low-token, step-by-step path to Unity URP, UE5 or Godot.
- **Lean on purpose** — procedural testbeds live in this repo; next-gen features the browser cannot run (Virtual Shadow Maps, Lumen, GPU-driven foliage) are kept as `external-only` entries with full architecture notes, core code and links to engine projects.

### What's inside

| Field | # | What you compare |
| :--- | :--: | :--- |
| Shadows | 5 | Blob → planar → PCF → PCSS → Virtual Shadow Maps |
| Reflections & Global Illumination | 6 | Box-projected cubemap → SSR → SSGI → SH GI → split-sum IBL |
| Fog & Atmospheric Scattering | 5 | Analytical height fog → exponential fog → froxel / ray-marched volumetrics |
| Sky, Atmosphere & Volumetric Clouds | 6 | Gradient sky → Rayleigh–Mie → Hillaire LUT → ray-marched clouds |
| Foliage & Grass Rendering | 6 | Alpha cards vs. instanced blades, LOD impostors, wind and trampling |
| Water & Fluid Simulation | 6 | Mobile Fresnel → Gerstner → depth refraction / caustics → FFT / SPH |
| Terrain Rendering & Landscape LOD | 6 | Splatmaps, height blending, triplanar cliffs, anti-tiling, clipmap / CDLOD |
| Non-Photorealistic Rendering (NPR) | 9 | Cel ramps, inverted-hull vs. screen-space outlines, hatching, Kuwahara, MatCap |
| Post-Processing & HDR Pipeline | 6 | Bloom, depth of field, SSAO / GTAO, anti-aliasing, tonemap / LUT, TAA and upscaling |
| Navigation & Crowd Avoidance | 6 | Grid A\* + JPS → NavMesh funnel → flow field → ORCA / RVO2 → context steering |
| **Total** | **61** | **51 run live in the browser; 10 are `external-only` engine features** |

<p align="center">
  <img src="web/public/shots/tech/shadows-pcf-shadow-800.jpg" width="32%" alt="PCF shadows" />
  <img src="web/public/shots/tech/fog-froxel-volumetric-fog-800.jpg" width="32%" alt="Froxel volumetric fog" />
  <img src="web/public/shots/tech/npr-anime-character-npr-800.jpg" width="32%" alt="Anime character NPR" />
</p>

### Three ways to read it

| URL | View | Best for |
| :--- | :--- | :--- |
| `/?view=home` | Curated gallery | Browsing by field, picking techniques, opening a demo |
| `/?view=table` | Full comparison matrix | Filtering by API / mobile tier / cost, reading trade-offs |
| `/?view=lab&tech=shadows/pcf-shadow` | Lab with A/B viewport | Dragging the wipe, tuning parameters, inspecting source and specs |

Add `&lang=en` to any URL to share the English view. `?capture=1&tech=<id>` mounts a chrome-free fullscreen demo for the screenshot pipeline.

### Built for AI agents

Point a coding agent at this repo and reference `agent/SKILL.md`. It enables a progressive, low-token workflow: route → read only the minimal context → port with a self-check checklist.

> Using the workflow in `agent/SKILL.md`, pick a GLES 2.0 shadow technique from TA Gallery for a mobile MOBA scene, then port the recommendation to a Unity URP project with SRP Batcher–compatible ShaderLab/HLSL.

The agent reads only what it needs: `agent/index.json` for routing, the technique's `meta.yaml` + `spec.md`, `core/` shaders, and the relevant porting guide — never the whole gallery.

### Quick start

```bash
pnpm install

# Validate every category/technique schema, cross-reference and binary size budget
pnpm run validate

# Rebuild agent/index.json and the web catalog (also merges content/i18n/en)
pnpm run build:index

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

### Repository layout

```text
.github/workflows/      GitHub Pages build and deploy
schema/                 JSON Schema for categories and techniques
scripts/                validate / build-index / malioc-bench / capture-shots
agent/                  SKILL.md protocol + generated index.json router
content/i18n/en/        English editorial copy, one file per field
porting-guides/         Cross-engine conventions and the Unity URP guide
shared/                 Procedural testbeds, scissor compare engine, assets
categories/             The 61 entries: meta.yaml / spec.md / core/ / demo.ts
web/                    Vite + React + Tailwind gallery (three views)
```

### Content language

The site is fully bilingual. English covers all UI, the 10 field descriptions and every technique's summary, trade-offs, mobile/TBDR notes, texture and memory costs, plus the comparison table and lab labels. The 61 `spec.md` documents, `agent/SKILL.md` and `porting-guides/` stay Chinese-only as the single source of truth; the English lab marks the spec panel as *originally written in Chinese*. The first visit follows the browser language, and the choice is remembered in `localStorage`.

---

## 中文

### 为什么再做一份渲染参考？

大多数资料给你一段孤立的 shader 片段。TA Gallery 给你一次受控对照：同类技巧共用同一个程序化测试场、同一套灯光、同一台相机和同一个动画时钟 —— 两侧之间变化的只有技术本身，而不是场景。

每一条都是工程决策依据，而不是一张好看的图：它在移动 GPU 上花多少、视觉上换回什么、为此牺牲什么，以及怎样迁移到别的引擎。

### 核心特性

- **同类共用测试场** — 同一分类下的技巧运行在同一个程序化场景里（如 `shadow-gym`），提供像素对齐的**卷帘对比**与**并排双视口**，相机、光照与动画时间戳完全同步。
- **工程化对比矩阵** — 最低图形 API（GLES 2.0 / 3.0 / WebGPU / DX12）、移动端 TBDR 适配评级、Pass / RT 带宽、纹理采样次数、内存开销，以及每项技术明确的**得到了什么 / 牺牲了什么**。
- **硬件约束模拟器** — 一键切换 256 / 512 / 1024 / 2048 阴影分辨率与低 / 中 / 高采样档位，避免 PC 帧率误导手游预算；可选接入 Arm Mali Offline Compiler（`malioc`）读取寄存器、ALU / 纹理周期与瓶颈管线。
- **AI Agent 原生友好** — `core/` 是干净、显式的 GLSL ES 3.0，与 Three.js 胶水代码物理分离。`agent/SKILL.md` + 极小的 `agent/index.json` + 移植手册，让 Agent 以低 Token 成本按步骤迁移到 Unity URP、UE5 或 Godot。
- **刻意保持轻量** — 主库以程序化测试场为主；浏览器跑不动的次世代特性（Virtual Shadow Maps、Lumen、GPU-driven 植被）以 `external-only` 条目保留完整架构说明、核心代码与外链工程。

### 收录内容

| 技术面 | 数量 | 对比内容 |
| :--- | :--: | :--- |
| 阴影渲染 | 5 | Blob → 平面投影 → PCF → PCSS → Virtual Shadow Maps |
| 反射与全局光照 | 6 | 盒投影 Cubemap → SSR → SSGI → 球谐 GI → Split-sum IBL |
| 雾与大气散射 | 5 | 解析高度雾 → 指数雾 → Froxel / 光线步进体积雾 |
| 天空、大气与体积云 | 6 | 渐变天空 → Rayleigh–Mie → Hillaire LUT → 光线步进云 |
| 植被与草地 | 6 | Alpha 卡片 vs. 实例化草叶、LOD Impostor、风场与踩踏 |
| 水体与流体模拟 | 6 | 移动端 Fresnel → Gerstner → 深度折射 / 焦散 → FFT / SPH |
| 地形与景观 LOD | 6 | Splatmap、高度混合、三平面悬崖、防平铺、Clipmap / CDLOD |
| 非真实感渲染（NPR） | 9 | 色阶 Ramp、反向外扩 vs. 屏幕空间描边、排线、Kuwahara、MatCap |
| 后处理与 HDR 管线 | 6 | Bloom、景深、SSAO / GTAO、抗锯齿、Tonemap / LUT、TAA 与超分 |
| 寻路与集群避障 | 6 | Grid A\* + JPS → NavMesh Funnel → 流场 → ORCA / RVO2 → 上下文转向 |
| **合计** | **61** | **51 项可在浏览器实时运行，10 项为 `external-only` 引擎特性** |

<p align="center">
  <img src="web/public/shots/tech/shadows-pcf-shadow-800.jpg" width="32%" alt="PCF 阴影" />
  <img src="web/public/shots/tech/fog-froxel-volumetric-fog-800.jpg" width="32%" alt="Froxel 体积雾" />
  <img src="web/public/shots/tech/npr-anime-character-npr-800.jpg" width="32%" alt="二次元角色 NPR" />
</p>

### 三种阅读方式

| URL | 视图 | 适合做什么 |
| :--- | :--- | :--- |
| `/?view=home` | 精选画廊 | 按技术面浏览、挑选技巧、打开 Demo |
| `/?view=table` | 完整对比矩阵 | 按 API / 移动档位 / 成本筛选，阅读取舍 |
| `/?view=lab&tech=shadows/pcf-shadow` | 实验室 A/B 视口 | 拖动卷帘、调参、查看源码与规格 |

在任意 URL 后追加 `&lang=en` 即可分享英文界面；`?capture=1&tech=<id>` 会挂载无 UI 的全屏 Demo，供截图脚本使用。

### 给 AI Agent 使用

把本仓库作为工作区上下文或 Skill 接入 Coding Agent，引用 `agent/SKILL.md` 即可触发渐进式工作流：路由 → 只读最小上下文 → 带自检清单地移植。

> 请按 `agent/SKILL.md` 的流程，从 TA Gallery 筛选适合 GLES 2.0 移动端 MOBA 场景的阴影方案，并将推荐方案移植为兼容 SRP Batcher 的 Unity URP ShaderLab/HLSL。

Agent 只读它需要的部分：用 `agent/index.json` 路由，读取该技巧的 `meta.yaml` + `spec.md`、`core/` 着色器以及对应的移植手册 —— 而不是整个图库。

### 快速开始

```bash
pnpm install

# 校验所有分类 / 技巧 Schema、交叉引用与二进制体积上限
pnpm run validate

# 重建 agent/index.json 与前端目录数据（同时合并 content/i18n/en）
pnpm run build:index

# 启动交互式画廊：http://localhost:5173
pnpm run dev

# （可选）本机安装 malioc 时，采集 Mali-G78 静态编译数据
pnpm run bench:malioc -- --core Mali-G78 --write

# （可选）重新截取首页缩略图；需另开终端运行 pnpm run dev
pnpm run shots

# 静态生产构建，产物位于 dist/
pnpm run build
```

推送到 `master` 后，GitHub Actions 会执行同一套构建并把 `dist/` 发布到 **https://caogtaa.github.io/ta-gallery/**。

### 目录结构

```text
.github/workflows/      GitHub Pages 构建与部署
schema/                 分类与技巧的 JSON Schema 强校验定义
scripts/                validate / build-index / malioc-bench / capture-shots
agent/                  SKILL.md 协议 + 自动生成的 index.json 路由索引
content/i18n/en/        站点英文文案源，按技术面拆分
porting-guides/         跨引擎底层约定与 Unity URP 移植手册
shared/                 程序化测试场、Scissor 对比引擎与资产
categories/             61 项技巧：meta.yaml / spec.md / core/ / demo.ts
web/                    Vite + React + Tailwind 交互画廊（三种视图）
```

### 内容语言

站点已完整双语化：英文覆盖全部 UI、10 个技术面说明，以及每项技巧的摘要、取舍、移动端 / TBDR 说明、纹理与内存成本，并包含对比表与实验室标签。61 篇 `spec.md`、`agent/SKILL.md` 和 `porting-guides/` 保持中文唯一来源；英文实验室会在规格面板标注“原文为中文”。首次访问跟随浏览器语言，选择会记录在 `localStorage` 中。

---

## Credits & license

- **Fonts** — Source Han Serif CN (subset) under the SIL Open Font License, see [`web/src/assets/fonts/OFL.txt`](web/src/assets/fonts/OFL.txt).
- **Character models** — Mixamo assets, attribution in [`shared/assets/characters/ATTRIBUTION.md`](shared/assets/characters/ATTRIBUTION.md).
- **Engine** — built on [Three.js](https://threejs.org), React, Vite and Tailwind CSS.

This repository does not declare an open-source license yet. The code and written material are published for study and reference; please contact the author before commercial reuse or redistribution.
