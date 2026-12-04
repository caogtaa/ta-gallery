# 百分比渐近过滤阴影 (PCF ShadowMap)

## 1. 核心原理与定位

PCF ShadowMap 是实时 3D 渲染中最通用的阴影方案：先从光源视角渲染一张深度图（ShadowMap），主相机着色时将片元转换到光源空间，在周围小邻域内执行多次深度比较（`depth_sample < receiver_depth`）并取平均值，从而柔化锯齿边缘。

本参考实现采用 **Normal Offset Bias + Slope Bias + 接收平面深度梯度（Receiver Plane Depth Bias）+ 屏幕空间 IGN 旋转 Vogel Disk PCF**，相比规则 3×3 网格采样能显著打散条带感，更贴近现代 Unity URP / UE 的实战写法。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Cull | Blend / ColorMask | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `ShadowDepthPass` | `ShadowDepth (D24)` | `LEqual / Write On / Back` | `ColorMask 0` | 仅渲染投射体深度；光源正交视锥固定锚定场景原点（相机环绕时无需 Texel Snapping） |
| 2 | `LitShadowReceivePass` | `MainColor + Depth` | `LEqual / Write On / Back` | `Opaque` | 法线偏移后采样 ShadowMap 并执行 N-tap 旋转 PCF |

---

## 3. 关键数学与伪代码

```glsl
// 1. 按阴影纹素世界尺寸缩放法线偏移，避免斜坡自阴影失真（Acne）
float texelWorld = uFrustumWorldSize * uShadowTexelSize;
float ndotl = clamp(dot(N, L), 0.0, 1.0);
vec3 biasedPos = vWorldPos + N * (uNormalBias * texelWorld * (1.25 - ndotl * 0.75));

vec4 lightClip = uLightViewProj * vec4(biasedPos, 1.0);
vec3 shadowCoord = (lightClip.xyz / lightClip.w) * 0.5 + 0.5;

// 2. 接收平面深度梯度 dz/duv（必须在任何 Early-Out 之前求导！）
vec3 dx = dFdx(shadowCoord);
vec3 dy = dFdy(shadowCoord);
float det = dx.x * dy.y - dx.y * dy.x;
vec2 dzduv = vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
dzduv = clamp(dzduv, -maxGrad, maxGrad); // maxGrad = MAX_SLOPE * frustumWorld / depthSpan

// 3. 斜坡缩放深度 Bias（保底 25%）
float slopeBias = max(uDepthBias * (1.0 - ndotl), uDepthBias * 0.25);
float compareDepth = shadowCoord.z - slopeBias;

// 4. Interleaved Gradient Noise 逐像素旋转 Vogel Disk 采样核
float angle = ign(gl_FragCoord.xy) * 6.2831853;
float sum = 0.0;
for (int i = 0; i < uSampleCount; ++i) {
    vec2 offset = vogelDiskSample(i, uSampleCount, angle) * uFilterRadius * uShadowTexelSize;
    float mapDepth = texture(uShadowMap, shadowCoord.xy + offset).r;
    // 关键：与「接收平面在该采样点的深度」比较，而非中心点深度
    sum += (compareDepth + dot(offset, dzduv) <= mapDepth) ? 1.0 : 0.0;
}
float shadow = sum / float(uSampleCount);
```

> **为什么必须有接收平面梯度**：静态 Bias（Normal Offset + Slope Bias + 投射端 Polygon Offset）
> 合计只能覆盖约 3 个阴影纹素的坡度变化。滤波半径一旦超过这个范围（例如把 `uFilterRadius`
> 拖到 6 texel），落在斜坡「上坡侧」的采样点会把接收面自身读成遮挡物，表现为条纹状
> Self-Shadowing。逐采样点使用接收平面深度后，滤波半径不再受 Bias 覆盖能力限制。

---

## 4. 移动端与后端边界

