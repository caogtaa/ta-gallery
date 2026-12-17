# 视锥体素体积雾 (Froxel Volumetric Fog)

> 林间遗迹提供远、中、近三个机位。中景默认沿小径看向石拱，远景观察松林层次，近景检查柱边雾光。切换机位后可继续右键飞行，再次点击机位可归位。有雾／无雾仅改变雾的贡献，保留相同的机位与光照，切换时仍会执行雾效管线。

## 1. 核心原理与定位

Froxel（Frustum-aligned Voxel，源自 Frostbite / Sébastien Hillaire SIGGRAPH 2015）解决了屏幕空间 Raymarching 随分辨率线性爆炸的根本瓶颈：

1. **Inject Pass（体素光照注入）**：在低分辨率视锥对齐 3D 网格（如 `64 × 36 × 32`，Z 轴按指数分布加密近景）中，每个体素仅计算一次密度、3D 噪声、ShadowMap 可见性与 Henyey-Greenstein 散射，写入 `(sliceScattering.rgb, stepTransmittance.a)`。
2. **Accumulate Pass（沿 Z 轴前向积分）**：对每条 `(x, y)` 视线列从近切片 `z = 0` 到远切片 `z = D - 1` 做 Beer-Lambert 前缀和累积，将任意深度对应的总散射与透过率预存进 3D 累积纹理。
3. **Apply Pass（O(1) 全屏查表合成）**：全屏着色时只需将当前像素的线性深度 `viewZ` 映射回指数切片坐标 `sliceZ`，执行 **1 次 3D 三线性查表**（WebGL2 Tiled Atlas 实现中为 2 次相邻片双线性插值），且同一份 3D 体积纹理可直接给**半透明粒子与水体**采样！

> **WebGL2 原型与原生 Compute 说明**：为支持浏览器全兼容及与 `Raymarched Volumetric` 像素级卷帘对比，本 Web 演示使用 2D Tiled Atlas 模拟 3D Froxel 缓冲；同目录 [core/froxel-compute.wgsl](core/froxel-compute.wgsl) 给出标准 WebGPU / Vulkan / Unity ComputeShader 的 `O(W·H·D)` 双 Dispatch 生产架构参考。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT / UAV | 复杂度 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `ShadowDepthPass` | `ShadowDepth (D24)` | 场景投射体 | 生成主方向光阴影图 |
| 2 | `FroxelInjectPass` | `FroxelInject (W×H×D, RGBA16F)` | `O(W·H·D)` | 注入高度雾、3D 噪声、主光阴影与多局部光源散射 |
| 3 | `FroxelAccumulatePass` | `FroxelAccum (W×H×D, RGBA16F)` | Compute: `O(W·H·D)` | 沿 Z 切片做前向 Beer-Lambert 能量守恒前缀积分 |
| 4 | `FroxelApplyPass` | `MainColor` | **全屏 `O(1)`** | 读线性深度映射指数切片坐标，三线性查表与场景合成 |

---

## 3. 关键数学与伪代码

### 指数深度切片（近密远疏，贴合透视投影精度）

$$z(s) = z_{\text{near}} \cdot \left(\frac{z_{\text{far}}}{z_{\text{near}}}\right)^s, \qquad s(z) = \frac{\ln(z / z_{\text{near}})}{\ln(z_{\text{far}} / z_{\text{near}})} \in [0, 1]$$

