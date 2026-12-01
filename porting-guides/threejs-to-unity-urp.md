# Three.js (WebGL2 GLSL 300 es) → Unity URP 移植手册

> 本手册专为 AI Agent 与 TA 工程师将 TA Gallery 的显式 GLSL 300 es 原型高保真翻译为 **Unity URP（兼容 URP 14 Compatibility Mode 与 Unity 6 RenderGraph）** 生产级代码而编写。

---

## 1. GLSL 300 es → Unity URP HLSL 语法与语义速查

| Three.js GLSL 300 es (`core/*.glsl`) | Unity URP HLSL (`Packages/com.unity.render-pipelines.universal/...`) | 注意事项 |
| :--- | :--- | :--- |
| `precision highp float;` / `float` | `float` | 世界坐标、深度、ShadowCoord、Blocker 累加**严禁**降级为 `half` |
| `precision mediump float;` | `half`（或 `real`） | 颜色、法线、混合系数、Blob 径向衰减优先用 `half` 省移动端寄存器 |
| `modelMatrix * vec4(pos, 1.0)` | `TransformObjectToWorld(input.positionOS.xyz)` | 来自 `Core.hlsl` / `SpaceTransforms.hlsl` |
| `normalize(mat3(modelMatrix) * normal)` | `TransformObjectToWorldNormal(input.normalOS)` | 自动正确处理非均匀缩放（逆转置矩阵） |
| `projectionMatrix * viewMatrix * wp` | `TransformWorldToHClip(worldPos)` | 内部自动适配平台 Clip Z |
| `gl_FragCoord.xy` | `input.positionCS.xy`（片元输入 `SV_POSITION`） | `SV_POSITION` 在片元阶段即为屏幕像素坐标，可直接喂给 `interleavedGradientNoise` |
| `mix(a, b, t)` / `fract(x)` | `lerp(a, b, t)` / `frac(x)` | HLSL 标准内置函数 |
| `dFdx` / `dFdy` / `fwidth` | `ddx` / `ddy` / `fwidth` | 屏幕空间偏导一致 |
| `uniform highp sampler2D uShadowMap;` | `TEXTURE2D(_MainLightShadowmapTexture);` + `SAMPLER(sampler_pcss_point_clamp);` | **PCSS 必须用独立命名的非比较点采样器**（避免与 `GlobalSamplers.hlsl` 重名），且在动态循环中用 `SAMPLE_TEXTURE2D_LOD(..., 0)` 避免隐式偏导警告 |
| `pow(linearCol, vec3(1.0 / 2.2))` | **删除手动 Gamma 编码，直接输出 Linear 颜色** | Unity URP 默认处于 Linear 色彩空间，由后处理/硬件 sRGB RT 统一编码；保留 `pow(1/2.2)` 会导致画面双重提亮泛白 |
| `texture(uTex, uv)` | `SAMPLE_TEXTURE2D(_Tex, sampler_Tex, uv)` | 移动端遵循 `Core.hlsl` 纹理宏，兼容 DX/Metal/Vulkan/GLES |

---

## 2. 深度与阴影 Reversed-Z 换算公式（头号防错区）

在 Three.js WebGL2 中，深度 `[0, 1]` 为 **0 最近（靠光源）、1 最远**；
在 Unity URP（DX11/12、Metal、Vulkan）下默认启用 **`UNITY_REVERSED_Z`**，深度 `[1, 0]` 为 **1 最近（靠光源）、0 最远**！

### 2.1 标准深度比较（PCF）

```hlsl
// compareDepth 已经从接收点投影得到：shadowCoord.z
// 常规平台 (GLES): compareDepth <= mapDepth 为亮；bias 需要向更靠近光源方向减：compareDepth - bias
// Reversed-Z (DX/Metal/Vulkan): compareDepth >= mapDepth 为亮；bias 需要向更靠近光源方向加：compareDepth + bias
half CompareShadowDepth(float receiverDepth, float mapDepth, float bias)
{
#if defined(UNITY_REVERSED_Z)
    return (receiverDepth + bias >= mapDepth) ? 1.0h : 0.0h;
#else
    return (receiverDepth - bias <= mapDepth) ? 1.0h : 0.0h;
#endif
}
```

### 2.2 PCSS Blocker 判定与物理距离差

```hlsl
// 1. 判断采样点是否更靠近光源（即为遮挡物 Blocker）
bool IsBlocker(float sampleDepth, float receiverDepth, float bias)
{
#if defined(UNITY_REVERSED_Z)
    return sampleDepth > (receiverDepth + bias);
#else
    return sampleDepth < (receiverDepth - bias);
#endif
}

// 2. 估算正交光空间遮挡物到接收面的归一化线性深度差（恒 >= 0）
float ComputeLinearBlockerDelta(float receiverDepth, float avgBlockerDepth)
{
#if defined(UNITY_REVERSED_Z)
    return max(avgBlockerDepth - receiverDepth, 0.0);
#else
    return max(receiverDepth - avgBlockerDepth, 0.0);
#endif
}
```

> **切记**：如果复用 Unity URP 内置 `_MainLightShadowmapTexture`，切勿使用 `SAMPLE_TEXTURE2D_SHADOW` 来做 PCSS Blocker Search（它返回的是 0/1 比较结果而非深度值），且不要直接声明可能与 `GlobalSamplers.hlsl` 冲突的 `sampler_PointClamp`。应使用独立命名的非比较采样器配合显式 LOD 0：
> ```hlsl
> SAMPLER(sampler_pcss_point_clamp);
> float rawDepth = SAMPLE_TEXTURE2D_LOD(_MainLightShadowmapTexture, sampler_pcss_point_clamp, uv, 0).r;
> ```
> 同时，远平面越界裁剪不能写死 `shadowCoord.z > 1.0`（Reversed-Z 下无效），应统一使用 URP 宏 `BEYOND_SHADOW_FAR(shadowCoord)`。注意：部分老旧 GLES3 驱动禁止对硬件比较阴影贴图做原始深度采样，这也进一步印证了移动端不推荐 PCSS 的架构结论。

---

## 3. SRP Batcher 规范（移动端性能红线）

