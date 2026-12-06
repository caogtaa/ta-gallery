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

#### D5. 表面稳定 3D 分形抖动（`npr/surface-stable-fractal-dither`，Runevision `Dither3D`）
- **3D 纹理 Z 切片顺序与生成契约（切忌误用 Unity 2D Flipbook 导入！）**：
  - 核心是一张 **`64×64×16` 单通道 `GraphicsFormat.R8_UNorm` `Texture3D`**（**`z = 0` 含 1 点、`z = 3` 含 4 点（2×2 网格）、`z = 15` 含 16 点（4×4 网格）**，相邻 Z 层按递归 Bayer $4\times 4$ 次序逐层递增 1 个点；Shader 仅在 `subLayer ∈ [4, 16]` 即 `z = 3..15` 区间连续插值，跨过整整 $4\times$ 点数 / $2\times$ 边长周期实现自相似分形裂变）与一张 **`64×1` `R8_UNorm` 逆 CDF 亮度校正斜坡 `Texture2D`**。
  - 若使用 Unity Texture Importer 将 2D 条带按 Flipbook 自动切分为 `Texture3D`，Unity 会把 Z 切片按**自底向上**顺序翻转，彻底破坏分形裂变方向！务必用 C# `Dither3DTextureMaker`（完整算法契约见本技巧 `spec.md` 第 2.5 节）调用 `tex3D.SetPixels32(...)`（线性索引 `x + y*64 + z*64*64`）生成 `.asset` 资产，设置 `wrapModeU/V = Repeat`、`wrapModeW = Clamp`、`sRGB = false`、`mipChain = false`、`filterMode = FilterMode.Bilinear`（无 MipMap 时硬件已执行 XYZ 三线性插值），并在 Shader 中用 **`SAMPLE_TEXTURE3D_LOD(_DitherTex, sampler_DitherTex, float3(uv, z), 0)`** 采样。
- **2×2 Jacobian SVD（免抵消 + 外提复用）、`AltUV` 接缝保护与正交相机防护**：
  - 网格 UV 在 $1.0 \to 0.0$ 回绕接缝处用 `altUv = frac(uv + 0.5)` 双导数择小；球面经度 `lonNorm = atan2(dir.x, dir.z) / (2*PI)` 接缝在 `±0.5`，其互补接缝须取 **`frac(lonNorm)`**（严禁再加 `+ 0.5`，否则两套导数在同一经线同时跳变！）。
  - 径向透视补偿对 `UNITY_MATRIX_P[0][0]` 与 `UNITY_MATRIX_P[1][1]` **均取 `abs`** 兼容 Y 翻转/镜像投影，并按 `unity_OrthoParams.w` 对正交相机禁用补偿（`float radial = lerp(dot(viewDirProj, viewDirProj) + 1.0, 1.0, unity_OrthoParams.w);`）；2×2 SVD 改用 `freqMax = sqrt(max(0.5*(Q + disc), 1e-10)); freqMin = max(abs(R) / max(freqMax, 1e-5), 1e-5);` 避免掠射角 `Q - disc` 灾难性抵消，且将 SVD **外提至 RGB/CMYK 通道外仅算一次**（CMYK 旋转正交不改变奇异值）；上述导数与 SVD 全程保持 **`float`**，光照/混合与输出降为 `half`（`contrast` 钳位 `<= 256.0` 防 FP16 溢出）。
- **URP 线性 HDR 色彩空间与双 Gamma 防呆**：
  - 1-bit 抖动须在 **sRGB 感知空间** 评估：`half3 perceptual = LinearToSRGB(saturate(litLinear));`（单色灰阶取 `dot(perceptual, half3(0.299, 0.587, 0.114))`）。
  - **防双 Gamma 陷阱**：Unity Linear 项目中材质面板配置的 `_InkColor` / `_PaperColor`（`Color` 属性）传入 Shader 时**已是 Linear 空间**！单色 1-bit 应直接 `lerp(_InkColor.rgb, _PaperColor.rgb, dither.x)` 输出，**切勿**再对其调用 `SRGBToLinear`（仅 RGB/CMYK 抖动输出或 Skybox 手写 sRGB 梯度才需要 `SRGBToLinear` 写回 Linear HDR 缓冲）；同时纯 1-bit 复古项目建议关闭 ACES Tonemapping 或选用 Neutral。
- **URP 管线 Pass、天空盒与 SRP Batcher**：
  - 删除原型 `fractal-dither.vert.glsl` 中的 Three.js `boneTexture` 手动蒙皮（交由 Unity `SkinnedMeshRenderer` 自动蒙皮），补全标准 `ShadowCaster`、`DepthOnly`、`DepthNormals` Pass 及 URP 主光阴影宏；将模式切换拆为 `#pragma shader_feature_local` 并将参数全部收敛入 `CBUFFER_START(UnityPerMaterial)`。
  - **球面天空盒（`dither-sky`）**：优先写成标准 URP Skybox Shader（`Queue="Background"`, `ZWrite Off`, `ZTest LEqual`），按 `#if UNITY_REVERSED_Z posCS.z = 0.0; #else posCS.z = posCS.w; #endif` 钉死远平面（切勿照抄 WebGL2 `gl_Position.z = 0.9998`，否则 Reversed-Z 平台全屏盖黑场景），天空输出须经 `SRGBToLinear`；若需消除天顶/天底极点奇异收缩，生产环境可将经纬 UV 替换为 Cubemap 六面 UV。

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

#### E4. 图像模糊 / 景深、XPL 风格化后处理族与 FXAA 3.11（`post-processing/image-blur` · `glitch-art` · `pixelize` · `edge-detection` · `vignette` · `fxaa-smaa-aa`）
- **Unity 原工程直接参考（X-PostProcessing-Library）**：图像模糊 10 种算法、10 种故障艺术（Glitch Art）、8 种几何像素化（Pixelize）、边缘检测（Sobel/Roberts/Scharr/Neon）、渐晕（Vignette）与风格化色彩调整均收录自浅墨开源项目 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)**，**移植到 Unity 时可直接参考原工程的 Shader 与 C# 源码**；在 Unity 6 URP 中仅需将 PPS v2 渲染壳迁移为 `FullScreenPassRendererFeature` 或 `RenderGraph` `AddBlitPass` 并去掉原型中手动的 AgX sRGB 编码。
- **Bokeh DoF（合并于 `post-processing/image-blur`）**：`coc-pass` 用 `LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams)` 替换 WebGL2 深度公式；移动端务必把 `RGBA16F(hdrRGB, coc*0.5+0.5)` 降为 1/2 分辨率执行 Vogel Disk 汇聚，再做 3×3 Tent 后滤波与全分辨率合焦区合成；`[loop]` 标注防止 32/48 次循环完全展开撑爆指令缓存。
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