```glsl
// 1. 将切片索引 k -> 线性视空间深度区间 [z0, z1] -> 世界空间步长 ds
float z0 = uFogNear * pow(uFogFar / uFogNear, float(k) / float(D));
float z1 = uFogNear * pow(uFogFar / uFogNear, float(k + 1) / float(D));
float cosAngle = max(dot(rayDir, uCameraForward), 0.15);
float ds = (z1 - z0) / cosAngle;
vec3 samplePos = uCameraPos + rayDir * (0.5 * (z0 + z1) / cosAngle);

// 2. 全屏 Apply 阶段：线性眼深度 viewZ -> 连续切片坐标
// 注意：accum[k] 存的是从 zNear 到切片 k 远端边界 z(k+1) 的积分，故对齐偏移为 -1.0（-1 对应零雾）
float sliceNorm = log(clamp(viewZ, uFogNear, uFogFar) / uFogNear) / log(uFogFar / uFogNear);
float sliceF = sliceNorm * float(D) - 1.0;
vec4 vol = mix(sampleSliceOrZero(uv, int(floor(sliceF))), sampleSliceOrZero(uv, int(ceil(sliceF))), fract(sliceF));
vec3 finalLinear = sceneLinear * vol.a + vol.rgb;
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uGridDim` | 体素网格分辨率（低/中/高档） | `64×36×32` | `32×18×24` ~ `160×90×64` |
| `uFogNear` / `uFogFar` | 体积覆盖的近/远线性深度（米） | `0.8` / `72.0` | `0.5 ~ 120.0` |
| `uFogDensity` | 基准海拔散射密度 | `0.011` | `0.008 ~ 0.12` |
| `uFogBaseHeight` / `uHeightFalloff` | 基准海拔（米）/ 高度指数衰减斜率 | `-0.8` / `0.24` | `-4..6` / `0.05..0.6` |
| `uAnisotropyG` / `uSunIntensity` | HG 前向系数 `g`（乘以 `4π` 归一化）/ 阳光散射增益 | `0.62` / `1.1` | `0..0.88` / `0.5..5.5` |
| `uAmbientScatter` / `uNoiseStrength` | 阴影区环境散射倍率 / 3D 噪点调制强度（空间频率 `0.14`） | `0.36` / `0.45` | `0.1..0.8` / `0..1.0` |
| `extinction` 比例因子（代码常量） | 消光系数相对散射密度倍率 | `1.15` | `1.0 ~ 1.5` |
| `uUpsampleMode` | Apply 阶段体素上采样方式 | `1`（双三次 B 样条，4 tap/片） | `0` = 双线性（1 tap/片，方块明显） |
| `uVisibilityMode` | 体素内阴影采样分布 | `2` | 2 为深度分层 8×2，1 为原版 4×4 PCF，0 为中心单点 |
| `uShadowWorldPerTexel` / `uShadowUvPerTexel` | 阴影图单纹素的世界尺寸与 UV 步长 | `0.0508` / `1/1024` | 随阴影图分辨率变化 |