Unity URP 默认依赖 **SRP Batcher** 降低 CPU DrawCall 设置开销。翻译任意材质 Shader 时，必须保证：

1. ShaderLab `Properties` 块中的所有每材质标量/向量属性，**原样、同序**放入 `CBUFFER_START(UnityPerMaterial)`：
   ```hlsl
   CBUFFER_START(UnityPerMaterial)
       half4 _BaseColor;
       half4 _ShadowColor;
       float _PlaneY;
       float _PlaneOffset;
       float _FadeDistance;
       half  _ShadowOpacity;
   CBUFFER_END
   ```
2. 纹理和采样器（`TEXTURE2D` / `SAMPLER`）放在 `CBUFFER` 之外。
3. **`[IntRange]` / `Range` 整数参数陷阱**：ShaderLab 中的 `Range` / `[IntRange]` 属性在底层 CBUFFER 中一律按 **`float`** 绑定！即使原 GLSL 写的是 `uniform int uSampleCount;`，在 `UnityPerMaterial` 中也**必须声明为 `float`**，再在函数内 `(int)round(_SampleCount)` 强转（声明为 `int` 会引发按位错误解释导致循环次数爆炸）。
4. 多 Pass Shader 中，**所有 Pass 必须通过共享 `HLSLINCLUDE` 保持完全一致的 `UnityPerMaterial` CBUFFER 布局**；切忌用 `UsePass "Universal Render Pipeline/Lit/ShadowCaster"` 或 `UsePass ".../DepthOnly"`，否则会因 CBUFFER 布局不匹配直接破坏 SRP Batcher！应内联共享 `HLSLINCLUDE` 的对应 Pass。

---

## 4. 三种常见管线集成模式（URP 实战模板）

### 模式 A：附加几何 Pass（适用于 `Blob Shadow` / `Planar Shadow`）

URP 单 Shader 中不会自动执行非标准 `LightMode` 的第二 Pass，推荐使用以下两种标准方案之一：

- **方案 A1（最简单，推荐）**：在 Shader 中给阴影 Pass 标记 `Tags { "LightMode" = "PlanarShadow" }`，并在 URP Renderer Asset 上添加一个内置的 **`RenderObjects` RendererFeature**，设置 `Event = AfterRenderingOpaques`，`LightMode Tags = ["PlanarShadow"]`。
- **方案 A2**：将 Planar Shadow 拆为独立材质，通过 `ScriptableRendererFeature`（或 Unity 6 `RecordRenderGraph` 的 `AddRasterRenderPass`）统一绘制 `ShadowCaster` Layer。

**Planar Shadow 的 URP ShaderLab 状态模板（隔离 Stencil Bit 防止冲突）**：
```hlsl
Pass
{
    Name "PlanarShadow"
    Tags { "LightMode" = "PlanarShadow" }

    Cull Off
    ZWrite Off
    ZTest LEqual
    Blend SrcAlpha OneMinusSrcAlpha
    Offset -1, -1

    Stencil
    {
        Ref 16
        ReadMask 16
        WriteMask 16
        Comp NotEqual
        Pass Replace
    }
    ...
}
```

### 模式 B：复用 URP 内置主光 ShadowMap（适用于 `PCF` / `PCSS`）

在真实 Unity URP 项目中，**不要自己再渲染第二张主光深度图**！应直接接入 URP 的主光阴影基础设施：
1. 引入 `#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"` 与 `Shadows.hlsl`。
2. 添加必要变体指令：
   ```hlsl
   #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
   #pragma multi_compile_fragment _ _SHADOWS_SOFT
   ```
3. **强制保护 `_MAIN_LIGHT_SHADOWS_SCREEN`**：开启屏幕空间阴影时，`TransformWorldToShadowCoord` 返回的是屏幕 UV 而非 ShadowMap Atlas UV！自定义过滤函数入口必须先写保护分支：
   ```hlsl
   #if defined(_MAIN_LIGHT_SHADOWS_SCREEN)
       return SampleScreenSpaceShadowmap(TransformWorldToShadowCoord(positionWS));
   #endif
   ```
4. **每级联世界尺度推导（替代手动同步 `uFrustumWorldSize` / `uFrustumDepthSpan`）**：
   通过 `half cascadeIndex = ComputeCascadeIndex(positionWS);` 获取级联矩阵 `float4x4 worldToShadow = _MainLightWorldToShadow[(int)cascadeIndex];`，直接推导当前级联的 Atlas 比例与深度跨度：
   ```hlsl
   float2 uvPerWorldMeter  = float2(length(worldToShadow[0].xyz), length(worldToShadow[1].xyz));
   float  frustumDepthSpan = rcp(max(length(worldToShadow[2].xyz), 1e-6));
   float2 shadowTexelSize  = _MainLightShadowmapSize.xy;
   ```
   > **CSM Atlas 越界与双重 Bias 提醒**：
   > - 大半径 PCSS 采样可能跨出 CSM 2×2 Atlas 象限边界造成拼缝，实战需把采样 UV 钳位在当前级联子块边界内；
   > - URP 内置 `ShadowCaster` Pass 已执行 `ApplyShadowBias`，因此接收端 `_NormalBias` / `_DepthBias` 应仅作为微小的附加补偿，避免双重偏移引发 Peter Panning。

### 模式 C：自定义离屏 Pass（适用于体积雾、后处理深度重建与 Compute Froxel）

#### C1. 深度重建与天空判定（适用于 `Raymarched Volumetric` / 后处理高度雾）
切勿照搬 WebGL2 的 `ndc.z = rawDepth * 2.0 - 1.0` 或 `rawDepth >= 0.9999` 天空判定！统一使用 URP `DeclareDepthTexture.hlsl`：
```hlsl
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"

float rawDepth = SampleSceneDepth(uv);
#if defined(UNITY_REVERSED_Z)
    bool  isSky       = (rawDepth <= 1e-5);
    float deviceDepth = rawDepth;
#else
    bool  isSky       = (rawDepth >= 0.99995);
    // 关键：Android GLES3 / OpenGL 的深度纹理为 [0,1]，但 ComputeClipSpacePosition 期望 [-1,1]！
    float deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth);
#endif

// 自动兼容 DX/Metal/Vulkan Reversed-Z 与 Android GLES3 / OpenGL
float3 worldPos = ComputeWorldSpacePosition(uv, deviceDepth, UNITY_MATRIX_I_VP);
float  viewZ    = LinearEyeDepth(rawDepth, _ZBufferParams);
```