### 模式 H：导航寻路与集群避障移植指南（Unity C# Burst / IJobParallelFor / NavMeshQuery 零 GC 落地规范）

对于 `categories/navigation/*` 这类 **CPU 计算密集型**技术条目，`core/*.ts`（及 `core/*.cs.txt`）已经采用扁平 SoA（Structure-of-Arrays）零分配架构，向 Unity C# 移植时**严禁退化为 `MonoBehaviour + List<T>` 指针追踪模式**，须遵循以下 5 条工业落地规范：

#### H1. 类型与容器映射（TypeScript TypedArray → Unity Burst `NativeArray`）
| TA Gallery `core/*.ts` | Unity C# Burst / Job 等价结构 | 零 GC / 性能红线 |
| :--- | :--- | :--- |
| `Float32Array` (`posX/posZ`) | `NativeArray<float2>` (`Unity.Mathematics`) | `Allocator.Persistent` 预分配；`OnDestroy` 先 `Complete()` 再 `Dispose()` |
| `Uint8Array` (`costGrid`) | `NativeArray<byte>` | 静态代价图只读加 `[ReadOnly]`，允许全部 Worker 无锁共享 |
| `Int32Array` (`cellHead/agentNext`) | `NativeArray<int>` | 单线程 `BuildSpatialHashJob` O(N) 按代理 ID 升序构建，确保确定性 |
| `scratch` 局部数组（ORCA 24 线 / Context 16 槽） | `stackalloc OrcaLine2D[24]`（须在 `.asmdef` 开启 `"allowUnsafeCode": true`）或安全的 `FixedList512Bytes<OrcaLine2D>` | 驻留每线程 CPU 栈 + L1 缓存，**0 B GC、零跨线程争用** |
| `Math.hypot` / `Math.min` | `math.length` / `math.min` | 必须使用 `Unity.Mathematics.math`，触发原生 AOT / NEON 优化 |

#### H2. 坐标系左右手陷阱（Simple Stupid Funnel & ORCA 半平面）
- **ORCA / RVO2（2D XZ 平面）**：`det(a, b) = a.x * b.y - a.y * b.x` 在二维 `(x, z)` 平面内完全自洽（只要 `relPos`、`vel`、`dir` 均采用 `float2(worldPos.x, worldPos.z)` 且静态法线外指步行区），可直接复用 [burst-orca-job.cs.txt](../categories/navigation/ecs-burst-detour-crowd/core/burst-orca-job.cs.txt) 中的符号约定。
- **NavMesh Funnel（`nav_funnel_winding_handedness_flip`）**：Unity 左手 Y-Up 与 Three.js 右手 Y-Up 的 `Cross(Forward, Up)` 朝向相反！从 Unity `NavMeshQuery.GetPortalPoints` 读取 Portal 左右端点后，务必用单 L 型拐角单元测试确认 `triArea2(Apex, Left, Right)` 的正负号与本库 `navmesh-funnel.ts` 一致（若左右颠倒，直接交换 `pLeft/pRight` 即可）。

#### H3. 四大经典算法的 Unity 落地方案对照
1. **Grid A* / JPS（`navigation/grid-astar-jps`）**：
   - 将 `GridPathfinder` 转为 `[BurstCompile] struct GridAStarJob : IJob`；若并发处理多条请求，使用 `IJobParallelFor` 时必须给共享草稿区加 **`[NativeDisableParallelForRestriction]`** 并按 **`JobsUtility.ThreadIndexCount * gridSize`**（非 `ProcessorCount`）为每个 `[NativeSetThreadIndex]` 分配独立切片，严禁跨线程共享同一块 `gScore/openStamp`！
   - 保持 `uint searchStamp++` 的 O(1) 清零策略与防斜向切角检查；对大数量请求务必通过固定容量环形队列做**分帧预算（Time-Slicing，每帧 4~12 次）**。
2. **NavMesh + Funnel（`navigation/navmesh-funnel`）**：
   - 优先对接 Unity 官方 `UnityEngine.Experimental.AI.NavMeshQuery`：由于 `NavMeshQuery` 是带内部节点池的 `[NativeContainer]`，**禁止在 `IJobParallelFor` 共享或嵌套进 `NativeArray<NavMeshQuery>`**——正确做法是分批调度 $K$ 个独立 `IJob`（每个持有 1 个 `NavMeshQuery`，配合 `GetPortalPoints` + 自实现 SSFA 漏斗拉直，注意 `PathUtils.FindStraightPath` 并非内置 API），合并 `JobHandle` 后在主线程调用 `NavMeshWorld.GetDefaultWorld().AddDependency(handle)`；
   - 或直接导入自研轻量凸多边形数组（适合 2.5D 帧同步、完全脱离 Unity NavMesh 非确定性；多边形定位需用 `triArea2 >= 0` + BVH 加速）。
3. **Flow Field 流场（`navigation/flow-field-crowd`）**：
   - **两阶段 Job 链**：`BuildFlowFieldJob (IJob)` 仅在目标格或动态障碍变动时调度（严格 4 邻域环形队列防对角穿墙）→ `FlowFieldMoveAndSeparateJob (IJobParallelFor)` 全核并行执行双线性查表 + 空间哈希分离；
   - 按目标格哈希建 LRU 缓存（上限 8~16 张），避免多独立目标场景退化。
