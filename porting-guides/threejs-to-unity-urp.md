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
4. 多 Pass Shader 中，**所有 Pass 必须通过共享 `HLSLINCLUDE` 保持完全一致的 `UnityPerMaterial` CBUFFER 布局**；切忌用 `UsePass "Universal Render Pipeline/Lit/ShadowCaster"`，否则会因 CBUFFER 布局不匹配直接破坏 SRP Batcher！应内联一份共享 `HLSLINCLUDE` 的 `ShadowCaster` Pass。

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
    bool isSky = (rawDepth <= 1e-5);
#else
    bool isSky = (rawDepth >= 0.99995);
#endif

// 自动兼容 DX/Metal/Vulkan Reversed-Z 与 OpenGL/GLES
float3 worldPos = ComputeWorldSpacePosition(uv, rawDepth, UNITY_MATRIX_I_VP);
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
- **URP 14（Compatibility Mode）**：继承 `ScriptableRendererFeature` + `ScriptableRenderPass`，用 `RenderingUtils.ReAllocateIfNeeded` 分配 `RTHandle` / `RenderTexture(dimension = Tex3D, enableRandomWrite = true)`，在 `Execute` 中用 `CommandBuffer.DispatchCompute` 与 `Blitter.BlitCameraTexture` 编排。

---

### 模式 D：风格化 NPR 专项移植模板（描边 / 深度边缘光 / 屏幕折痕 / Kuwahara）

#### D1. 背面外扩描边 + 蒙皮平滑法线（`npr/inverted-hull-outline`）
- **平滑法线管线**：用 `AssetPostprocessor` 离线焊接同位顶点法线，转入各顶点的 **切线空间（TBN）** 编码进 `VertexColor` 或 `UV7`。顶点着色器在蒙皮之后通过 `TransformTangentToWorld(smoothNormalTS, half3x3(tangentWS, bitangentWS, normalWS))` 还原世界平滑法线，再变换至视空间外扩（彻底免疫 `0.01` 缩放）。
- **Pass 编排**：在 Shader 内增加 `Tags { "LightMode" = "Outline" }` + `Cull Front` 的第二个 Pass，通过 URP Renderer 的 `RenderObjects` Feature（`Event = AfterRenderingOpaques`）统一触发，且**两个 Pass 共享 `HLSLINCLUDE` `UnityPerMaterial` CBUFFER** 保住 SRP Batcher。

#### D2. 二次元屏幕深度偏移等宽边缘光（`npr/anime-character-npr`）
- 引入 `DeclareDepthTexture.hlsl`，使用 `GetNormalizedScreenSpaceUV(input.positionCS)` 获取规范屏幕 UV；
- **关键防上下翻转修正**：DX/Metal/Vulkan 离屏渲染时 `_ProjectionParams.x == -1`，必须翻转法线 Y 偏移：
  ```hlsl
  float2 offsetDir = normalize(normalVS.xy + 1e-5);
  offsetDir.y *= _ProjectionParams.x;
  float2 sampleUv = saturate(screenUv + offsetDir * (_RimPixelWidth * distScale / _ScreenParams.xy));
  float selfEyeZ = LinearEyeDepth(input.positionCS.z, _ZBufferParams);
  float nearEyeZ = LinearEyeDepth(SampleSceneDepth(sampleUv), _ZBufferParams);
  ```
- **防深度读写冲突**：确保主深度已完成（`DepthPrepass` 模式或把角色边缘光延后至 `CopyDepthPass` 之后），切忌读写同一正在绑定的深度附件。

#### D3. 屏幕空间深度/法线折痕描边（`npr/screen-space-outline`）
- 在 `ScriptableRenderPass` 构造函数声明 `ConfigureInput(ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal)`；
- 在片元引入 `DeclareDepthTexture.hlsl` 与 `DeclareNormalsTexture.hlsl`，直接调用 `SampleSceneNormals(uv)`（返回**世界空间**单位法线，与 `GetWorldSpaceNormalizeViewDir(posWS)` 求 `N·V` 做掠射角防地面误检）。

#### D4. 各向异性 Kuwahara 油画后处理（`npr/kuwahara-painterly`）
- 使用 Unity 6 RenderGraph 两个 `AddRasterRenderPass`（Pass 1 `StructureTensor` 输出 `R8G8B8A8_UNorm` 临时纹理 → Pass 2 `AnisotropicKuwahara`）；
- HLSL 中必须显式标注 **`[loop]`** 阻止编译器展开大半径双循环导致编译崩溃与寄存器溢出；面向移动平台请降半分辨率或缩减为 4 扇区。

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