- **GLES 3.0 / WebGL2**：深度纹理采样标准内置（`DEPTH_COMPONENT24`），无需依赖 GLES 2.0 碎片化扩展 `OES_depth_texture`。
- **精度红线**：`uShadowMap`、光空间矩阵乘积 `shadowCoord` 以及深度比较必须严格保持 **`highp`（HLSL `float`）**。一旦降级到 `mediump`（FP16），1024 以上分辨率的 UV 与深度量化误差会引发大面积条纹 Acne。
- **TBDR 带宽优化**：
  - 阴影 Pass 务必关闭颜色附件写入，只写深度，节省一半帧缓冲带宽。
  - 移动端尽量控制采样在 **4~9 tap**；若开启硬件比较采样器（`sampler2DShadow` / Unity `SAMPLER_CMP`），每次采样自带 2×2 双线性硬件过滤，4 tap 即可获得接近 16 tap 手写采样的柔度。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`reversed_z_depth_comparison`**：OpenGL/WebGL 近平面为 `0`、远平面为 `1`，遮挡判定为 `receiverDepth <= mapDepth`；Unity 在 DirectX / Metal / Vulkan 下默认启用 **`UNITY_REVERSED_Z`**（近 `1` 远 `0`），深度比较方向与 Bias 加减号完全相反！
2. **`shadow_bias_handedness`**：Normal Offset Bias 必须沿世界空间外法线偏移；若移植后把深度 Bias 符号写反，会瞬间触发严重 Acne。
3. **`receiver_plane_depth_bias`**：`dFdx/dFdy(shadowCoord)` 必须放在所有 Early-Out `return` 之前求值——GLSL 规范中非均匀控制流内的屏幕空间导数是未定义行为；同时必须对解出的梯度做上限钳制，否则轮廓处跨两个表面的 2×2 Quad 会给出爆炸梯度。
4. **`shadow_texel_snapping`**：阴影视锥跟随主相机移动时必须对齐光源正交矩阵的纹素网格，否则阴影边缘会像虫子一样闪烁爬行。**本 Demo 的光源视锥固定锚定场景原点，因此不需要 Snapping**；但只要移植成跟随相机的 CSM，就必须补上。
5. **`half_precision_depth_acne`**：在 Unity URP HLSL 中，切勿对 `shadowCoord` 或 `SampleSceneDepth` 使用 `half`。
6. **`urp_main_light_shadow_cascade_api`**：Unity URP 已内置主光 ShadowMap Pass 与 `TransformWorldToShadowCoord` / `SampleShadowmap`；自定义滤波核时应复用 URP `_MainLightShadowmapTexture` 而不是重复渲染第二张主光深度图。
7. **`viewport_pixel_ratio_shadow_pass`**：在 Three.js 中，绑定 Shadow RenderTarget 后**不要**再调用 `renderer.setViewport()`——它是画布视口 API，会乘上 `pixelRatio` 并立即作用到当前 RT，导致 HiDPI 屏上深度 Pass 视口被放大、阴影贴图内容错位。正确做法是只依赖 `setRenderTarget()` 自带的 `renderTarget.viewport`。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 物体表面出现条纹状黑斑（Shadow Acne） | 深度精度不足或斜坡自阴影比较抖动 | 适度增大 `uNormalBias` 或 `uDepthBias`（优先调 `NormalBias`） |
| 柱子/方块阴影与根部脱节（Peter Panning） | `uDepthBias` 或 `uNormalBias` 过大 | 降低 `uDepthBias`，减小光视锥 `near/far` 跨度以提升深度精度 |
| 阴影边缘有明显阶梯状或点状噪点 | ShadowMap 分辨率过低或过滤半径过大而采样数不足 | 提高 `shadowMapSize`、增加 `sampleCount` 或缩小 `filterRadius` |
| 调大 `filterRadius` 后斜坡/立面整体变暗 | 滤波半径超出静态 Bias 的覆盖能力（约 3 texel） | 确认接收平面深度梯度（`receiver_plane_depth_bias`）已启用，不要靠加大 Bias 硬扛 |