4. **Context Steering & ORCA（`context-steering-boids` / `orca-rvo2-avoidance`）**：
   - 严格双缓冲流水线：`BuildSpatialHashJob (IJob)` → `SolveAvoidanceParallelJob (IJobParallelFor，只读旧位置速度)` → `IntegrateAndClampJob (IJobParallelFor，固定 FixedDt 写回新位置并提交 `TransformAccessArray` 或 `Graphics.RenderMeshInstanced` 矩阵)`；
   - **Burst `FloatMode` 严禁踩坑**：含 `math.isfinite` 防护的 ORCA Job 必须用 **`FloatMode.Default`**（帧同步用 `FloatMode.Deterministic`），**严禁使用 `FloatMode.Fast`**——`-ffast-math` 会把 `math.isfinite` 常量折叠为 `true` 从而剥离 NaN 保护！
   - 移动端 500+ 单位将 `MaxNeighbors` 封顶为 `8~10`，动态格半径 `cellRad = max(1, ceil(NeighborDist * InvCellSize))`，墙体推离速度严格钳制 `< MaxSpeed` 并完整保留 `LinearProgram3`（含 `lockedObst = beginLine < numObstLines ? 0 : numObstLines` 尖角回退）。

#### H4. CPU 导航移植专项自检（CPU 导航条目替代下方 Shader 项 1–7，与第 8 项合并执行）
- [ ] **热路径零 GC**：在 Unity Profiler Deep Profile / Allocation Callstack 下验证 `Update`/`FixedUpdate` 全程 **`GC.Alloc == 0 B`**（返回值如 `NavMeshQueryResult` 为 `struct`）。
- [ ] **空间哈希覆盖半径**：确认 `cellRad = max(1, ceil(queryRadius / cellSize))`，且最佳配置 `cellSize >= max(2 * agentRadius, queryRadius)` 以命中 3×3 快路径。
- [ ] **Burst 编译安全**：若用 `stackalloc` 已开启 `.asmdef` `allowUnsafeCode`（或改用 `FixedList512Bytes`）；含 `math.isfinite` 防护的 Job 未启用 `FloatMode.Fast`；`NavMeshQuery` 未在 `IJobParallelFor` 共享。
- [ ] **原生容器生命周期**：所有 `NativeArray` / `NavMeshQuery` 均在 `OnDestroy` 先 `Complete()` 后 `Dispose()`。
- [ ] **固定步长与墙体边界兜底**：避障与位置积分在 `FixedUpdate` 执行，静态墙体推离速度 `< MaxSpeed`、中心入墙有最近边面弹出，ORCA 完整包含 `LinearProgram3` 与 `math.isfinite` 保护。

---

### 模式 I：水体渲染与实时流体模拟移植指南（URP 14 & Unity 6 RenderGraph）

水体与流体在 Unity URP 中跨越**前向透明着色**、**抓屏深度/折射（CopyColor/CopyDepth）**、**镜像平面反射相机**、**跨帧持久化 Ping-Pong PDE/流体仿真**与 **Compute FFT 海面**五类管线形态，移植时须严格遵守以下规范：

> **法线贴图与 VTF 通用红线**：Unity 压缩法线贴图（`BC5 / DXT5nm / ASTCnm`）必须使用 **`UnpackNormalScale(SAMPLE_TEXTURE2D(...), scale)`**，严禁照抄 GLSL 的 `tex.xyz * 2.0 - 1.0`；顶点着色器读取高度场/位移图（VTF）必须使用 **`SAMPLE_TEXTURE2D_LOD(tex, sampler_LinearClamp, uv, 0)`**；且所有演示源码中内联的海湾 SDF 障碍/岸深函数，在真实项目中应替换为烘焙地形高度图或顶视正交障碍 Mask RT。

#### I1. 移动端零 RT 水体 vs 深度折射焦散水体（`mobile-fresnel-water` & `depth-refraction-caustics`）
- **零 RT 基线**：使用 `Tags { "RenderPipeline"="UniversalPipeline" "Queue"="Transparent" "RenderType"="Transparent" }`、`Blend SrcAlpha OneMinusSrcAlpha`、`ZWrite Off`；切线法线转世界 `XZ` 水面使用 `half3(nTS.x, max(0.15h, nTS.z), nTS.y)`；高光指数 `pow(NoH, 280)` 在移动端须保持 `float`（或用 URP `BRDF.hlsl` 的 `cross(N, H)` Lagrange GGX 防 FP16 色带）；严禁保留 GLSL 末尾的 `pow(col, 1/2.2)`。
- **深度折射与全平台 Reversed-Z / GLES3 铁律**：
  1. 在 URP Asset 开启 `Depth Texture` 与 `Opaque Texture`（移动端将 `Opaque Downsampling` 设为 **`2x Bilinear`** 省 75% 带宽）；水体 Shader 包含 `DeclareDepthTexture.hlsl` 与 `DeclareOpaqueTexture.hlsl`，使用 **`SampleSceneColor(uv)`**（兼容 XR 与动态分辨率）且设 `Blend Off`（由 `edgeBlend` 在片元内混回水底色，避免与 `_CameraOpaqueTexture` 双重混合）；
  2. 屏幕 UV 与水面线性深度强制调用：`float2 screenUv = GetNormalizedScreenSpaceUV(IN.positionHCS);`、`float surfaceEyeZ = LinearEyeDepth(IN.positionHCS.z, _ZBufferParams);`（避免把 `SV_POSITION.w` 误当作 `ComputeScreenPos.w`！）；
  3. **视图空间折射 + 防前景漏色校验**：将水法线转视图空间 `TransformWorldToViewDir(N, true)` 并按 `1 / max(surfaceEyeZ, 2.5)` 缩放偏移 `refrUv`；二次采样 `refrEyeZ = LinearEyeDepth(SampleSceneDepth(refrUv), _ZBufferParams)`，若 `refrEyeZ - surfaceEyeZ < 0.05`（留 5 cm 缓冲抵消 `2x Bilinear` 边缘渗透）或击中天空则立即回退 `screenUv`；
  4. **水下焦散世界坐标重建（兼容 Android GLES3 `!UNITY_REVERSED_Z`）**：
     ```hlsl
     #if defined(UNITY_REVERSED_Z)
         bool isSky = (finalRawDepth <= 1e-5);
         float deviceDepth = finalRawDepth;
     #else
         bool isSky = (finalRawDepth >= 0.99995);
         float deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, finalRawDepth);
     #endif
     ```
     仅在 `!isSky && waterDepth < 14.0` 时调用 `ComputeWorldSpacePosition(finalRefrUv, deviceDepth, UNITY_MATRIX_I_VP)`，并按 `(bedWorldPos.y - vWorldPos.y)` 沿日光投影；Beer-Lambert 混合严格使用单次透射率 `lerp(deepScatter, underCol, transmittance)`。

