# 贴地圆斑阴影 (Blob Shadow)

## 1. 核心原理与定位

Blob Shadow 不追踪真实光线遮挡，而是在每个投射体下方放置一块贴地透明面片（Quad / 八边形），使用径向平滑函数（或预烘焙渐变贴图）绘制柔和暗斑，并根据物体离地高度 `h` 线性增大扩散半径、衰减不透明度。

它是移动端 **最低画质档位的最终防线**：牺牲了剪影真实度与斜坡贴合，换取零额外 RenderTarget、零深度贴图采样和极致的合批效率。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth Test / Write | Blend / Stencil | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `OpaqueScenePass` | `MainColor + Depth` | `LEqual / Write On` | `Opaque / Off` | 常规不透明场景渲染 |
| 2 | `BlobShadowPass` | `MainColor` | `LEqual / Write Off` | `SrcAlpha, OneMinusSrcAlpha` | 紧随不透明物体后渲染贴地暗斑（可 Instancing 合批） |

---

## 3. 关键数学与伪代码

给定投射体世界中心 `C`、基准半径 `R_0`、地面高度 `y_0` 与主光方向 `L`（可选微弱投影偏移系数 `k_offset`）：

```glsl
// 离地高度与归一化衰减因子
float height = max(C.y - y_0, 0.0);
float heightT = clamp(height / uMaxFadeHeight, 0.0, 1.0);

// 随高度扩张半径并降低中心浓度
float radius = R_0 * mix(1.0, uHeightSpreadScale, heightT);
float strength = uMaxOpacity * (1.0 - heightT) * (1.0 - heightT);

// 片元径向衰减（r in [0, 1]）
float r = length(vLocalUV * 2.0 - 1.0);
// 注意：smoothstep 的 edge0 必须 < edge1（GLSL 规范中 edge0 > edge1 属未定义行为），
// 因此写成「1 - smoothstep(内缘, 外缘, r)」而不是 smoothstep(1.0, uCoreSoftness, r)
float mask = 1.0 - smoothstep(uCoreSoftness, 1.0, r);
float alpha = clamp(mask * mask * strength, 0.0, 1.0);
```

> **关于「按光向微移中心」**：Demo 中该偏移只取真实投影位移的 **35%**
> （`min(centerY / L.y, 2.2) * 0.35`），是一种「圆斑既不脱离物体、又不完全无视光向」的折中，
> 并非物理正确的投影位置。因此与 PCF / PCSS 做卷帘对比时，圆斑位置会与真实阴影有偏差——
> 这是 Blob Shadow 的固有取舍，不是 bug。

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：100% 原生兼容；无需 `OES_depth_texture`、无需 Stencil、无需浮点缓冲。
- **精度划分**：顶点世界坐标用 `highp`，片元 `vLocalUV` 与衰减系数全部用 `mediump`（HLSL `half`）即可，避免无谓的 FP32 算力浪费。
- **TBDR 带宽与填充率**：不产生任何额外 RT 切换。如果同屏数百单位，建议把 Quad 换成紧贴圆盘的 **六边形/八边形 Mesh**（减少四角全透明区域的无效片元填充率），并开启 GPU Instancing 单 DrawCall 渲染。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`ground_plane_z_fighting_offset`**：贴片放在 `y = groundY` 会与地面发生 Z-Fighting 闪烁。建议抬高极小世界偏移（如 `0.008`~`0.015`）或配合 ShaderLab `Offset -1, -1`（注意 Unity Reversed-Z 下 Polygon Offset 符号与 OpenGL 相反）。
2. **`alpha_blend_overdraw`**：多个圆斑重叠时会叠加变黑；若项目对重叠敏感，可参考 `planar-shadow` 叠加 Stencil Mask，或调低单层最大不透明度（`0.45~0.55`）。
3. **`height_attenuation_curve_tuning`**：纯线性衰减会让落地瞬间过于生硬，使用二次衰减 `(1 - t)^2` 更接近视觉预期。
4. **`non_flat_terrain_clipping`**：在斜坡/楼梯上，水平面片必然一侧悬空、一侧穿模。若需支持起伏地形，需改用 Unity URP `Decal Projector`（需开启 Depth Texture，代价将上升至 GLES 3.0 级）或根据地形法线旋转面片。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 圆斑边缘出现硬切方形边界 | `smoothstep` 在 `r = 1.0` 前未归零 | 确保外缘阈值 `<= 1.0` 且使用二次曲线收尾 |
| 镜头拉远时圆斑与地面闪烁 | 深度缓冲远端精度不足导致 Z-Fighting | 增大 `uGroundOffset` 或使用视图空间 Depth Bias / Polygon Offset |
| 物体跳起后脚底黑圈依然太重 | `uMaxFadeHeight` 设置过大 | 按角色最大跳跃高度的 `1.2~1.5x` 设定 `uMaxFadeHeight` |
