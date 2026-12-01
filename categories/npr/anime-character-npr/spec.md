# 二次元角色增强渲染 (Anime Depth-Offset Rim & Ramp)

## 1. 核心原理与定位

传统卡通着色最大的穿帮点在于 **Fresnel 边缘光（`pow(1 - N·V, p)`）**：一旦遇到角色平滑的腿部、裙面或平面道具，掠射角会把整片区域糊成一大块发白的塑料反光。现代二次元工业标准（《原神》《崩坏：星穹铁道》《鸣潮》）采用 **屏幕空间深度偏移边缘光（Screen-Space Depth-Offset Rim Light）**：

1. **深度预通道（Depth Prepass）**：先获取包含角色与场景的深度纹理。
2. **沿视空间法线做固定像素偏移采样**：从当前像素 UV 沿 `normalize(viewNormal.xy)` 偏移固定屏幕像素数（如 `3.5 px`）采样邻域深度，将两者均转为线性眼深度。
3. **深度突变判定**：只有当邻域深度比自身深度远超过阈值（说明跨过了角色真实轮廓边界落到背景上！），才点亮锐利的像素级等宽边缘光！
4. **头发天使环 + 二次元色带**：结合暖粉过渡带（Terminator Subsurface Tint）与 Kajiya-Kay 切线偏移高光带，营造干净通透的二次元角色质感。

> 在实验室中切换 **“边缘光算法：深度偏移等宽 Rim vs 传统 Fresnel Rim”**，可直观对比两者在角色身体与右侧平面/曲面道具上的天壤之别。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SceneDepthPrepass` | `SceneDepth (D24)` | `LEqual / Write On / ColorMask 0` | 渲染场景与角色深度供边缘光偏移采样 |
| 2 | `AnimeForwardPass` | `MainColor + Depth` | `LEqual / Write On / Opaque` | 采样 `SceneDepth` 执行等宽边缘光 + 二次元色带 + 天使环高光 |

---

## 3. 关键数学与伪代码

```glsl
// 1. 当前像素在视口内的 [0, 1] 屏幕 UV
vec2 screenUv = (gl_FragCoord.xy - uViewportOrigin) / uViewportSize;

// 2. 沿视空间法线 XY 偏移固定屏幕像素宽度，查询邻域线性眼深度
vec2 offsetDir = normalize(vViewNormal.xy + vec2(1e-5));
vec2 sampleUv = clamp(screenUv + offsetDir * (uRimPixelWidth / uViewportSize), 0.001, 0.999);

float selfEyeZ     = linearizeDepth(gl_FragCoord.z, uCameraNear, uCameraFar);
float neighborEyeZ = linearizeDepth(texture(uSceneDepth, sampleUv).r, uCameraNear, uCameraFar);

// 仅当邻域深度明显更远（跨出模型轮廓）时点亮等宽锐利边缘光！
float depthDiff = neighborEyeZ - selfEyeZ;
float depthRim  = smoothstep(uDepthThreshold, uDepthThreshold * 2.0, depthDiff);
depthRim *= smoothstep(-0.35, 0.25, dot(N, L)); // 仅受光侧亮边