#### I2. Gerstner 海浪与斜近平面镜反射（`gerstner-planar-ocean`）
- **Gerstner 陡度护栏**：将 `uSteepness * ampScale` 全局封顶确保所有波陡度总和 $\sum Q_i \le 0.85$；顶点法线 `cross(binormal, tangent)` 在片元插值后需先 `normalize(vWaveNormal)` 再叠加微法线。
- **Unity 6 / URP 14 平面反射正确触发路径**：
  1. 在 `RenderPipelineManager.beginCameraRendering` 中（加防重入锁与 `camera.cameraType != CameraType.Reflection` 判断）调用 **`UniversalRenderPipeline.SubmitRenderRequest`**（Unity 6，切勿调用已移除的 `RenderSingleCamera` 或在 `RecordRenderGraph` 内套娃渲染相机）；
  2. **仅关闭反射相机阴影**：通过 `reflectCam.GetUniversalAdditionalCameraData().renderShadows = false` 关闭（**严禁**修改全局 `QualitySettings.shadows` 或 `urpAsset.shadowDistance` 破坏主相机阴影！），`cullingMask` 剔除水体/草海/粒子，RT 设为 `0.5×` 且关 MSAA；
  3. **镜像矩阵背面剔除与斜近平面**：若采用镜像视图矩阵（$\det = -1$），反射渲染前后必须成对设 `GL.invertCulling = true / false`；斜近平面必须调 `reflectCam.CalculateObliqueMatrix(clipPlaneCamSpace)`（可带 `clipPlaneOffset ≈ -0.05` 消波谷漏缝）；
  4. **相机偏航无关反射 UV**：在世界空间对水面点做扰动 `(posWS.x + N.x * k, waterY, posWS.z + N.z * k)` 后乘以 CPU `reflectVP`（或结合 `ComputeScreenPos(mul(gpuReflectVP, wp))` 自动适配 `UNITY_UV_STARTS_AT_TOP`）。

#### I3. 跨帧持久化 Ping-Pong 浅水波 PDE & 欧拉流体（`shallow-water-ripples` & `eulerian-navier-stokes`）
- **半浮点格式与移动端检测**：主缓冲使用 `GraphicsFormat.R16G16B16A16_SFloat`（Android GLES3 启动时经 `SystemInfo.IsFormatSupported(fmt, GraphicsFormatUsage.Render)` 校验；若浅水波拆为 `R16G16_SFloat`，须把障碍掩码拆至独立 `R8` 静态图；Navier-Stokes 压力场推荐单通道 `R16_SFloat` 省 75% Jacobi 带宽）。
- **步进节流差异**：浅水波 PDE 受 CFL 红线约束（`c2 <= 0.42`），用 60 Hz 固定子步累加器（每帧最多 3 步）；**欧拉 Navier-Stokes 采用无条件稳定的半拉格朗日平流，每帧严禁超过 1 步**（否则 3 子步 × 19 Pass = 57 Pass 引发掉帧死亡螺旋！），移动端可 30 Hz 隔帧步进。
- **Unity 6 RenderGraph 跨帧持久化与多轮 Jacobi 绑定**：
  - 复用模式 G2 的 5 项硬规则：外部持久化双 `RTHandle`（`Dispose()` 释放）+ `renderGraph.ImportTexture` + `AllowPassCulling(false)` + `GetFullScreenTriangleTexCoord` 防 60 Hz 上下翻转 + `CameraType.Game && CameraRenderType.Base` 防多相机加速；
  - **Jacobi 16 轮循环严禁 `material.SetTexture`**：RenderGraph 为延迟录制，循环中直接改材质纹理会导致全部 16 轮指向最后一张图！必须在每个 `AddRasterRenderPass` 的 `passData` 中记录当前 `src/dst` 句柄并在 `SetRenderFunc` 内通过 `ctx.renderGraphPool.GetTempMaterialPropertyBlock()`（或 `cmd.SetGlobalTexture`）绑定，同时维护奇偶轮次 Ping-Pong 索引；
  - 有限差分采样边界钳制在 `[0.5 * texel, 1 - 0.5 * texel]`（建议 `sampler_PointClamp`），Navier-Stokes 压力场外缘开放边界钉死 **Dirichlet `p = 0.0`** 防止热启动 FP16 压力直流漂移，表面法线差分同样施加固体 Neumann 保护消除柱体边缘光晕。

#### I4. Compute Shader FFT 海洋与 SPH 粒子流体（`fft-ocean-sph-fluid`）
- **Unity 6 RenderGraph Compute 编排**：使用 `AddComputePass` 依次编排 `CSUpdateSpectrum` → `Horizontal/Vertical Stockham IFFT (groupshared LDS)` → `CSAssembleDisplacement`，通过 `builder.UseTexture(..., AccessFlags.ReadWrite)` 自动插入 UAV→SRV 内存屏障；
- **Tessendorf 符号与双实场打包**：参考 `core/fft-ocean-spectrum.compute.hlsl.txt`，在标准 $e^{+i\mathbf{k}\cdot\mathbf{x}}$ IDFT 下保持 `chop = +i*(k/|k|)*hkt`、`dDx_dx = -hkt * kx^2/|k|` 与完整非对角项 `jxz`（保证 45° 风向白沫旋转不变性），每 2 个实场打包进 1 个复数 `float2` 令 IFFT 次数减半，输出未归一化线性斜率 `(sx, sz)` 供 3 个互质级联（`11m / 47m / 250m`）在片元线性相加后统一归一化，并显式清零 DC/Nyquist 频点。

---

### 模式 J：反射与全局光照移植指南（URP 14 & Unity 6 RenderGraph）

