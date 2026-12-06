# 无限海面投影网格、抗闪烁 BRDF 与局部裁剪 (Projected Grid & Bruneton BRDF)

本条目整合了 **Scrawk/Ceto** 与 **Scrawk/Brunetons-Ocean**（Eric Bruneton, Eurographics 2010）中极具工程价值的三大开放大洋核心技术，补齐“无限海面几何、远景高频抗闪烁、船舱干区防穿帮进水”三大实战缺口。

---

## 1. 屏幕空间投影网格（Claes Johanson / Ceto Projected Grid）

开放海域无法用固定大小平面网格铺满到地平线（近处锯齿、远处浪费顶点）。**Projected Grid**（[projected-grid.vert.glsl](./core/projected-grid.vert.glsl)）反其道而行：
1. 仅维护一张 `128 × 96` 的归一化屏幕网格，在每帧计算主相机前方地平线的 NDC 纵坐标上限 `ndcYMax`，**将全部顶点紧密压缩在地平线以下区域（零顶点浪费在天空）**；
2. 顶点着色器用 `uInvViewProj` 反投影屏幕射线并与基准海面 `Y = 0` 求交，天然获得**相机近处三角形极密、远至 `195m` 地平线平滑拉疏且无缝无裂纹**的无限海面（在实验室开启顶部「线框模式」可直观观察视锥跟随重投影！）；
3. 随距离平滑衰减顶点波幅（`smoothstep(95, 188, dist)`），避免地平线边缘因大浪穿出视锥产生锯齿抖动。

> **与 Geometry Clipmap 的选型取舍**：Projected Grid 代码简洁且无 LOD 拼接缝，但在低顶点数或镜头剧烈俯仰时顶点会沿世界坐标滑动（俗称“网格游泳 Swimming”）；若项目以高空俯视为主且需要绝对稳固的顶点网格，现代管线（如 Crest / HDRP）常以相机对齐的 **Geometry Clipmap** 替代。

---

## 2. Eric Bruneton 斜率方差抗闪烁 BRDF（Geometry → Normal → BRDF 无缝过渡）

在逆光黄昏大洋上，传统点采样法线 + 锐利高光（如 `pow(NoH, 460)`）在远处会出现刺眼的**像素级高频闪烁（Sparkle Aliasing）**——因为远景一个像素内包含了几十个波峰，单点采样完全欠采样。

**Eric Bruneton (EG 2010)**（[projected-grid.frag.glsl](./core/projected-grid.frag.glsl)）给出了物理能量守恒的解法：
- **能量无损接力**：随着像素覆盖的世界尺度 `vGridSpacing` 与相机距离增大，逐步衰减显式几何法线与高频细节法线，同时将未解析的高频波浪能量累加进各向异性**斜率方差 $\boldsymbol{\sigma}^2 = (\sigma_x^2, \sigma_y^2)$**；
- **解析微表面太阳光路 `ReflectedSunRadiance`**：基于二维高斯斜率分布 $p(\zeta_x, \zeta_y) = \frac{1}{2\pi\sqrt{\sigma_x^2\sigma_y^2}}\exp\big(-\frac{\zeta_x^2}{2\sigma_x^2}-\frac{\zeta_y^2}{2\sigma_y^2}\big)$ 配合 **Smith 遮蔽阴影函数 $\Lambda$**，解析积出平滑丝滑、从近景到地平线绝不炸闪的金色海面光带；
- **方差积分菲涅尔 `MeanFresnel`**：在掠射角用有效方差 $\sigma_V$ 修正传统 Schlick 菲涅尔，消除远海地平线处的虚假过曝亮边。

在实验室取消勾选 **「Bruneton 斜率方差抗闪烁 BRDF」** 或切换 **「斜率方差热力图」** 即可直观对比传统点采样闪烁与解析 BRDF 的巨大画质差异。

---

## 3. Ceto Wave Overlay 系统：船舱干区裁剪与动态尾迹

开放世界航海最经典的穿帮 bug 是：**水线以下的船舱地板、潜水艇内部或海蚀洞穴会被海面网格直接穿模淹没**。

**Ceto `OverlayManager`**（[overlay-update.frag.glsl](./core/overlay-update.frag.glsl)）采用一张轻量局部 `256×256 RGBA8`（仅 `256 KB`）覆盖在交互海域上，单次采样同时驱动 4 路局部控制：
- **`R` 通道（压浪阻尼）**：在船体周围与浅滩避风处平滑压低大浪振幅；
- **`G` 通道（持久化尾迹泡沫）**：巡逻快艇驶过时在 Ping-Pong 缓冲中留下缓慢衰减的开尔文 V 型白沫尾迹；
- **`B` 通道（Dry-Hull / Cave Clip Mask）**：在凹陷船舱内部标记 `> 0.5`，海面片元直接 `discard` 裁剪——**关闭实验室「Ceto Wave Overlay」开关，立即能看到前景科考艇的柚木干舱被海水淹没！**
- **`A` 通道（局部尾浪高度）**：为船首涌浪与船尾尾槽叠加低成本局部高度偏移。

---

## 4. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`water_projected_grid_horizon_swimming`**：Unity 中务必关闭投影网格 `MeshRenderer` 的视锥剔除（将 `mesh.bounds` 设为超大包围盒如 `10000m`），否则相机一转头海面就会被引擎误剔除消失；同时建议在投影前把参考相机略微抬升并限制俯仰奇点，缓解近距剧烈转镜时的网格滑动。
2. **`water_overlay_clip_early_z_cost`**：在主海面 Shader 中对全屏执行 `clip()` 会导致移动 TBDR 禁用 Early-Z；生产中若只有极少数船只需要干仓裁剪，更优方案是用 **船体干仓顶部不可见 Mask 网格先写 Stencil Ref=1**，再让海面材质设置 `Stencil { Comp NotEqual Ref 1 }`（零 `discard`，完整保留 Early-Z！）。
3. **`water_gerstner_steepness_sum_loop`**：多频段叠加波务必控制总陡度并随距离向地平线渐隐，防止远处波峰翻转自穿。
4. **`double_gamma_encoding_in_urp`**：移植到 Unity URP（Linear 渲染空间 + 后处理 ACES Tonemapping）时，删除片元末端的 ACES 拟合与 `pow(col, 1/2.2)`，直接输出 HDR Linear 亮度供 Bloom 与 Tonemapper 统一处理。

---

## 参考工程

- **Unity Projected Grid & Wave Overlay 原工程**：[Scrawk / Ceto](https://github.com/Scrawk/Ceto)
- **Unity Bruneton 斜率方差 BRDF 原工程**：[Scrawk / Brunetons-Ocean](https://github.com/Scrawk/Brunetons-Ocean)（原论文：Eric Bruneton, Fabrice Neyret, Nicolas Holzschuch, *Real-time Realistic Ocean Lighting using Seamless Transitions from Geometry to BRDF*, Eurographics 2010）