#### C2. Unity 6 `RenderGraph`（推荐默认）与 URP 14 接入骨架
- **插入时机与零拷贝混合（关键 TBDR 优化！）**：
  - 体积雾应安排在 **`RenderPassEvent.AfterRenderingSkybox`**（保证不透明物体与天空盒均被雾化，且半透明物体随后渲染时可复用全局体积雾）；
  - 合成公式 `finalLinear = inScatter + sceneLinear * transmittance` 等价于硬件预乘混合 **`Blend One SrcAlpha, Zero One`**！直接输出 `half4(inScatter, transmittance)` 写入 `SetRenderAttachment(resourceData.activeColorTexture, 0, AccessFlags.Write)`，可**彻底省掉一份全屏 HDR SceneColor 拷贝 RT 与临时 Blit Pass**！
- **全屏体积光 Raymarch（`AddRasterRenderPass`）**：
  - 在 `ScriptableRenderPass` 构造函数调用 `ConfigureInput(ScriptableRenderPassInput.Depth)`；
  - `RecordRenderGraph` 中声明 `builder.UseTexture(resourceData.cameraDepthTexture, AccessFlags.Read)`，并在 `resourceData.mainShadowsTexture.IsValid()` 时声明读取主光阴影纹理。
- **Froxel 3D 体积雾（`AddComputePass` × 2 + `AddRasterRenderPass`）**：
  - **创建原生 3D 纹理（Unity 6 `TextureDesc`）**：使用 `format`（勿用已弃用的 `colorFormat`），并显式配置双线性滤波与夹取：
    ```csharp
    var desc = new TextureDesc(W, H) {
        slices = D, dimension = TextureDimension.Tex3D,
        format = GraphicsFormat.R16G16B16A16_SFloat, enableRandomWrite = true,
        filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp, clearBuffer = false
    };
    ```
  - **Dispatch 1（`InjectCS`）防 Y 翻转与阴影陷阱**：
    - C# 侧传入 `_FroxelInvViewProj = (cameraData.GetGPUProjectionMatrix() * cameraData.GetViewMatrix()).inverse` 与 `camera.transform.forward`（勿用 `+viewMatrix.GetRow(2)`），Compute 内统一使用 `ComputeWorldSpacePosition(screenUv, UNITY_RAW_FAR_CLIP_VALUE, _FroxelInvViewProj)` 重建远平面射线；
    - 仅在 `resourceData.mainShadowsTexture.IsValid()` 时调用 `builder.UseTexture(resourceData.mainShadowsTexture, AccessFlags.Read)`；采样使用 `TEXTURE2D_SHADOW` + `SAMPLER_CMP`（`SampleCmpLevelZero`），注意处理单级联 `cascadeCount == 1` 且不得误用 `_MAIN_LIGHT_SHADOWS_SCREEN`；
    - 写入 `R16G16B16A16_SFloat` UAV 前务必 `min(val, 65000.0)` 防止近太阳处 FP16 溢出为 `Inf`。
  - **Dispatch 2（`AccumulateCS`，`[numthreads(8, 8, 1)]` 每列 `O(D)` 扫 Z）**：
    - 以 **SRV**（`TEXTURE3D` + `LOAD_TEXTURE3D`）读取 `FroxelInject`（`AccessFlags.Read`，勿用 `RWTexture3D` 读），写入 `FroxelAccum`（`AccessFlags.Write`），RenderGraph 自动插入 UAV → SRV Barrier；
    - 在本 Pass 上调用 `builder.SetGlobalTextureAfterPass(froxelAccum, ShaderIDs.GlobalFroxelVolume)` 与 `builder.AllowGlobalStateModification(true)` 暴露给后续半透明材质（且全局属性切勿放进 `UnityPerMaterial` CBUFFER），从而保证 Pass 3 的 RasterPass 保持 Native-RenderPass 可合并性。
  - **Pass 3（`Apply`）**：使用 `SAMPLE_TEXTURE3D_LOD(_GlobalFroxelVolume, sampler_LinearClamp, float3(uv, sliceW), 0)`（注意硬件 3D 纹理已自带 `w * D - 0.5`，对齐远端前缀和边界用 `sliceW = sliceNorm - 0.5 / D`）并配合 `Blend One SrcAlpha, Zero One` 零拷贝合成。
- **URP 14（Compatibility Mode）**：继承 `ScriptableRendererFeature` + `ScriptableRenderPass`，用 `RenderingUtils.ReAllocateHandleIfNeeded`（Unity 6，URP 14 为 `ReAllocateIfNeeded`）分配 `RTHandle` / `RenderTexture(dimension = Tex3D, enableRandomWrite = true)`，在 `Execute` 中用 `CommandBuffer.DispatchCompute` 与 `Blitter.BlitCameraTexture` 编排。

---

### 模式 D：风格化 NPR 专项移植模板（描边 / 深度边缘光 / 屏幕折痕 / Kuwahara）

#### D1. 背面外扩描边 + 蒙皮平滑法线（`npr/inverted-hull-outline`）
- **平滑法线管线**：用 `AssetPostprocessor` 离线焊接同位顶点法线，转入各顶点的 **切线空间（TBN）** 编码进 `VertexColor` 或 `UV7`。顶点着色器在蒙皮之后通过 `TransformTangentToWorld(smoothNormalTS, half3x3(tangentWS, bitangentWS, normalWS))` 还原世界平滑法线，再变换至视空间外扩（彻底免疫 `0.01` 缩放）。
- **Pass 编排**：在 Shader 内增加 `Tags { "LightMode" = "Outline" }` + `Cull Front` 的第二个 Pass，通过 URP Renderer 的 `RenderObjects` Feature（`Event = AfterRenderingOpaques`）统一触发，且**两个 Pass 共享 `HLSLINCLUDE` `UnityPerMaterial` CBUFFER** 保住 SRP Batcher。