反射与全局光照横跨 **零 RT 前向探针着色（Box Cubemap / L2 SH / Split-Sum IBL）**、**全屏深度金字塔光线步进（Hi-Z SSR）**、**半分辨率多射线屏幕空间间接光（SSGI + 双边降噪）**与 **跨帧持久化 Compute 探针体积（DDGI）**四大形态，移植到 Unity URP 时须严格遵守以下规范：

> **线性 HDR 通用红线**：本仓 WebGL2 参考实现末尾的 `acesLite()` 与 `pow(mapped, 1/2.2)` 仅用于直出浏览器默认帧缓冲；**移植到 Unity URP（Linear Color Space + HDR Camera + Post-Processing Tonemapping）时务必整段移除**，避免双重伽马压暗与色相偏移！

#### J1. 盒投影反射探针 & L2 球谐探针（`box-projected-cubemap` & `spherical-harmonics-gi`）
- **盒投影 CubeMap 与 URP Forward+ 兼容**：切勿手工复制 WebGL2 的 `uProbePos`/`uBoxMin`/`uBoxMax` 全局变量；在 Unity 6 URP 默认 **Forward+ (`_FORWARD_PLUS`)** 路径下，局部反射探针存入聚簇图集（Clustered Probe Atlas）而非 `unity_SpecCube0`——直接采样 `unity_SpecCube0` 会导致 Forward+ 局部盒投影全部失效！
  1. **通用推荐入口（兼容 Forward / Forward+ / 多探针混合 / RGBM 解码）**：在 Shader 声明 `#pragma multi_compile_fragment _ _REFLECTION_PROBE_BOX_PROJECTION`、`#pragma multi_compile_fragment _ _REFLECTION_PROBE_BLENDING`、`#pragma multi_compile _ _FORWARD_PLUS`，包含 `Lighting.hlsl` 并直接调用 **`GlossyEnvironmentReflection(reflDir, positionWS, perceptualRoughness, occlusion, normalizedScreenSpaceUV)`**；
  2. **手动自定义 CubeMap 采样（仅 Legacy Forward 或独立自定义探针）**：使用 `BoxProjectedCubemapDirection(R, posWS, ...)` + `PerceptualRoughnessToMipmapLevel(perceptualRoughness)` + **`DecodeHDREnvironment(encodedIrradiance, unity_SpecCube0_HDR)`**（移动端 RGBM/dLDR 严禁直读 `.rgb`！）；
  3. **防除零与盒外坍塌**：自研盒投影求交须保留带符号 `abs(R.i) < 1e-4 ? ±1e-4 : R.i` 保护，且 `dist <= 0` 时回退原始 `reflDir`。
- **L2 球谐探针 & Unity 6 APV 正确宏链路**：
  - 注意本仓 GLSL `evalSH9()` 采用 Y-Up 置换基且系数已预除 $\pi$（输出 $E/\pi$，直接乘 `albedo`）；Unity 引擎则已将标准系数预打包进 `unity_SHAr..C`；
  - **传统 Light Probes 专用**：`SampleSH(normalWS)`（**仅**读 `unity_SHAr..C`，**不会**经过 APV 或 Lightmap！）；
  - **Unity 6 Adaptive Probe Volumes (APV) + Lightmap 完整通路**：必须声明 `#pragma multi_compile _ PROBE_VOLUMES_L1 PROBE_VOLUMES_L2`，顶点侧使用 `DECLARE_LIGHTMAP_OR_SH` + `OUTPUT_SH4(positionWS, normalWS, viewDirWS, OUT.vertexSH, OUT.probeOcclusion)`，片元侧调用 **`SAMPLE_GI(IN.staticLightmapUV, IN.vertexSH, normalWS)`**（或 `EvaluateAdaptiveProbeVolume(...)`）自动获得 Virtual Offset 抗薄墙漏光与昼夜场景切换，并对输出执行 `max(sh, 0.0h)` 防 L2 振铃负值。

#### J2. Split-Sum PBR IBL & Fdez-Agüera 多散射能量补偿（`specular-ibl-splitsum`）
- **URP 多散射增强**：URP 默认 `EnvironmentBRDFSpecular` 为无 LUT 多项式拟合的单散射近似，在高粗糙拉丝金属（`roughness >= 0.4`）上明显发黑失能。移植本仓 `splitsum-ibl.frag.glsl` 的 **Fdez-Agüera (2019)** 公式到自定义 PBR Lit Shader：
  - 将 `128×128 RGHalf` Karis BRDF LUT 设为 `sRGB = false`、`WrapMode = Clamp`、`MipMap = false`、`FilterMode = Bilinear`，采样 UV 严格钳位在 `[0.005, 0.995]` 杜绝掠射黑环；若自行离线重烘 BRDF LUT，建议用 **Compute Shader**（`(id.xy + 0.5) / N`，512–1024 samples，规避 `UNITY_UV_STARTS_AT_TOP` 光栅 Y 翻转），且 IBL Smith 几何项必须用 $k_{\text{IBL}} = r^2 / 2$（区别于直接光的 $(r + 1)^2 / 8$）；
  - 复用同一张 LUT 的 `(scale, bias)` 计算 `FssEss`、`Ess = scale + bias`、`Ems = max(1 - Ess, 0)` 与 `Favg = F0 + (1 - F0) / 21.0`，仅增加 6 条 ALU 即可通过白炉能量守恒测试，并同步令漫反射 `kD = max(1 - (FssEss + FmsEms), 0) * (1 - metallic)`；
  - 采样 Unity 内置预过滤探针时使用 `PerceptualRoughnessToMipmapLevel(rough)`（而非演示中的线性 `rough * maxMip`）；
  - **CBUFFER 整型规范**：本仓原型 Shader 中的 `uniform int` 步数/开关在移植进 `UnityPerMaterial` 时，滑块数值（如 `uMaxSteps`/`uRayCount`）应声明为 `float`（循环内 `(int)round(...)` + `[loop]`），而视图诊断/模式切换开关改为 `#pragma shader_feature_local` 消除移动端动态分支发散。

