# 次世代多缓冲与光流笔触管线 (Stylized Multi-Buffer & Optical Flow)

> **运行模式说明 (`external-only`)**：该架构需要完整 G-Buffer（含 Material ID 分流）、蒙皮骨骼每像素 Motion Vector（Velocity Buffer）、历史帧解遮挡重投影与 Compute 3D 笔触泼洒，属于重管线引擎定制方案。主库保留完整架构规约与核心重投影 HLSL，确保 NPR 选型决策天花板完整。

## 1. 核心原理与定位

屏幕空间风格化后处理（如 `npr/kuwahara-painterly` 与 `npr/screen-space-outline`）在商业项目中最大的两大痛点是：
1. **一刀切毁细节**：对远景树冠恰到好处的 `r = 6` 油画笔触，套在角色脸上会把眼睛鼻子糊成抽象色块；
2. **帧间闪烁与纱窗效应**：角色奔跑或相机转动时，纯当前帧计算的 Kuwahara 扇区切换或屏幕纸纹会剧烈抖动。

次世代多缓冲风格化管线通过三层机制根治上述痛点：
- **Material ID / Custom Stencil 差异化参数路由**：在 G-Buffer 中写入物体语义 ID（`0=天空, 1=建筑, 2=植被, 3=角色服装, 4=角色五官`），后处理查表为每个 ID 分配独立笔触半径（植被 `r=7`，脸部 `r=1` 且禁用粗黑法线折痕！）。
- **Motion Vector 时域笔触重投影（Temporal Brush Coherence）**：用上一帧的重投影 UV 混合历史风格化缓冲，并通过深度+法线+色域方差裁剪（Neighborhood Clamping）剔除解遮挡鬼影，让笔触真正“粘”在运动的 3D 表面上。
- **GPU 3D 笔触粒子泼洒（可选）**：对树冠、草地与远景山体直接用 Compute + `DrawProceduralIndirect` 生成附着于几何表面的朝向相机油画卡片，彻底消灭屏幕空间平面感。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | 核心职责 |
| :--- | :--- | :--- | :--- |
| 1 | `StylizedGBufferPass` | `Color + Depth + Normal + MaterialID` | 一次几何遍历输出材质语义 ID 与视空间法线 |
| 2 | `SkinnedMotionVectorPass` | `VelocityRT (RG16F)` | 计算静态相机与蒙皮角色每像素屏幕空间运动矢量 |
| 3 | `IdRoutedStylizationPass` | `CurrentStylized (RGBA16F)` | 按 `MaterialID` 动态缩放 Kuwahara 半径与描边阈值 |
| 4 | `TemporalBrushReprojectCS` | `HistoryStylized (RGBA16F)` | 沿 `VelocityRT` 采样历史帧 + 深度/法线解遮挡裁剪防拖影 |
| 5 | `CanvasCompositePass` | `MainColor` | 叠加低频画布纸纹与局部边缘颜料沉淀后进入 Tonemapping |

---

## 3. 关键数学与伪代码

参见同目录 [core/temporal-brush-reproject.hlsl.txt](core/temporal-brush-reproject.hlsl.txt)，核心重投影与解遮挡判定逻辑：

```hlsl
// 1. 按 MaterialID 路由局部笔触半径（角色五官保护清晰度，植被/远景大胆厚涂）
int radius = (matId == MAT_CHARACTER_FACE) ? 1 : (matId == MAT_FOLIAGE ? 6 : 4);

// 2. 用蒙皮+相机运动矢量反查上一帧 UV，并用深度+法线+色域包围盒抑制解遮挡鬼影
float2 prevUv = uv - velocity;
bool validHistory = all(prevUv >= 0.0) && all(prevUv <= 1.0)
                 && (abs(prevLinearDepth - curLinearDepth) < depthDisocclusionThresh * curLinearDepth)
                 && (dot(prevNormal, curNormal) > 0.85);
float3 clampedHistory = clamp(historyCol, neighborhoodMin, neighborhoodMax);
float3 finalStylized  = lerp(curStylized, clampedHistory, validHistory ? 0.85 : 0.0);
```

---

## 4. 跨引擎移植陷阱（Porting Hazards）

1. **`skinned_mesh_motion_vectors_required`**：若仅用相机 `prevViewProj` 算静态重投影而忽略蒙皮骨骼的上一帧顶点位置，角色挥手或奔跑时手臂周围会拉出严重油画鬼影！Unity URP 需开启 `MotionVectorPass` 并勾选 `SkinnedMeshRenderer.motionVectorGenerationMode = MotionVectorGenerationMode.Object`。
2. **`disocclusion_hole_rejection_clamping`**：角色走过柱子前方暴露出原本被遮挡的背景时，仅靠深度差不够稳健，需结合 3×3 邻域色域裁剪（YCoCg Variance Clamping）双保险消除拖影。
3. **`material_id_gbuffer_routing`**：在 Unity URP 前向管线中，若无现成 G-Buffer，可用 `RenderingLayerMask`（URP Rendering Layers Texture）或 `Stencil` 轻量化替代自定义 MRT MaterialID。