#### D2. 二次元屏幕深度偏移等宽边缘光（`npr/anime-character-npr`）
- **防二次翻转与移动端 RenderScale 适配**：
  - URP 的 `GetNormalizedScreenSpaceUV(input.positionCS)` 已内部经 `_ScaleBiasRt` 规整为全平台统一的 **Y-Up 规范 UV**（与 `SampleSceneDepth` 完全对齐），**切忌**在其后再乘 `_ProjectionParams.x`（否则在 DX/Metal/Vulkan 离屏渲染时会二次翻转导致边缘光上下颠倒！仅当在 Clip Space 偏移后再调 `ComputeScreenPos` 时才需要乘 `_ProjectionParams.x`）。
  - 偏移分母使用 **`_ScaledScreenParams.xy`**（而非 `_ScreenParams.xy`），避免移动端开启 Render Scale ≠ 1.0 时边缘光宽度失真；`offsetDir` 保持 `float2` 避免移动 GPU `half2` FTZ 把 `1e-5` 归零触发 `NaN`。
  ```hlsl
  float2 screenUv  = GetNormalizedScreenSpaceUV(input.positionCS);
  float  selfEyeZ  = LinearEyeDepth(input.positionCS.z, _ZBufferParams); // 正交相机需按 unity_OrthoParams.w 分支
  float  distScale = clamp(6.0 / max(selfEyeZ, 1.0), 0.45, 1.15);
  float2 offsetDir = normalize(float2(normalVS.xy) + float2(1e-5, 0.0));
  float2 sampleUv  = clamp(screenUv + offsetDir * (_RimPixelWidth * distScale / max(_ScaledScreenParams.xy, 1.0)), 0.001, 0.999);
  float  nearEyeZ  = LinearEyeDepth(SampleSceneDepth(sampleUv), _ZBufferParams);
  ```
- **深度写入时机（严禁角色没写自身深度就采样背景深度导致全身泛白！）**：
  - **方案 1（PC/高端机最简）**：开启 `Depth Texture = On` + **`Copy Depth Mode = Force Prepass`**，并在角色 Shader 中内联共享 `HLSLINCLUDE` 的 **`DepthOnly` Pass**，确保主 Pass 采样前 `_CameraDepthTexture` 已包含角色自身深度。
  - **方案 2（手游 TBDR 工业标准）**：保持 `CopyDepthMode = AfterOpaques`（省掉全场景 Depth Prepass），用轻量 `ScriptableRendererFeature` 仅对 Character Layer 渲染 `_CharacterDepthTexture`，或在 `BeforeRenderingTransparents` 执行 `ZTest Equal / Blend One One` 的叠加边缘光 Pass（读取 `resourceData.cameraDepthTexture`）。
- **蒙皮与头饰遮罩提醒**：Unity `SkinnedMeshRenderer` 已自动完成蒙皮，无需移植 Three.js 的 `boneTexture`；原型的 `vWorldPos.y` 头部遮罩在真实项目中应替换为 `_HairMaskMap` + 蒙皮 `bitangentWS` 偏移。

#### D3. 屏幕空间深度/法线折痕描边（`npr/screen-space-outline`）
- 在 `ScriptableRenderPass` 构造函数声明 `ConfigureInput(ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal)`；
- 在片元引入 `DeclareDepthTexture.hlsl` 与 `DeclareNormalsTexture.hlsl`，直接调用 `SampleSceneNormals(uv)`（返回**世界空间**单位法线，与 `GetWorldSpaceNormalizeViewDir(posWS)` 求 `N·V` 做掠射角防地面误检）。

#### D4. 各向异性 Kuwahara 油画后处理（`npr/kuwahara-painterly`）
- 使用 Unity 6 RenderGraph 两个 `AddRasterRenderPass`（Pass 1 `StructureTensor` 输出 `R8G8B8A8_UNorm` 临时纹理 → Pass 2 `AnisotropicKuwahara`）；
- HLSL 中必须显式标注 **`[loop]`** 阻止编译器展开大半径双循环导致编译崩溃与寄存器溢出；面向移动平台请降半分辨率或缩减为 4 扇区。

---

### 模式 E：后处理栈专项移植模板（Tonemap/LUT · Bloom · SSAO/GTAO · DoF · FXAA）

> **铁律 — 完整后处理执行顺序（不可错排）**：
> `Opaque + Depth (+ Normals/MotionVector)` → **`SSAO / GTAO`**（间接环境光）→ `Skybox / Transparent` → **`TAA / Upscaling`**（仍在 Linear HDR）→ **`Bokeh DoF`**（Linear HDR）→ **`Dual Kawase Bloom`**（Linear HDR）→ **`Uber-Post (Exposure + Bloom Composite + Tonemapping + 3D LUT)`**（HDR → LDR sRGB，若启用 FXAA 则顺手写感知 Luma 进 Alpha）→ **`FXAA 3.11`**（LDR sRGB，LinearClamp）→ **`UI / HUD`**。

#### E1. HDR Tonemapping & 3D LUT（`post-processing/tonemapping-lut`）
- **优先合并入 Uber-Post**：移动端严禁把曝光、Tonemapping、3D LUT 拆成多个全屏 Pass！在 Unity URP 中，自定义 AgX / Khronos PBR Neutral 可作为自定义后处理 `ScriptableRendererFeature`（`RenderPassEvent.BeforeRenderingPostProcessing` 或替换 Final Uber Pass）一次性消费 `resourceData.activeColorTexture`。
- **删掉手动 `pow(1/2.2)`（避免双重 Gamma！）**：如果目标 RT 是硬件 sRGB 缓冲（或 Unity Backbuffer），Shader 输出 Linear `[0, 1]` 即可，由硬件自动完成 sRGB 编码；**唯一例外**：当下一个 Pass 是自研 `FXAA 3.11` 且中间 RT 为非 sRGB `R8G8B8A8_UNorm` 时，才显式转为 sRGB 并将 `dot(srgb, float3(0.299, 0.587, 0.114))` 写入 Alpha。
- **2D Strip 3D LUT 半纹素内缩**：URP 移动端若使用 `256×16` 2D Strip 纹理（规避部分老旧 GLES2 无 Texture3D 支持），切记先对 `r, g, b` 按 `0.5 / 16 + c * 15 / 16` 内缩并双切片插值，禁止整张图直接单次采样导致切片边界渗色。