#### J3. Hi-Z 屏幕空间反射（`screen-space-reflections`）
- **全平台坐标系与深度重建 3 条铁律（漏一条即全黑或上下倒挂！）**：
  1. **`ComputeViewSpacePosition` Z 轴符号对齐**：Unity `Common.hlsl` 的 `ComputeViewSpacePosition(uv, deviceDepth, UNITY_MATRIX_I_P)` 内部执行了 `positionVS.z = -positionVS.z` 返回 **`+Z` 朝前**，而 `TransformWorldToViewDir(normalWS, true)` 使用 `UNITY_MATRIX_V` 返回 **`-Z` 朝前**！重建后必须立即执行 **`viewPos.z = -viewPos.z;`** 与法线对齐，且 Android GLES3（`!UNITY_REVERSED_Z`）传给 `ComputeViewSpacePosition` 前须做 `deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)` 并用双分支跳过天空像素（Reversed-Z `<= 1e-5` / 非 Reversed-Z `>= 0.99995`）；
  2. **`UNITY_MATRIX_P` Y 轴翻转投影**：在 DX11/Metal/Vulkan 下 `_ProjectionParams.x == -1`，直接对 `mul(UNITY_MATRIX_P, float4(P, 1))` 做 `* 0.5 + 0.5` 会令屏幕射线上下倒挂！**必须调用 `float4 sp = ComputeScreenPos(mul(UNITY_MATRIX_P, float4(P, 1.0))); float2 uv = sp.xy / sp.w;`**（或传入未翻转的 `cameraData.GetProjectionMatrix()`）；
  3. **Hi-Z 线性正深度与保守奇尺寸降采样**：Level 0 用 `min(LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams), 65000.0)` 写入 `R16_SFloat`（防止 >65km 远裁剪面写入 `+Inf` 与原始 NDC FP16 条纹，且全平台统一用 **`min`** 而无需区分 Reversed-Z `max` / GLES3 `min`！）；非 2 的幂分辨率降采样须用 `LOAD_TEXTURE2D` / `PointClamp` 并在奇数宽/高时补采第 3 列/第 3 行保持保守性。
- **Unity 6 RenderGraph 编排 & Forward vs Deferred 架构分流**：
  - 在 `ScriptableRenderPass`（`RenderPassEvent.AfterRenderingOpaques`）声明 `ConfigureInput(ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal | ScriptableRenderPassInput.Color)`，从 `UniversalResourceData` 读取 **`resourceData.cameraOpaqueTexture`**（`ScriptableRenderPassInput.Color` 对应 `cameraOpaqueTexture`，**绝不可**在同一 RasterPass 中同时读写 `activeColorTexture`！），并用 `SafeNormalize(TransformWorldToViewDir(SampleSceneNormals(uv), true))` 防止天空/无 `DepthNormals` 物体触发 `normalize(0) = NaN`；
  - **Deferred vs Forward+ 合成位置**：URP Deferred 可在 Resolve 前直接读取 `_GBuffer0/1/2`（Albedo / Metallic / Normal+Smoothness）做精确替换；URP Forward/Forward+ 下 `_CameraNormalsTexture.a` 默认无粗糙度且 `_CameraOpaqueTexture` 已含 `SampleSH + SpecCube`，应将 SSR 结果经 `SetGlobalTextureAfterPass` 暴露为 `_SSRTexture` 并在自定义 Lit Shader 的 `GlobalIllumination()` 内替换 Specular IBL，避免双重叠加；
  - **5 级 Hi-Z 循环绑定**：严禁循环内调用 `material.SetTexture`；每级 `AddRasterRenderPass` 独立传 `passData(src, dst)` 并在 `SetRenderFunc` 内用 `ctx.renderGraphPool.GetTempMaterialPropertyBlock()` 绑定（或直接用单 Pass Compute SPD 写入 `RWTexture2D` Mip 链）；移动端务必 `0.5×` 半分辨率追踪且 `maxSteps <= 24`。

#### J4. 半分辨率 SSGI & 跨帧持久化 DDGI Compute（`screen-space-gi` & `lumen-ddgi-rtgi`）
- **SSGI 能量防爆、天空防护与 RenderGraph 双边降噪**：
  - **坐标系与天空邻域防护**：同 J3 执行 `viewPos.z = -viewPos.z` + `ComputeScreenPos` 投影；在 7-tap 联合双边降噪与 4-tap 双边上采样中**必须跳过天空邻域像素**并使用 `SafeNormalize`，防止剪影边缘出现 `NaN` 黑框；
  - **防二次反弹能量爆炸与 Forward 接入**：URP Forward 下读取 `_CameraOpaqueTexture` 时须乘衰减系数（`<= 0.5`）并钳制峰值 `min(rad, 7.5)`，经 `SetGlobalTextureAfterPass` 暴露 `_SSGITexture` 在自定义 Lit 中替代/调制 `SAMPLE_GI`；
  - **H/V 双边降噪防覆盖**：同一双边滤波材质在 Horizontal / Vertical 两趟 `AddRasterRenderPass` 间必须用 **`ctx.renderGraphPool.GetTempMaterialPropertyBlock()`**（或拆分两个 ShaderLab Pass）传入 `_TexelStep`，严禁循环中调用 `material.SetVector`；
  - **时域降噪与 APV 兜底**：商业项目结合 `ScriptableRenderPassInput.Motion` 做 90% EMA + 3×3 Variance Clipping 可压低至 `2 rays × 6 steps`，并用 Contact AO 调制 `SAMPLE_GI` / APV 作为视野盲区回退。
- **DDGI Compute Shader 编排（对接 `core/ddgi-probe-update.compute.hlsl.txt`）**：
  - **必须拆分为独立 `AddComputePass` 插入 UAV→UAV 屏障**：按序分别调度 `TraceProbes` → `CSUpdateProbeIrradiance` → `CSCopyIrradianceBorders` 与 `CSUpdateProbeDistance` → `CSCopyDistanceBorders`（绝不可把 Update 和 CopyBorders 塞进同一个 ComputePass，也不可在单 Kernel 中混用双 UAV！）；
  - **格式与首帧冷启动**：原地读写图集使用 **`GraphicsFormat.R16G16B16A16_SFloat`**（规避 `B10G11R11_UFloatPack32` 在 DX11/Metal/Vulkan 上不支持 Typed UAV Load 的报错，或改用 SRV prev → UAV curr Ping-Pong），外部持久化 `RTHandle` 经 `renderGraph.ImportTexture` 导入并标记 **`builder.AllowPassCulling(false)`**；**第 0 帧或瞬移重置时必须将 `_Hysteresis = 0.0`** 防止全零距离图触发 ~100 帧误遮挡全黑；
  - **切比雪夫防漏光顺序**：运行时采样先对可见性与背向权重执行 `max(m2 - m1*m1, 1e-4)`（**严禁 `abs`**）与 `crushThreshold = 0.2` 压零，**随后**再乘以三线性权重，并施加法线 + 视角联合偏置（`worldPos + N * normalBias + V * viewBias`）；采样输出为 $E / \pi$，直接乘 `albedo`。

