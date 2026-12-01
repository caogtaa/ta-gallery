# 传统交叉片 Alpha-Test 草皮 (Crossed Alpha-Test Grass Cards)

## 1. 原理与移动端 TBDR 两大隐形杀手

在早期 3D 游戏及 Unity 默认 Terrain Detail 中，草地通常由 2 张或 3 张交叉的矩形面片（`X`-Card / 3-Card Star）叠加一张带透明通道的草簇贴图构成，在片元着色器中用 `if (alpha < uAlphaCutoff) discard;` 裁剪出草叶轮廓。

尽管它的顶点数极低（每簇仅 4~6 个三角形），但在现代移动端 **TBDR（Tile-Based Deferred Rendering，Mali / Adreno / Apple GPU）** 架构上存在两大致命代价：

1. **破坏 Early-Z（触发 Late-ZS 惩罚）**：
   - 硬件无法在运行片元着色器之前确定当前像素是否会被 `discard`，因此被迫关闭 Early-ZS 剔除（本库实测 Arm `malioc` 明确标出 `has_late_zs_update: true`）；不仅当前草片无法被前排物体早退，还会干扰后续像素的深度遮挡加速！
2. **严重的透明空白像素 Overdraw**：
   - 草簇贴图中往往有 **55%~70% 的面积是完全透明的空白区**。当视角贴近草海时，一条视线可能穿过 8~15 层草片矩形——即使某像素最终被 `discard`，GPU 依然要为其分配 2×2 Pixel Quad 并完成纹理采样！开启右侧参数栏的 **“Overdraw 填充热力图”**，并与 `foliage/instanced-blade-grass` 卷帘对比即可一目了然。
3. **远景 Mipmap Alpha 衰减蒸发**：
   - 细草叶在生成低级 Mipmap 时与周围透明像素（`alpha = 0`）平均后，整块区域 Alpha 迅速跌破 `0.5`，导致远处草坪被大面积剪掉“秃顶”！生产中若被迫使用 Alpha-Test 植被，必须离线开启 **Mipmap Alpha Coverage Preservation**（Unity Texture Importer → `Mip Maps Preserve Coverage`）。

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uGrassCardTex` | `sampler2D` | `256×256 RGBA8` (须带 RGB 边缘色彩外扩!) | 镂空草簇贴图（未做 RGB Dilation 会出现黑边） |
| `uAlphaCutoff` | `float` | `0.45` (`0.15 ~ 0.85`) | Alpha-Test 裁剪阈值 |
| `uWindStrength` | `float` | `0.55` (`0.0 ~ 1.4`) | 顶部顶点摇曳幅度（按 `uv.y²` 加权保证草根贴地不动） |
| `uSubsurface` | `float` | `0.45` (`0.0 ~ 1.0`) | 逆光太阳透光提亮 |
| `uOverdrawMode` | `float` | `0.0` (`0` / `1`) | 开启叠加填充热力图（暴露含 `discard` 空白片元在内的真实栅格化层数） |

## 3. 工程取舍与跨引擎移植陷阱

1. **Alpha 边缘黑边（RGB Bleed Dilation）**：
   - 若透明像素的 RGB 保持 `(0, 0, 0)`，硬件双线性采样在草叶边界会把黑色混进来，形成一圈脏黑描边。贴图导出管线必须把草叶边缘颜色向外膨胀（Dilate）覆盖透明像素（本库程序化纹理已内置 8 轮颜色外扩）。
2. **移动端优化底线 — Tight Bounding Mesh**：
   - 若因项目要求必须保留 Alpha-Test 卡片（如复杂蕨类/野花），务必用 **6~8 边形紧贴轮廓的多边形** 切掉四角大块空白区（减少 40%~60% 空白像素着色），并在 Unity 贴图导入选项勾选 `Preserve Coverage` + 开启 MSAA 下的 `AlphaToMask On`（Alpha-to-Coverage 消除硬剪锯齿）。
3. **双面法线翻转与向上软化**：
   - 交叉卡片必须设置 `Cull Off`，片元阶段按 `gl_FrontFacing` / `VFACE` 翻转背面法线，并把法线向地形上方 `vec3(0, 1, 0)` 柔和混合（如 `mix(faceN, groundN, 0.72)`），避免十字交叉两片出现一明一暗的生硬折痕！