#### E2. Dual Kawase Bloom（`post-processing/dual-kawase-bloom`）
- **移动端黄金格式 `GraphicsFormat.B10G11R11_UFloatPack32`（`R11G11B10F`）**：Bloom 金字塔完全不需要 Alpha 通道，在支持 FP11 的设备上优先选用 `B10G11R11_UFloatPack32`（仅 4 BPP，比 `R16G16B16A16_SFloat` 带宽砍半），并回退到 `R16G16B16A16_SFloat`；同时在 Prefilter 入口执行 `clamp(rgb, 0.0, 65000.0)` 防 `NaN/Inf` 与负值污染无符号 FP11 格式。
- **Unity 6 RenderGraph 金字塔管理**：
  - 按 `mipCount`（移动端 3~4 层，从 `width/2, height/2` 起步）循环 `renderGraph.CreateTexture(desc)` 分别建 `downMips[0..M-1]` 与 `upMips[0..M-2]`（切忌对同一张 `TextureHandle` 既读又写）；
  - Prefilter Pass（`downMips[0]`）**必须开启 Karis Average**（4 子块按 `1 / (1 + max3(rgb))` 加权），后续 `downMips[1..M-1]` 使用纯 5-tap Dual Kawase，升采样用 `lerp(highMip, tentUpLow, _Scatter)` 保持能量守恒。

#### E3. SSAO / GTAO（`post-processing/ssao-gtao`）
- **Reversed-Z、左手/右手 Z 符号与 Android GLES3 重映射（头号高危防错区！）**：
  - 在 `ScriptableRenderPass` 构造函数声明 `ConfigureInput(ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal)`（移动端 DrawCall 吃紧时可改用深度差分法线重建变体以省掉全场景 `DepthNormals` Pass）；
  - `SampleSceneNormals(uv)` 在 URP 中返回**世界空间**法线；经 `mul((float3x3)UNITY_MATRIX_V, normalWS)` 转入的是 **右手 `-Z` 朝前** 的视图空间（面向相机的表面 `normalVS.z > 0`），并用 `SafeNormalize` 防止无 `DepthNormals` 的 Unlit 物体产生 `NaN`；
  - **关键符号陷阱**：Unity `Core.hlsl` 的 `ComputeViewSpacePosition()` 内部会自动执行 `positionVS.z = -positionVS.z`，返回的是 **左手 `+Z` 朝前** 坐标！因此必须立即将 `posVS.z = -posVS.z` 取反回右手 `-Z` 朝前，才能与 `normalVS` 及本库 `core/ssao-gtao.frag.glsl` 坐标系一致；同时在 `!UNITY_REVERSED_Z`（Android GLES3）下必须做 `lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)`：
    ```hlsl
    float rawDepth = SAMPLE_TEXTURE2D_X_LOD(_CameraDepthTexture, sampler_PointClamp, uv, 0).r;
    #if defined(UNITY_REVERSED_Z)
        if (rawDepth <= 1e-5) return 1.0h;
        float deviceDepth = rawDepth;
    #else
        if (rawDepth >= 0.99995) return 1.0h;
        float deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth);
    #endif
    // C# 显式传入 _GTAOInvProjection = GL.GetGPUProjectionMatrix(cameraData.GetProjectionMatrix(), true).inverse
    float3 P = ComputeViewSpacePosition(uv, deviceDepth, _GTAOInvProjection);
    P.z = -P.z; // 还原为右手 -Z 朝前，与 UNITY_MATRIX_V 法线及 viewZ = -P.z 严格匹配！
    float viewZ = -P.z;
    ```
  - **GTAO `uProjScale` 与 UV Y 方向（切忌二次翻 Y！）**：
    - C# 侧显式传 `projScale = new Vector2(Mathf.Abs(gpuProj.m00) * 0.5f, Mathf.Abs(gpuProj.m11) * 0.5f)`；
    - 在 URP `Blit.hlsl` + `ComputeClipSpacePosition` + RT GPU 投影矩阵（`renderIntoTexture = true`）组合下，**`+V` 在 DX/Metal/Vulkan 与 GLES3 全平台下均已对应视图空间 `+Y`**，因此切片方向直接保持 `float3 dirV = float3(omega.x, omega.y, 0.0);`，**切忌**再乘 `_ProjectionParams.x` 导致垂直切片二次翻转！
    - 近景屏幕半径必须使用**等比标量夹取** `clampFactor = min(1.0, maxRad / max(rawRadUv.x, rawRadUv.y))`（保持 16:9 下射线仍在切片平面 `span(V, dirV)` 内），且 `nAngle` 夹取在 `[-HALF_PI + 1e-4, HALF_PI - 1e-4]` 防背面法线贴图翻转积分。
- **Unity 6 RenderGraph 专属陷阱（4 项必查）**：
  1. **严禁对同一材质连调两次 `material.SetVector("_BlurDir", ...)`**：RenderGraph 延迟执行会导致 Blur V 的方向覆盖 Blur H！必须在 `static SetRenderFunc` 内通过 `ctx.renderGraphPool.GetTempMaterialPropertyBlock()` 分别绑定每 Pass 参数。
  2. **中间颜色缓冲保护与 MSAA 注入时机**：设置 `requiresIntermediateTexture = true` 并在 `RecordRenderGraph` 入口检查 `if (resourceData.isActiveTargetBackBuffer) return;`；若采用读取 `activeColorTexture` + 交换 `resourceData.cameraColor = dstColor` 的后处理合成（含 HDR 自发光保护），必须注入在 **`RenderPassEvent.BeforeRenderingPostProcessing`**（MSAA Resolve 之后、Bloom/Tonemap 之前），切忌在 MSAA 开启时于 `AfterRenderingOpaques` 交换 1× Color RT 触发 MSAA 崩溃！
  3. **半分辨率 `R8_UNorm` + 2×2 深度引导双边升采样**：AO 与双边滤波 RT 使用 `GraphicsFormat.R8_UNorm`（1 BPP，设备不支持时回退 `R8G8B8A8_UNorm`）并跑在 1/2 分辨率；双边滤波内直接用 `LinearEyeDepth(rawDepth, _ZBufferParams)` 替代 `mat4` 乘；合成 Pass 对 1/2 分辨率 AO 执行 4-tap 2×2 全分辨率深度引导双边升采样消除轮廓灰边。
  4. **剥离原型 AgX 与手动 Gamma**：移植 `ao-composite.frag.glsl` 时**务必删除**末尾的 `tonemapAgX(...)` 与 `pow(..., 1/2.2)`，保持 Linear HDR 输出给 URP 下游 Bloom / UberPost。

