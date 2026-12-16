<div align="center">

# TA Gallery

**同一个测试场，同一束光，同一台相机 — 107 项实时渲染技巧，并排对比。**

<p align="center">
  <a href="./README.md">English</a> | <b>简体中文</b>
</p>

<p align="center">
  <a href="https://caogtaa.github.io/ta-gallery/?lang=zh"><b>▶ 在线体验</b></a>
  &nbsp;·&nbsp;
  <a href="https://caogtaa.github.io/ta-gallery/?lang=en">English view</a>
</p>

![techniques](https://img.shields.io/badge/techniques-107-B4462F?style=flat-square)
![fields](https://img.shields.io/badge/fields-12-1C1814?style=flat-square)
![live demos](https://img.shields.io/badge/live%20demos-98-5B6B4A?style=flat-square)
![three.js](https://img.shields.io/badge/three.js-r176-1C1814?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square)
[![License: MIT](https://img.shields.io/badge/License-MIT-5B6B4A?style=flat-square)](./LICENSE)

</div>

<p align="center">
  <img src="web/public/shots/cover/shadows-1280.jpg" width="32%" alt="阴影测试场" />
  <img src="web/public/shots/cover/npr-1280.jpg" width="32%" alt="二次元角色 NPR" />
  <img src="web/public/shots/cover/water-1280.jpg" width="32%" alt="Gerstner 海浪" />
</p>

<p align="center"><sub>阴影测试场 · 二次元角色 NPR · Gerstner 海浪 — 均取自画廊实时渲染画面。</sub></p>

---

## 为什么再做一份渲染参考？

大多数资料给你一段孤立的 shader 片段。TA Gallery 给你一次受控对照：同类技巧共用同一个程序化测试场、同一套灯光、同一台相机和同一个动画时钟 —— 两侧之间变化的只有技术本身，而不是场景。

每一条都是工程决策依据，而不是一张好看的图：它在移动 GPU 上花多少、视觉上换回什么、为此牺牲什么，以及怎样迁移到别的引擎。

## 核心特性

- **同类共用测试场** — 同一分类下的技巧运行在同一个程序化场景里（如 `shadow-gym`），提供像素对齐的**卷帘对比**与**并排双视口**，相机、光照与动画时间戳完全同步。
- **工程化对比矩阵** — 最低图形 API（GLES 2.0 / 3.0 / WebGPU / DX12）、移动端 TBDR 适配评级、Pass / RT 带宽、纹理采样次数、内存开销，以及每项技术明确的**得到了什么 / 牺牲了什么**。
- **硬件约束模拟器** — 一键切换 256 / 512 / 1024 / 2048 阴影分辨率与低 / 中 / 高采样档位，避免 PC 帧率误导手游预算；可选接入 Arm Mali Offline Compiler（`malioc`）读取寄存器、ALU / 纹理周期与瓶颈管线。
- **AI Agent 原生友好** — `core/` 是干净、显式的 GLSL ES 3.0，与 Three.js 胶水代码物理分离。`agent/SKILL.md` + 极小的 `agent/index.json` + 移植手册，让 Agent 以低 Token 成本按步骤迁移到 Unity URP、UE5 或 Godot。
- **刻意保持轻量** — 主库以程序化测试场为主；浏览器跑不动的次世代特性（Virtual Shadow Maps、Lumen、GPU-driven 植被）以 `external-only` 条目保留完整架构说明、核心代码与外链工程。

## 收录内容

| 技术面 | 数量 | 对比内容 |
| :--- | :--: | :--- |
| 阴影渲染 | 5 | Blob → 平面投影 → PCF → PCSS → Virtual Shadow Maps |
| 反射与全局光照 | 8 | 盒投影 Cubemap → SSR → SSGI → 球谐 GI → Split-sum IBL、双 Lightmap 过渡、固定布局 SH 昼夜插值 |
| 雾与大气散射 | 7 | 解析高度雾 → 指数雾 → Froxel / 光线步进体积雾、[灯笼光雾](categories/fog/tiled-spheres/spec.md) |
| 天空、大气与体积云 | 6 | 渐变天空 → Rayleigh–Mie → Hillaire LUT → 光线步进云 |
| 植被与草地 | 16 | Alpha 卡片 vs. 实例化草叶、风场与踩踏、t3ssel8r 实时 3D 像素草与旋转防抖 / [6.3 Astra Remake](categories/foliage/pixel-art-grass-astra/spec.md)、LOD Impostor、[持续交互压痕](categories/foliage/sliding-trails/spec.md)、[绒苔覆盖岩石](categories/foliage/shell-moss/spec.md)、[植被笔刷](categories/foliage/gpu-brush/spec.md) |
| 水体与流体模拟 | 12 | 移动端 Fresnel / Tiled Directional Flow → 风之杖卡通水体 → 深度折射焦散 → Gerstner → 投影网格 & Bruneton 抗闪烁 BRDF & 干仓裁剪 → 水上/水下弯月面与斯涅尔之窗 → 浅水波 PDE → [浅水方程交互礁滩](categories/water/tidal-shallows/spec.md) → Navier-Stokes → 级联 FFT / SPH、[地形约束动态河流](categories/water/river-transport/spec.md) |
| 地形与景观 LOD | 7 | Splatmap、高度混合、三平面悬崖、防平铺、Clipmap / CDLOD、[近似地形侵蚀](categories/terrain/slab-erosion/spec.md) |
| 非真实感渲染（NPR） | 13 | [水墨山水](categories/npr/ink-wash/spec.md)、色阶 Ramp、反向外扩 vs. 屏幕空间描边、排线、表面稳定分形抖动、Kuwahara、MatCap、Toon SSS、尼龙织物 |
| 后处理与 HDR 管线 | 11 | Tonemap / LUT / 色彩调节、双重 Kawase 辉光、SSAO / GTAO、10 种图像模糊与景深、故障艺术、像素化、边缘检测、暗角、FXAA / SMAA、TAA 与超分、[Overdraw 受控实验](categories/post-processing/depth-cost/spec.md) |
| 寻路与集群避障 | 6 | Grid A\* + JPS → NavMesh Funnel → 流场 → ORCA / RVO2 → 上下文转向 |
| 实时特效与屏幕交互 | 12 | 硬件深度软粒子与 Overdraw → 纯 Flipbook 序列帧 → 运动向量插帧 → Triplanar/Voronoi 溶解与燃烧边 → 热浪折射与冲击波色散 → 深度反推屏幕空间延迟贴花 → GPU Compute 百万粒子、双场景切换、Compute 方块、[模型粒子化溶解](categories/vfx-decals/mesh-embers/spec.md)、[程序化龙卷风](categories/vfx-decals/stateless-vortex/spec.md) |
| 下雨效果 | 4 | [GPU 实例化 · 世界空间雨丝与落地飞溅](categories/rain/streak-splash/spec.md)、[法线扰动与平面反射 · 湿石板与积水涟漪](categories/rain/wet-pavement/spec.md)、[屏幕空间后处理 · 像素风雨幕与地面溅点](categories/rain/pixel-rain/spec.md)、[角色水珠时间贴图](categories/rain/character-rain/spec.md) |
| **合计** | **107** | **96 项可在浏览器实时运行，11 项为 `external-only` 引擎特性** |

首页搜索 **Procedural Pixels** 可找到全部 9 个案例。四项 Compute 案例提供简化的 WebGL2 兼容路径，实验室标注实际后端。

在实验室展开「绘制事件」可以查看采样帧的 WebGL 绘制提交，冻结列表后切换参数比较变化，也可以导出 CSV。纹理容量按当帧采样的纹理对象去重，估算包含 mip，不含未采样附件、驱动对齐、CPU 副本和存储缓冲。报告中的 MiB/f 表示每帧 RT 流量估算。参考 Sumzap 的 [帧事件分析](https://tech.sumzap.co.jp/entry/frame-debugger-all-events-to-csv) 和 [纹理内存计算](https://tech.sumzap.co.jp/entry/texture-memory-analyzation)。

<p align="center">
  <img src="web/public/shots/tech/water-underwater-transition-800.jpg" width="32%" alt="水上水下弯月面过渡" />
  <img src="web/public/shots/tech/foliage-pixel-art-grass-800.jpg" width="32%" alt="t3ssel8r 3D 像素草" />
  <img src="web/public/shots/tech/npr-anime-character-npr-800.jpg" width="32%" alt="二次元角色 NPR" />
</p>

## 三种阅读方式

| URL | 视图 | 适合做什么 |
| :--- | :--- | :--- |
| `/?view=home` | 精选画廊 | 按技术面浏览、挑选技巧、打开 Demo |
| `/?view=table` | 完整对比矩阵 | 按 API / 移动档位 / 成本筛选，阅读取舍 |
| `/?view=lab&tech=shadows/pcf-shadow` | 实验室 A/B 视口 | 拖动卷帘、调参、查看源码与规格 |

在任意 URL 后追加 `&lang=en` 或 `&lang=zh` 即可分享对应语言界面；`?capture=1&tech=<id>` 会挂载无 UI 的全屏 Demo，供截图脚本使用。

## 给 AI Agent 使用

把本仓库作为工作区上下文或 Skill 接入 Coding Agent，引用 `agent/SKILL.md` 即可触发渐进式工作流：路由 → 只读最小上下文 → 带自检清单地移植。

> 请按 `agent/SKILL.md` 的流程，从 TA Gallery 筛选适合 GLES 2.0 移动端 MOBA 场景的阴影方案，并将推荐方案移植为兼容 SRP Batcher 的 Unity URP ShaderLab/HLSL。

Agent 只读它需要的部分：用 `agent/index.json` 路由，读取该技巧的 `meta.yaml` + `spec.md`、`core/` 着色器以及对应的移植手册 —— 而不是整个图库。

## 快速开始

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

## 实验室性能分析

在画布上方切换「仅核心效果」可关闭辅助场景，A/B 两侧各自计数。流体火焰保留求解、辉光、火焰和火星，隐藏火把、桶、金属环与地面。后处理、贴花和折射等依赖颜色或深度的效果会在首次绘制时缓存输入，随后跳过对应场景绘制。面板标有「输入冻结」时，旋转相机不会更新这张输入图，可切回完整场景后重新采集。材质本身承担效果的几何体仍保留。这个开关隔离绘制开销，部分场景的 CPU 更新仍在运行。

| 指标 | 采集方式 |
| --- | --- |
| GPU Frame Time | WebGL2 使用 EXT_disjoint_timer_query_webgl2，预热后异步取得单侧视口的 GPU 时间，包含离屏工作。WebGPU 使用 timestamp-query，每六帧尝试采样，从原生首个计算 Pass 到最后的渲染 Pass，不含 WebGL 展示拷贝。展示最近最多 30 个有效样本的均值。缺少计时支持时显示不可用。 |
| Pass、DC、Tri | 约每 250 ms 展示一个采样帧。WebGL 按 Three 的 render 提交和实际绘制计数。WebGPU 按当前计算、渲染分支统计，间接绘制的草叶数为异步回读的最近样本。 |
| 纹理、RT | WebGL 按采样材质的活跃纹理对象去重，括号内为其中的 RT 附件。RT 统计读写过的离屏目标。WebGPU 按原生资源统计，颜色、深度附件分开计数。MiB/f 是案例公式估算的每帧数据量，输入冻结时隐藏。 |
| 屏幕填充率、Overdraw 热力图 | 以最长边 512 像素重绘屏幕绘制。**几何覆盖**忽略深度与 discard。**深度测试**（默认）恢复深度比较、写入及预绘。**可见片元**再保留 discard。仅颜色绘制累计层数，包括透明叠层和后来被覆盖的片元。离屏 Pass 和提交前已剔除的物体不计入。 |
| 覆盖率、填充与深度剔除估算 | 覆盖率为触及的像素占比，填充为整个视口的平均层数，MP/f 为估算的每帧百万片元数。每隔至少 650 ms 做一次同帧对照，深度剔除估算 = 1 − 深度测试填充 / 几何填充。两者均跳过颜色 Pass 的 discard，裁剪孔洞也可能写深度。该值不能直接推算硬件 Early-Z 命中率、着色器调用次数或节省的时间。RGBA8 每像素以 120 层封顶，≥ 表示下界，无几何覆盖或深度计数饱和时显示 —。调试重绘在 GPU 计时区间外，仍会影响 FPS，正式测时请切回正常渲染。 |

「移动端」页按 GLSL 文件和宏变体显示 Mali 离线报告。工作寄存器、Uniform 寄存器和 16 位运算占比是独立指标，无法从占比推导 FP16 和 FP32 的寄存器数。WGSL 未纳入。安装 malioc 后执行 `pnpm run bench:malioc --inventory --write` 并运行 `pnpm run build:index` 刷新报告。构建时按源码哈希过滤失效报告。

## 目录结构

```text
.github/workflows/      GitHub Pages 构建与部署
schema/                 分类与技巧的 JSON Schema 强校验定义
scripts/                validate / build-index / malioc-bench / capture-shots
agent/                  SKILL.md 协议 + 自动生成的 index.json 路由索引
content/i18n/en/        站点英文文案源，按技术面拆分
porting-guides/         跨引擎底层约定与 Unity URP 移植手册
shared/                 程序化测试场、Scissor 对比引擎与资产
categories/             107 项技巧：meta.yaml / spec.md / core/ / demo.ts
web/                    Vite + React + Tailwind 交互画廊（三种视图）
```

## 内容语言

站点已完整双语化：英文覆盖全部 UI、12 个技术面说明，以及每项技巧的摘要、取舍、移动端 / TBDR 说明、纹理与内存成本，并包含对比表与实验室标签。107 篇 `spec.md`、`agent/SKILL.md` 和 `porting-guides/` 保持中文唯一来源；英文实验室会在规格面板标注“原文为中文”。首次访问跟随浏览器语言，选择会记录在 `localStorage` 中。

---

## 致谢与开源协议

- **字体** — 思源宋体子集遵循 SIL Open Font License，详见 [`web/src/assets/fonts/OFL.txt`](web/src/assets/fonts/OFL.txt)。
- **角色模型** — Mixamo 资产，署名信息见 [`shared/assets/characters/ATTRIBUTION.md`](shared/assets/characters/ATTRIBUTION.md)。
- **爆炸序列帧** — `Explosion Main.png` 和 `Explosion MV.png` 来自 Rowlan 在 Unity Discussions 的 [Using Embergen in Unity](https://discussions.unity.com/t/using-embergen-in-unity/862111) 中分享的 `Explosion 01.unitypackage`。网页使用转码后的 WebP。自定义特效可从 EmberGen 导出配套的 Flipbook 和 Motion Vector 纹理。
- **渲染引擎** — 基于 [Three.js](https://threejs.org)、React、Vite 与 Tailwind CSS 构建。

本项目代码与文档基于 **[MIT License](./LICENSE)** 开源，完整条款见根目录 [`LICENSE`](./LICENSE) 文件。第三方字体、角色模型和爆炸纹理的使用条件请参照各自来源。