---

### 模式 K：天空、物理大气散射与体积云移植指南（URP 14 & Unity 6 RenderGraph）

天空与体积云在 Unity URP 中涵盖 **Skybox 后绘 Early-Z 着色器（梯度天空 / 单次散射 / 多层视差云穹）**、**三级微型大气 LUT 管线（Hillaire 2020）**、**半分辨率 3D 体积云光线步进与天空双边上采样** 以及 **4×4 Checkerboard 时域重投影 + 256² 动态云影 Compute 管线** 四类形态：

> **全篇通用红线（精度与色彩空间）**：
> 1. 星球球壳求交（`R_EARTH = 6360 km`，`R_EARTH² ≈ 4×10⁷`）与光学深度步进必须全程用 **`float`**，严禁 `half`（FP16 上限 65504 直接溢出 `NaN`！）；
> 2. 移植至 Unity URP Linear HDR 管线时，**务必移除**本仓 WebGL2 Shader 末尾的 `acesLite()` 与 `pow(..., 1/2.2)`，将物理辐射度直接输出至 HDR 帧缓冲交由 URP Post-Processing ACES Tonemapping 统一处理；
> 3. 原型中 `uniform int` 开关与步数移入 `UnityPerMaterial` 时，数值步数改声明 `float`（`(int)round(...)` + `[loop]`），诊断/功能开关改为 `#pragma shader_feature_local`。

#### K1. Skybox 后绘 Early-Z 与 Reversed-Z 远平面铁律（`procedural-gradient-sky` / `rayleigh-mie-sky` / `billboard-parallax-clouds`）
- **Unity Skybox 标准写法（推荐）**：创建自定义 Skybox Shader（`Tags { "RenderPipeline"="UniversalPipeline" "Queue"="Background" "RenderType"="Background" "PreviewType"="Skybox" }`、`Cull Off`、`ZWrite Off`、`ZTest LEqual`），URP 内置 `DrawSkyboxPass` 会自动在全部 Opaque 物体之后绘制立方体天空盒并吃满硬件 Early-Z（同时无缝支持 Reflection Probe 自动烘焙！）；顶点直接把 `IN.positionOS.xyz` 传给片元作为 `rayDir` 即可，免去求逆矩阵！
- **若改用全屏三角形渲染天空（RenderGraph `AddRasterRenderPass`）**：
  1. 远平面裁剪深度**绝不可**照抄 WebGL2 的 `0.99999`！必须写：
     ```hlsl
     #if defined(UNITY_REVERSED_Z)
         OUT.positionCS = float4(posNDC.xy, 0.0, 1.0); // Reversed-Z 远平面 = 0.0!
     #else
         OUT.positionCS = float4(posNDC.xy, 1.0, 1.0); // Android GLES3 远平面 = 1.0!
     #endif
     ```
     搭配 `ZTest LEqual`、`ZWrite Off`，确保山脉与前景物体 100% 硬件 Early-Z 剔除天空片元；
  2. 全屏光栅还原 `rayDir` 时**切勿**直接调用 `ComputeWorldSpacePosition(uv, UNITY_RAW_FAR_CLIP_VALUE, UNITY_MATRIX_I_VP)`（直接渲染到 Backbuffer 时 `UNITY_MATRIX_I_VP` 未翻转会导致天空倒挂，且无限远平面相机触发除以 0 `NaN`！）；正确做法是由 C# 传入显式 `_InvGpuVP = (GL.GetGPUProjectionMatrix(cameraData.GetProjectionMatrix(), true) * cameraData.GetViewMatrix()).inverse`，片元用 `GetFullScreenTriangleTexCoord` + 有限中间深度 `0.5` 重建：`ComputeWorldSpacePosition(uv, 0.5, _InvGpuVP) - _WorldSpaceCameraPos`。

#### K2. Hillaire (EGSR 2020) 三级大气 LUT 管线编排（`hillaire-atmosphere-lut`）
- **缓存与脏标记策略（严禁每帧重烘 Transmittance 与 Multi-Scattering！）**：
  - `TransmittanceLUT`（`256×64 R16G16B16A16_SFloat`）与 `MultiScatteringLUT`（`32×32 R16G16B16A16_SFloat`）仅依赖大气成分（Rayleigh/Mie/Ozone 缩放与星球半径），与相机及太阳位置无关！用外部持久化 `RTHandle` 持有并在 `Dispose()` 释放，**仅在参数变更或首帧时**调度 `AddRasterRenderPass`（设 `builder.AllowPassCulling(false)`）重烘一次；
  - `SkyViewLUT`（`192×108 R16G16B16A16_SFloat`）每帧调度 1 个极轻量 `AddRasterRenderPass` 更新（`< 0.1 ms`），`TextureDesc` 设 `wrapMode = TextureWrapMode.Repeat`、`useMipMap = false`（注意 Unity 6 `TextureDesc` 仅有单一 `wrapMode`，无 `wrapModeU/V`！代码已将 `v` 钳制在 `[0.5/108, 1-0.5/108]` 安全规避垂直渗色，亦可用外部 `RenderTexture` 设 `wrapModeU=Repeat, wrapModeV=Clamp`），经 `builder.SetGlobalTextureAfterPass(skyViewHandle, _SkyViewLutId)` 暴露给 Skybox、地形、水体与体积云，并始终用 **`SAMPLE_TEXTURE2D_LOD(..., 0)`** 消除经度 `0/2π` 接缝导数尖峰；
  - **三张 LUT 全屏 Pass 必须使用 `GetFullScreenTriangleTexCoord` (`Blit.hlsl`)** 规避 `UNITY_UV_STARTS_AT_TOP` 上下倒挂！