#### E4. Bokeh 景深与 FXAA 3.11（`post-processing/bokeh-dof` & `post-processing/fxaa-smaa-aa`）
- **Bokeh DoF**：`coc-pass` 用 `LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams)` 替换 WebGL2 深度公式；移动端务必把 `RGBA16F(hdrRGB, coc*0.5+0.5)` 降为 1/2 分辨率执行 Vogel Disk 汇聚，再做 3×3 Tent 后滤波与全分辨率合焦区合成；`[loop]` 标注防止 32/48 次循环完全展开撑爆指令缓存。
- **FXAA 3.11**：必须安排在 `RenderPassEvent.AfterRenderingPostProcessing`（Tonemapping 之后、UI 之前），输入纹理显式设置 `FilterMode.Bilinear`（`sampler_LinearClamp`）；`core/fxaa.frag.glsl` 内部对水平/垂直对称步进，天然兼容 `UNITY_UV_STARTS_AT_TOP` 无需额外翻 Y。

---

### 模式 F：地形渲染专项移植模板（Height-Blend · Triplanar/Biplanar · Hex-Tiling · Instanced CDLOD · RVT）

> **Unity URP 地形共性铁律（所有地形条目必查）**：
> 1. **删除手动 Gamma 与 Tonemap**：WebGL2 原型中的 `pow(albedoSrgb, 2.2)` 与 `tonemapAndSrgb()` 仅用于浏览器自包含展示；Unity URP 为原生 Linear 管线，Albedo 贴图勾选 `sRGB` 由硬件自动解码，片元直接接入 `UniversalFragmentPBR` 或输出 Linear HDR 交给 URP 后处理。
> 2. **严格规避 `AddPass` 整块重绘**：URP 内置 `Terrain/Lit` 超过 4 层会自动触发第二轮 `AddPass`；移动端应限制单块 ≤ 4 层，或用自定义 `Texture2DArray` Shader 在单 Pass 内按 Top-3 权重采样。
> 3. **Unity 地形法线格式与粗糙度通道冲突**：Unity 移动端法线图（ASTCnm / DXT5nm / BC5）必须用 `UnpackNormalScale(raw, scale)` 解包，切忌直接 `raw.rgb * 2 - 1`！且 Unity 压缩法线会占用 `.a` 存法线 X 通道（BC5 为 `1.0`），**严禁沿用原型中从 `NormalMap.a` 读取粗糙度的写法**，应改读 `MaskMap.a`（Smoothness）或每层标量 `half4 _LayerRoughness`。

#### F1. 高度混合与三平面/双平面悬崖（`terrain/height-blend-terrain` & `terrain/triplanar-cliff-terrain`）
- **复用 Unity `MaskMap.b`（零额外采样器）**：Unity `TerrainLayer` 原生 `MaskMap` 的 `B` 通道即为 Height，直接送入零权重防渗漏公式（注意未涂刷全零像素须回退至 `splatW` / `half4(1,0,0,0)` 防 `normalize(0)=NaN`）：
  ```hlsl
  half  sSum     = splat.r + splat.g + splat.b + splat.a;
  half4 splatW   = (sSum > 1e-4h) ? (splat / sSum) : half4(1.0h, 0.0h, 0.0h, 0.0h);
  half4 gatedH   = heights * smoothstep(0.0h, 0.12h, splatW);
  half4 score    = splatW + gatedH;
  half  maxScore = max(max(score.r, score.g), max(score.b, score.a));
  half4 b        = max(score - (maxScore - max(depth, 0.015h)), 0.0h) * step(0.001h, splatW);
  half  bSum     = b.r + b.g + b.b + b.a;
  half4 finalW   = (bSum > 1e-4h) ? (b / bSum) : splatW;
  ```
- **坡度自适应 Triplanar 与 IQ Biplanar 显式导数铁律**：
  - 必须在任何 `if (geomN.y > _CliffThreshold)` 分支或 Biplanar 选轴之前计算 `float3 dpdx = ddx(pScaled); float3 dpdy = ddy(pScaled);`，分支内一律调用 `SAMPLE_TEXTURE2D_GRAD`（严禁普通 `SAMPLE_TEXTURE2D` 引发棱角 Mip 亮线！）；
  - Whiteout 三平面法线在 Unity（OpenGL 绿通道 `+Y` 法线）下与原型一致，必须乘带符号的 `geomN.x / geomN.y / geomN.z`（防 `-X/-Z` 背向悬崖法线翻转！）。

#### F2. Hex/Simplex 3-Tap 随机反平铺（`terrain/stochastic-antitiling`）
- **GLSL `mat2` vs HLSL `float2x2` 矩阵乘法陷阱（高危！）**：
  - GLSL `mat2(c, -s, s, c)` 是**按列填充**的，而 HLSL `float2x2(c, s, -s, c)` 是**按行填充**的！移植旋转矩阵与 `transpose(r)` 反向法线旋转时务必核对行列顺序：
    ```hlsl
    // HLSL 行主序 2D 逆时针旋转矩阵: uv' = mul(rot, uv)
    float2x2 rot = float2x2(c, -s, s, c);
    float2   uvK = mul(rot, uv) + h;
    float2   dxK = mul(rot, duvdx);
    float2   dyK = mul(rot, duvdy);
    // 法线贴图反向旋转 (rot^T)
    nTS.xy = mul(transpose(rot), nTS.xy);
    ```
  - 严禁把 `Triplanar(3×)` 和 `Hex-Tiling(3×)` 在移动端直接叠加成 `9×` 采样！

