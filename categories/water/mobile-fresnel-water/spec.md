# 移动端轻量双法线水体 (Mobile Fresnel & Flow-Map Water)

## 1. 为什么移动端低/中档水体必须死守“零抓屏”？

在移动 GPU 的 **TBDR（Tile-Based Deferred Rendering）** 架构上，一次全屏 `CopyColor` + `CopyDepth`（用于屏幕折射和深度泡沫）会迫使芯片将整个片上 Tile 缓冲回写至系统 DDR 内存，再作为纹理重新读入，单帧即可吃掉 **12–25 MB** 外部内存带宽并显著升高机身功耗。

本条目展示业界手游最低成本的 **0-Pass / 0-RT 前向半透明水体基线**，在同一份轻着色器中提供三种法线扰动策略同台对照：
1. **双层交叉卷动法线（Dual-Scroll Normals，2-Tap）**：两套不同缩放与方向滚动的 UV 采样同一张无缝波纹法线图，在切线空间做 RNM-lite 合成（`vec3(nA.xy + nB.xy, nA.z * nB.z)`），零额外贴图即可消除肉眼可见的平铺重复；
2. **双相位流向图平流（Valve Dual-Phase Flow-Map Advection，2-Tap）**：利用流向场引导水流绕过石柱；由于单一 UV 随时间推移会被无限拉丝，算法以 **相差 0.5 相位** 的两组周期锯齿波 `p0 = fract(t)`、`p1 = fract(t + 0.5)` 交替重置 UV，并用三角波权重 `abs(2 * p0 - 1)` 交叉淡入淡出，在拉丝发生前无缝重置纹理；
3. **分块定向流场（Tiled Directional Flow，Frans van Hoesel SIGGRAPH 2011 / `Scrawk/Tiled-Directional-Flow`，4-Tap）**：解决 Valve 双相位方案固有的“周期呼吸脉动感”与大流速梯度区局部拉丝——将水平面切分为规则方格 Tile，**每个 Tile 仅采样格心处单一流向向量对波纹做刚体旋转 + 恒速平移（无扭曲、无需相位重置）**，并将采样出的切线法线反向旋转回世界 XZ，最后利用 **2×2 半格错位重叠网格的帐篷权重（`1 - |2·fract - 1|`）** 满足单位分解且在网格跳变边界严格归零，彻底消除格边接缝。

> **Unity 工程参考**：[Scrawk/Tiled-Directional-Flow](https://github.com/Scrawk/Tiled-Directional-Flow) 提供了 Unity 下的完整分块定向流向图 Shader 实现，移植到 Unity URP 时只需将 `sampleProceduralFlow` 替换为离线烘焙的 2D Flow-Map 纹理采样即可。

---

## 2. 光学组成（[mobile-water.frag.glsl](./core/mobile-water.frag.glsl)）

- **Schlick 菲涅尔反射**：水的折射率 $n \approx 1.333$ 对应基础反射率 $F_0 = 0.02$：
  $$F(\theta) = 0.02 + 0.98 \cdot (1 - \max(\mathbf{N} \cdot \mathbf{V}, 0))^5$$
  垂直俯视水面时透出青碧水体与水底，低掠角平视时平滑过渡为清澈天空反射。
- **双瓣太阳碎金高光**：叠加窄尖主高光（`pow(NoH, 320.0)` 模拟水面星芒闪烁）与宽柔次高光（`pow(NoH, 36.0)` 增强逆光暖色光路）。
- **离线/顶点近似岸深**：不采样深度图，而是通过顶点色（生产中离线烘焙地形与水面高度差）近似估算浅水区透明度与岸边泡沫带；**注意**：因此场景中动态插入的石柱与浮球周围**不会**自动产生贴边白沫——这正是升级到下一条目 `depth-refraction-caustics` 的直接动因！

---

## 3. 跨引擎移植关键陷阱（Unity URP / UE5）

1. **`water_flowmap_dual_phase_pulsing`**：流向图单周期流速过快或相位混合曲线过于陡峭时，水面会出现肉眼可见的“呼吸/心跳脉动感”。工程中应适当降低流向周期频率，并在两相位之间叠加 `vec2(0.37, 0.61)` 随机 UV 偏移（或加一层相位抖动噪声）彻底打散同步跳变。
2. **`water_tangent_normal_y_up_swizzle`**：切线空间法线贴图的默认朝上轴为 `+Z`，平铺在世界空间水平 `XZ` 水面上时必须正确重排为 `vec3(nTS.x, nTS.z, nTS.y)`（或走标准 TBN 矩阵），否则太阳高光方向会整体偏转 90°。
3. **`water_transparent_zwrite_sorting`**：前向透明水体必须设置 `Queue = "Transparent"`、`Blend SrcAlpha OneMinusSrcAlpha`、`ZWrite Off`（配合 `ZTest LEqual`），确保水底石头正确透出且不遮挡后续水面粒子。
4. **`double_gamma_encoding_in_urp`**：Three.js `RawShaderMaterial` 输出至 `SRGBColorSpace` 画布或自定义 Gamma 时需注意颜色空间；移植到 Unity URP（Linear 渲染空间）严禁手动 `pow(col, 1/2.2)`，所有色板参数应由材质 `[HDR]` / sRGB 颜色属性自动转线性后直接输出。