- **非线性映射、极点防护与高空飞行扩展**：严格保留 Hillaire 非线性地平线加密纬度映射（高空飞行项目应将 `v = 0.5` 对齐至星球真实地平俯角 $-\arccos(R_e / r_0)$ 并传入动态海拔 `uCameraAltKm`），`atan2(dir.x, dir.z)` 须防正午天顶 `(0, 0)` `NaN`，且**严禁**将太阳圆盘画进 `192×108` LUT——务必在全分辨率 Skybox Pass 用解析圆盘乘 `TransmittanceLUT` 独立叠加；
- **大世界空气透视扩展**：商业开放世界可额外追加一张 `32×32×32` 视锥空间 `AerialPerspectiveLUT`（`Texture3D` / `2D Array`）每帧由 Compute 填充，供全部 Opaque/Transparent 物体仅以 1 次三线性采样获取远山空气透视（替代本 Demo 地形中的 4 步解析积分）。

#### K3. 多层曲壳视差云穹（`billboard-parallax-clouds`）
- **移动端 60fps 落地要点**：
  - 使用球壳求交（`R_EARTH + altKm`，差平方写成 `(r0 - rShell)*(r0 + rShell)` 防 FP32 有效位抵消）而非 `rd.xz / rd.y` 平面投影，彻底规避地平线无限拉伸与 Mipmap Cache Thrash；
  - 256² 云噪声与 128² 天气图导入设 `sRGB = false`、`WrapMode = Repeat`、`MipMaps = true`；在动态循环/分支内改用 `SAMPLE_TEXTURE2D_LOD(..., 0)` 避免 HLSL `X4014` 隐式梯度编译报错；
  - 若与 Hillaire LUT（模式 K2）组合使用，直接将 `evalBackdropSky()` 替换为 `_SkyViewLut` 单次采样，即可用 **0 额外云端 RT** 实现 60fps 物理多散射天空 + 流动积云/卷云双层云海！

#### K4. 半分辨率 3D 体积云与 4×4 Checkerboard 时域重投影（`volumetric-raymarched-clouds` & `realtime-volumetric-sky-pipeline`）
- **3D 纹理、零 CopyColor 合成与 Reversed-Z 保守早退（`volumetric-raymarched-clouds`）**：
  - `Texture3D`（32³ 或 128³ Perlin-Worley）设 `wrapMode = TextureWrapMode.Repeat`、`filterMode = FilterMode.Bilinear`、`sRGB = false`；动态步进循环内必须用 **`SAMPLE_TEXTURE3D_LOD(..., 0)`** 与 **`SAMPLE_TEXTURE2D_LOD(..., 0)`**，射线重建同 K1 用 `_InvGpuVP` + 深度 `0.5`；
  - **零 CopyColor 预乘透明合成（MSAA & `OpaqueDownsampling` 友好！）**：在 `RenderPassEvent.AfterRenderingSkybox` 仅声明 `ConfigureInput(ScriptableRenderPassInput.Depth)`（**切勿**开启 `ScriptableRenderPassInput.Color` / `cameraOpaqueTexture`，避免触发 15~25 MB/帧抓屏及 `2x Bilinear` 模糊整屏不透明物体！），半分辨率追踪后直接在全分辨率对 `resourceData.activeColorTexture` 开启硬件预乘混合 **`Blend One SrcAlpha, Zero One`**（`ZWrite Off`）：不透明地形输出 `(0,0,0,1)`（保留原像素），天空像素输出 `(cloudInscatter, cloudTrans)` 自动与真实 URP/Hillaire Skybox 无缝混合！
  - **跨平台保守 2×2 深度早退（翻转比较 + 翻转 `max/min`！）**：
    ```hlsl
    // 用 GATHER_RED_TEXTURE2D 读取对应 4 个全分辨率子像素深度
    #if UNITY_REVERSED_Z
        bool allOpaque = (min(min(d.x, d.y), min(d.z, d.w)) > 1e-5); // 天空=0.0，须用 min!
    #else
        bool allOpaque = (max(max(d.x, d.y), max(d.z, d.w)) < 0.99995); // 天空=1.0，须用 max!
    #endif
    ```
    若山峰需穿过低云层，改用 `LinearEyeDepth(rawDepth, _ZBufferParams)` 截断光线步进终点 `tMax = min(tEnd, sceneEyeMeters * 0.001)`；
- **4×4 Checkerboard 时域重投影与云影耦合（对接 `core/volumetric-cloud-reproject.compute.hlsl.txt`）**：
  - 在 Unity 6 RenderGraph 中拆分为 **4 个独立 `AddComputePass`**（自动插入 UAV→SRV 屏障）：`CSDownsampleHalfResDepth (保守半分辨率深度)` → `CSRaymarchQuarterRes (1/16 像素)` → `CSReprojectVolumetricClouds` → `CSBakeVolumetricCloudShadowMap (256² R16_SFloat)`；
  - Compute 顶部必须 `#include "Packages/com.unity.render-pipelines.core/ShaderLibrary/Common.hlsl"` 确保 `UNITY_REVERSED_Z` / `UNITY_UV_STARTS_AT_TOP` 生效；`_PrevSceneDepth` 必须用 **`sampler_PointClamp`**（绝不可双线性过滤硬件深度！）；
  - 历史云缓冲与半分辨率深度均采用**两张外部持久化 `RTHandle` 每帧 Ping-Pong（SRV 读旧帧 → UAV 写新帧）**，经 `renderGraph.ImportTexture` 导入且标记 `builder.AllowPassCulling(false)`；首帧或切镜传 `_IsFirstFrame = 1`；
  - `_InvGpuViewProj` 与 `_PrevGpuViewProj` 统一由 `GL.GetGPUProjectionMatrix(proj, true)` 构建；将云底空间烘焙的 `_CloudShadowMap` 经 `SetGlobalTextureAfterPass` 注入地形、草海与 Froxel 体积雾，形成完整全天候光影闭环。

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