#### F3. GPU 实例化 CDLOD 地形（`terrain/gpu-clipmap-cdlod`）
- **严格双侧零裂缝参数与单 DrawCall 接入**：
  - C# 每帧按 **2D XZ AABB 距离**（须与顶点着色器一致！）执行四叉树节点选取，保证 `(2 * morphStartRatio - 1) * lodFactor >= sqrt(2)`（推荐 `morphStartRatio = 0.86`, `lodFactor >= 2.0`，且最粗根 LOD 禁用形变），在 DX11+/Metal/Vulkan（`#pragma target 4.5`）下将 `Vector4(originX, originZ, nodeSize, lodLevel)` 上传至 `GraphicsBuffer` (`StructuredBuffer<float4> _NodeBuffer`)，用 `Graphics.RenderMeshPrimitives` 搭配 `RenderParams`（**务必显式设置 `shadowCastingMode = On` 与覆盖 `[baseY, baseY + maxHeight]` 的 `worldBounds`**）单次实例化绘制 `M×M`（偶数格、Unity CW 正面绕序、对角线 `(x,z)→(x+1,z+1)`）静态 Patch 网格；
  - **GLES 3.0 / 3.1 兼容回退（关键！）**：Android GLES 3.0 无 SSBO，GLES 3.1 规范 `GL_MAX_VERTEX_SHADER_STORAGE_BLOCKS == 0`，面向 GLES 3.x 设备不可在 VS 中使用 `StructuredBuffer`——应改用 `Graphics.RenderMeshInstanced` + 每实例 UBO 数组，或将节点列表写入 `RGBAFloat` 纹理以 `LOAD_TEXTURE2D` 读取；
  - **VS 整数安全、半纹素对齐与高度/法线拆分**：顶点着色器通过 `SV_InstanceID` 索引节点，先 `floor(grid + 0.5)` 再用 `frac(gridInt * 0.5) * 2.0` 计算奇偶（防 `fmod(1.99999, 2.0)` 炸裂）；先完成 `morphedXZ` 再用半纹素居中 UV `(normUv*(N-1)+0.5)/N` 采样 **`R16_UNorm` 高度图**（消除大世界 FP16 高度台阶），片元宏法线从**独立 `RG8/BC5` 宏法线图**重建 `ny = sqrt(saturate(1 - dot(nXZ, nXZ)))`（勿把 `R16_UNorm` 当 `RGBA16F` 读 `.gba`！）；
  - **多 Pass 严格对齐**：必须内联共享同一套 `EvaluateCDLODVertex` 与全局主相机焦点 `_CDLODFocusPos`（**严禁在 `ShadowCaster` 中用 `_WorldSpaceCameraPos`**！）的 `ShadowCaster`（含 `ApplyShadowBias` + `_CASTING_PUNCTUAL_LIGHT_SHADOW` + `UNITY_REVERSED_Z` 钳位）、`DepthOnly` 与 `DepthNormals`（支撑 URP SSAO 与 Decal）Pass；片元光照主体使用 `half` 保住 Mali-G78 100% 线程占用率。

#### F4. RVT 与 GPU 细分（`terrain/rvt-and-tessellation`）
- 参考 `core/rvt-terrain-sample.hlsl.txt`：在 Unity 6 RenderGraph 中新增 `1/8` 屏 Feedback Pass（`AsyncGPUReadback` 驱动 C# LRU 页表）与限额 Bake Pass（每帧烘焙 2~4 个带 4px Border Padding 的物理瓦片），主地表及静态岩石底边统一调用 `SampleTerrainRVT(worldPos)` 实现恒定 $O(1)$ 采样与零接缝融边。

---

### 模式 G：植被与草海专项移植模板（几何草海 · 压草 Trail RT · 树冠法线迁移 · 八面体 Impostor · GPU Compute 裁剪）

> **Unity URP 植被共性铁律**：
> 1. **双面渲染法线翻转与左手系绕序（高危！）**：所有草叶与叶簇材质 `Cull Off`，片元签名带 `FRONT_FACE_TYPE cullFace : FRONT_FACE_SEMANTIC` 并用 `normalWS = IS_FRONT_VFACE(cullFace, normalWS, -normalWS);`；**注意 Unity 左手系 CW 刀片网格的右向量为 `bladeRightXZ = float2(bendDir.y, -bendDir.x)`（与 WebGL2 右手系 `(-bendDir.y, bendDir.x)` 相反！未翻转会导致 `IS_FRONT_VFACE` 把草叶正面法线倒扣进地下！）**。
> 2. **删掉原型手动 Gamma 与 `tonemap`**：WebGL2 原型末尾的 `pow(mapped * 1.32, 1/2.2)` 与手动 `pow(2.2)` 须彻底删除，直接接入 `UniversalFragmentPBR` 或输出 Linear HDR。
> 3. **Alpha-Test 贴图必开 `Mip Maps Preserve Coverage`**：防止远处树冠/草片因低级 Mip Alpha 均值跌破 0.5 而“秃顶蒸发”；MSAA 开启时可额外加 `AlphaToMask On`。

#### G1. 零 `discard` 几何实例化草海（`foliage/instanced-blade-grass`）
- **单 DrawCall 与 GLES 3.0 16 KB UBO 限制**：
  - PC / 主机 / Vulkan / Metal（`#pragma target 4.5`）用 `StructuredBuffer<GrassBladeData>` + `Graphics.RenderMeshPrimitives` / `RenderMeshIndirect` 单 DrawCall 渲染；
  - 面向 Android GLES 3.0/3.1（无 VS SSBO，且 `GL_MAX_UNIFORM_BLOCK_SIZE` 仅 16 KB 限制 UBO 批量仅 ~125~250 实例），**最佳实践是将每 16m² 区块 ~2048 根草离线合并为静态 Chunk Mesh（`TEXCOORD1=posYaw, TEXCOORD2=params`）**，1 DrawCall/区块且 100% 兼容 SRP Batcher！
- **多 Pass 与 `ShadowCaster` 防跳变**：草叶 `ShadowCaster`、`DepthOnly`、`DepthNormals` 须共用同一份贝塞尔形变函数（含最短弧 `atan2` 方向融合防逆风 `NaN`、单位高度切线防 `bladeH==0` `NaN`），且距离淡出必须读全局主相机 `_GrassMainCamPos`（侧扁加宽在 `ShadowCaster` 中参考 `_LightDirection.xz`）；严禁对几何草叶加 `clip()` 以保住 `has_late_zs_update = false`。