默认从 0.8 米到 72 米分 32 个对数切片。20 米附近一层约深 3 米，薄光束很容易落在两个中心采样点之间。原版 16 次阴影比较集中在同一个深度，双三次重建会把漏采表现成明暗斑块。分层版沿视线分成 8 段，每段在四分之一与四分之三位置各取一次，并用相反的横向偏移覆盖体素宽度。密度仍在层中心计算。两版阴影采样预算相同，GPU 时间可能不同。可与 WebGPU 时域版对照观察运动稳定性，参见 [Frostbite 的时域采样方案](https://www.slideshare.net/slideshow/physically-based-and-unified-volumetric-rendering-in-frostbite/51840934)。

> **抗混叠对照**
> 1. `uVisibilityMode = 2` 在体素内部对光照可见性做分层平均。切回模式 1 观察深度欠采样产生的光斑。
> 2. **`uUpsampleMode = 1`**：双线性把 `64×36` 网格放大到 1080p 会直接暴露单元结构（方块 / 菱形插值缝）。改用 C2 连续的 B 样条（每片 4 次双线性 tap 合成，两片共 8 tap）后单元边界消失。注意 2D Tiled Atlas 下**每个 tap 都必须钳位在自己格内**，否则 ±1.5 纹素的核会吸进相邻视角。
>
> 仅提高网格分辨率（如 `96×54×48`）只能把方块变小、同时让阴影边缘更锐，**不能**消除像素感。

---

## 4. 移动端与后端边界

- **为什么推荐 `GLES3.1_Compute` / Vulkan / Metal**：
  - 原生 Compute 实现中，`Accumulate` 只需以 `(W, H, 1)` 派发线程，每个线程在寄存器里沿 Z 循环 `0..D-1` 依次写入 `RWTexture3D`，总计仅读写 `W·H·D` 次（远优于无 Compute 时的片段着色器重复前缀和）。
  - 全屏合成阶段每像素仅 1 次 `Texture3D` 三线性采样（本库 Mali-G78 实测 `froxel-apply.frag.glsl` 成本极低！），即使在 1440p 手机屏上也几乎不随分辨率恶化。
- **生产级必备增强**：真实 3A/旗舰项目会在 `Inject` 阶段叠加 **Temporal Reprojection（用上一帧 ViewProj 混合 `90%` 历史体素）**，以每帧抖动体素采样位置换取等效 4× 的时间超采样精度，显著缓解薄墙漏光。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`reversed_z_depth_linearization` & `reversed_z_depth_reconstruction`**：Unity URP 在 `Apply` 阶段必须使用 `LinearEyeDepth(rawDepth, _ZBufferParams)` 并按 `UNITY_REVERSED_Z` 判断天空（`rawDepth <= 1e-5`）；同时 `InjectCS` 重建视锥射线时必须传 `GetGPUProjectionMatrix()` 的逆矩阵并用 `UNITY_RAW_FAR_CLIP_VALUE` 防止 Y 翻转与远近颠倒。
2. **`reversed_z_depth_comparison` & `urp_main_light_shadow_cascade_api`**：在 Compute 中复用 URP `_MainLightShadowmapTexture` 时，需使用 `TEXTURE2D_SHADOW` + `SAMPLER_CMP`（`SampleCmpLevelZero`）、保护单级联 `cascadeCount == 1` 与 `mainShadowsTexture.IsValid()`，且不得在 3D 空气体素中误用 `_MAIN_LIGHT_SHADOWS_SCREEN`。
3. **`froxel_exponential_slice_mapping`**：`Inject` 与 `Apply` 必须共用同一对 `(zNear, zFar)` 公式。前缀和 `accum[k]` 对应切片 `k` 的**远端边界 `z(k+1)`**：手动切片索引（WebGL2 Atlas）用 `sliceNorm * D - 1.0`；原生硬件 `SAMPLE_TEXTURE3D_LOD(..., float3(uv, w), 0)` 内部已自带 `w * D - 0.5`，故对齐远端边界时使用 `w = sliceNorm - 0.5 / D`（或在 `Accumulate` 中存中点积分 `accumLight + 0.5 * sliceIntegral` 后直接用 `w = sliceNorm`）。
4. **`linear_vs_srgb_fog_blend`**：移植到 Unity Linear HDR 时删除原型末尾的手动 Reinhard Tonemapping 与 `pow(1/2.2)`，并用硬件预乘混合 `Blend One SrcAlpha, Zero One` 直接输出 `half4(inScatter, transmittance)`（零场景颜色拷贝）。
5. **`froxel_thin_wall_light_leaking`**：当实体柱子或墙体厚度小于 1 个体素深度时，三线性插值会把墙后亮体素混入墙前形成边缘漏光；可通过加密网格、缩短 `uFogFar` 或时域重投影缓解。
6. **`compute_shader_3d_uav_barriers` & `urp_render_graph_compute_pass`**：安排在 `RenderPassEvent.AfterRenderingSkybox`；`AccumulateCS` 以 SRV (`TEXTURE3D`) 读取 `FroxelInject`（不要以 `RWTexture3D` 读取），写入 `R16G16B16A16_SFloat` UAV 前对散射值 `min(..., 65000.0)` 防 FP16 溢出，并通过 `SetGlobalTextureAfterPass` 暴露 `_GlobalFroxelVolume` 供后续半透明材质复用。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 光束断裂、出现光斑或方块 | 深度方向漏采，或低分辨率体素边界被放大 | 选择 `uVisibilityMode = 2` 和 `uUpsampleMode = 1`，再对照时域版 |
| 细柱/拱门边缘周围泛出块状光晕（Light Leaking） | 体素网格分辨率过低（切到 `32×18×24` 低档最明显） | 提高体素网格分辨率、缩小 `uFogFar` 范围，或叠加时域重投影 |
| 相机极近处雾气突然跳变 | `viewZ < uFogNear` 时对数映射截断 | 在 Apply 阶段乘以 `smoothstep(0.0, uFogNear * 1.5, viewZ)` 柔和过渡 |
| 屏幕边缘出现一条亮/暗色杂线 | 2D Tiled Atlas 模拟时双线性过滤越界采到相邻切片 | 每个切片内对 `localUv` 做半纹素钳位 `clamp(uv, 0.5/gridXY, 1.0 - 0.5/gridXY)` |