// 3. 头发天使环近似（基于法线上移的 Kajiya-Kay sin(T, H) 高光带，项目实战改用 _HairMaskMap + bitangentWS）
vec3 H = normalize(L + V);
vec3 shiftedN = normalize(N + vec3(0.0, 0.35, 0.0));
float ringSin = sqrt(max(1.0 - dot(shiftedN, H) * dot(shiftedN, H), 0.0));
float angelRing = smoothstep(0.955, 0.982, ringSin) * litMask * headMask;
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uRimMode` | `1=深度偏移等宽 Rim, 0=传统 Fresnel 对比` | `1` | `0 / 1` |
| `uRimPixelWidth` | 屏幕空间边缘光像素宽度（配合距离夹取 `clamp(6/eyeZ, 0.45, 1.15)`） | `3.5` | `1.0 ~ 8.0` |
| `uDepthThreshold` | 判定跨越轮廓的线性深度差阈值（米） | `0.18` | `0.05 ~ 0.6` |
| `uRimIntensity` | 边缘光亮度强度 | `0.88` | `0.0 ~ 1.5` |
| `uShadowThreshold` | 二次元明暗交界阈值 | `0.48` | `0.25 ~ 0.72` |
| `uHairSpecPower` | 头部天使环高光强度 | `0.62` | `0.0 ~ 1.2` |

---

## 4. 移动端与后端边界

- **GLES 3.0 推荐**：原生支持深度纹理采样；若项目中角色已经跑在自带 `DepthTexture` 的 URP 管线上，仅增加每像素 **1 次邻域深度采样**，实测在移动端性价比极高。
- **远距保护**：当角色离相机超过 15~20 米时，固定 `3.5 px` 的边缘光可能会盖住半张脸；实战中应乘以 `clamp(6.0 / selfEyeZ, 0.35, 1.0)` 随距离柔和收细像素宽度。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`reversed_z_depth_linearization`**：在 Unity URP 中切勿手写 OpenGL 深度线性化！分别使用 `LinearEyeDepth(input.positionCS.z, _ZBufferParams)` 与 `LinearEyeDepth(SampleSceneDepth(sampleUv), _ZBufferParams)`（正交相机 UI 预览需按 `unity_OrthoParams.w` 分支）。
2. **`screen_space_rim_viewport_uv_flip`（极易踩坑！）**：URP 的 `GetNormalizedScreenSpaceUV(input.positionCS)` 已通过 `_ScaleBiasRt` 规整为全平台 Y-Up UV，**切勿在其后再乘 `_ProjectionParams.x`**（否则 DX/Metal 离屏渲染会二次翻转！仅 Clip Space 偏移后走 `ComputeScreenPos` 时才需乘 `_ProjectionParams.x`）；偏移分母请用 `_ScaledScreenParams.xy` 适配移动端 Render Scale。
3. **`depth_rim_perspective_scale_clamp`**：固定像素宽度在远距会覆盖五官，需乘以 `clamp(6.0 / max(selfEyeZ, 1.0), 0.45, 1.15)`；且 `normalize(float2(normalVS.xy) + float2(1e-5, 0.0))` 必须保持 `float2`，防止移动 GPU `half2` FTZ 将 `1e-5` 归零触发 `NaN`。
4. **`urp_render_graph_depth_copy`**：角色采样深度前，深度图中必须已经包含角色**自身深度**（否则角色胸口/脸部采到背景墙会整身泛白！）：PC/高端机可开 `CopyDepthMode = ForcePrepass` + 内联 `DepthOnly` Pass；手游 TBDR 推荐单独渲染角色层 `_CharacterDepthTexture` 或在 `BeforeRenderingTransparents` 执行 `ZTest Equal / Blend One One` 的叠加 Rim Pass。
5. **`linear_vs_srgb_fog_blend` & `srp_batcher_cbuffer`**：移植至 Unity Linear HDR 删除原型末尾 `pow(lit, 1/2.2)`；所有材质参数放入共享 `HLSLINCLUDE` 的 `CBUFFER_START(UnityPerMaterial)`（`uRimMode` 声明为 `float` 或改用 local shader keyword），禁 `UsePass` 破坏 SRP Batcher。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 角色平坦表面或地面泛出一大片边缘白光 | `uDepthThreshold` 过小，斜坡邻域自身深度差就超过了阈值 | 调大 `uDepthThreshold`（`0.15~0.3`）并屏蔽地面材质 |
| 移植到 Unity DX/Metal 后边缘光上下颠倒 | 视空间法线 `+Y` 与 UV 原点左上未乘 `_ProjectionParams.x` | 对 `offsetDir.y` 乘以 `_ProjectionParams.x` |
| 角色走远后边缘光显得过粗 | 固定屏幕像素宽度未随距离缩放 | 乘以距离衰减系数 `clamp(6.0 / selfEyeZ, 0.35, 1.0)` |