#### G2. 持久化 Trail RT 交互压草（`foliage/interactive-trampling-wind`）
- **格式避坑（首选 `R16G16B16A16_SFloat`，警惕 `RGBA8` 衰减卡死！）**：
  - `R8G8B8A8_UNorm` 在 60/120 FPS 做 `exp(-rate * dt)` 会因单帧减量小于 `0.5/255` 在 `31%~62%` 压扁度处**永久卡死永不回弹**，且 `0.5` 编码带 `+0.00392` 偏置！首选 `GraphicsFormat.R16G16B16A16_SFloat`（精确 `0.0` 中性值、指数衰减零停滞）；仅在回退 `R8G8B8A8_UNorm` 时由 C# 累积线性减量直至 `>= 1.5/255` 才扣除并按 `crush > 0.005` 门控解码。
- **防 60 Hz Ping-Pong 上下频闪**：Trail Update 顶点着色器严禁照搬 WebGL2 `fullscreen.vert.glsl`！必须用 `GetFullScreenTriangleVertexPosition` + `GetFullScreenTriangleTexCoord` 适配 `UNITY_UV_STARTS_AT_TOP`。
- **Unity 6 RenderGraph 跨帧持久化 5 项硬规则**：
  1. 挂在 **`RenderPassEvent.BeforeRenderingShadows`**（确保 `ShadowCaster` 读到本帧最新压痕）；
  2. 由 C# 持有持久化双 `RTHandle`（`RenderingUtils.ReAllocateHandleIfNeeded`，在 `Dispose()` 释放），经 `renderGraph.ImportTexture` 导入并设 **`builder.AllowPassCulling(false)`**（切勿每帧 `clearOnFirstUse = true`！）；
  3. **多相机防护**：仅在 `CameraType.Game && CameraRenderType.Base` 且 `Time.frameCount != lastFrame` 时推进 Ping-Pong 仿真，SceneView/Overlay 走 Bind-Only Pass 绑定最新只读 RT，防止单帧衰减 2~4 倍；
  4. 大世界滑动窗口中心按 `floor(pos / texelSize) * texelSize` 吸附，Trail Update 用 **`prevUv = uv + (currCenter - prevCenter) / windowSize`** + **`sampler_PointClamp`** 零糊化重投影；
  5. 草叶 VS 采样前乘以窗口边缘衰减 `smoothstep(0, 0.06, min(edge.x, edge.y))` 杜绝窗口外边界拖影，并通过 `builder.SetGlobalTextureAfterPass(currHandle, _GlobalGrassTrailTex)`（加 `AllowGlobalStateModification(true)`）暴露全局纹理。

#### G3. 树冠法线迁移与八面体 Impostor（`foliage/stylized-tree-foliage` & `foliage/foliage-lod-impostor`）
- **法线迁移离线化**：生产树木在 Blender/Maya 将球形法线烘焙进顶点 `NORMAL`，运行时零额外顶点流；树干与叶冠 Shader 通过共享 `.hlsl` Include 调用完全一致的 `ApplyTreeTrunkWind(posWS, localY, phase)`，同时在 `ShadowCaster` 与 `DepthOnly` 中复用该风动函数防树影脱节。
- **八面体 Impostor 与 Unity `LODGroup` 集成**：
  - 将 `8×8` 无光照 Albedo Atlas（sRGB）与 Tree-Local Normal+AO Atlas（Linear）离线烘焙为两张 `1024²` ASTC 贴图，挂至 `LODGroup` 最末级 2-三角形 Quad；
  - 复用 Unity 内置 **`#pragma multi_compile _ LOD_FADE_CROSSFADE`** + `LODDitheringTransition(input.positionCS.xy, unity_LODFade.x)` 直接接管 4×4 Bayer 跨 LOD 溶解，并同步加入 `ShadowCaster` Pass 防阴影切换闪跳！

#### G4. GPU Compute 裁剪与 Indirect 草海（`foliage/gpu-driven-nanite-foliage`）
- 参考 `core/gpu-foliage-cull.compute.hlsl.txt`：在 Unity 6 RenderGraph 中使用 `AddComputePass` 编排 **Reset IndirectArgs Pass → Cull & Thinning Pass**，读取上一帧 URP 深度构建的 Reversed-Z Hi-Z 金字塔，再由 `Graphics.RenderMeshIndirect` 分别绘制 LOD0（7 顶点）与 LOD1（3 顶点，带面积守恒加宽）两套草叶。

---

## 5. Agent 输出前必检 Checklist（8 项硬验收）

每次完成向 Unity URP 的代码翻译后，必须逐项自查并在回复中简要确认：

1. [ ] **Shader Tag**：SubShader 包含 `Tags { "RenderPipeline" = "UniversalPipeline" }`。
2. [ ] **SRP Batcher**：全部材质标量/向量 Uniform 均包在 `CBUFFER_START(UnityPerMaterial)` 内，无裸露每材质全局变量。
3. [ ] **Reversed-Z 兼容**：所有深度比较、Bias 加减号及 Blocker 深度差均已通过 `#if defined(UNITY_REVERSED_Z)` 正确适配。
4. [ ] **采样器类型正确**：PCSS 等读取原始深度的算法使用普通采样器（非 `SAMPLER_CMP`）；常规 PCF 可选硬件比较采样器或原始深度采样器。
5. [ ] **移动端精度安全**：世界位置、光空间坐标、深度与累加和保持 `float`；颜色、法线与权重使用 `half`。
6. [ ] **渲染状态对齐**：核对 `spec.md` 的 Pass 拓扑表（`Cull`、`ZWrite`、`ZTest`、`Blend`、`Stencil`、`ColorMask`），尤其是 Planar Shadow 的 `Cull Off` 与 Stencil Bit Mask。
7. [ ] **Pass 触发链路完整**：若包含自定义 `LightMode`（如 `PlanarShadow`），已说明或给出 URP `RenderObjects` Feature / `ScriptableRendererFeature` 配置步骤。
8. [ ] **逐项回应 `porting_hazards`**：确认 `meta.yaml` 中列出的每一条 hazard 都在产出代码中得到针对性处理。
