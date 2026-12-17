# 屏幕空间阴影步进体积雾 (Raymarched Volumetric Fog)

> 林间遗迹提供远、中、近三个机位。中景默认沿小径看向石拱，远景观察松林层次，近景检查柱边雾光。切换机位后可继续右键飞行，再次点击机位可归位。有雾／无雾仅改变雾的贡献，保留相同的机位与光照，切换时仍会执行雾效管线。

## 1. 核心原理与定位

解析高度雾无法感知建筑和山体的遮挡，因此阳光辉光会穿透实心拱门。屏幕空间步进体积雾（Raymarching）将雾效移入后处理阶段：

1. 通过场景深度图与逆观察投影矩阵重建当前像素对应的世界坐标 `worldPos`（天空像素则沿视线前进至 `uMaxFogDistance`）。
2. 将射线切分为 `N` 段（用 Interleaved Gradient Noise 随机抖动起点，将生硬条带转化为易降噪的高频颗粒）。
3. 每一步采样主光 `ShadowMap` 判断当前空气点是否被阳光照亮，叠加 **Henyey-Greenstein 各向异性相位函数** 与 **Beer-Lambert 能量守恒积分**，最终合成真实的丁达尔光柱（God Rays）。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `ShadowDepthPass` | `ShadowDepth (D24)` | `LEqual / Write On / ColorMask 0` | 生成覆盖峡谷/建筑的正交主光深度图 |
| 2 | `OpaqueSceneCapture` | `SceneColor (RGBA16F) + SceneDepth (D24)` | `LEqual / Write On` | 渲染天空（不写深度，保持远平面 `1.0`）与不透明场景 |
| 3 | `VolumetricRaymarchPass` | `MainColor` | `Depth Off / Opaque` | 全屏步进采样 `SceneDepth + ShadowDepth`，合成体积光与场景色 |

---

## 3. 关键数学与伪代码

```glsl
// 1. Henyey-Greenstein 各向异性相位函数（g ∈ [0, 0.9] 控制前向丁达尔光束集中度）
float phaseHG(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
    return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

// 2. 沿视线步进 + Frostbite 能量守恒单步解析积分（改变步数不会导致亮度漂移）
float jitter = ign(gl_FragCoord.xy);
float stepLen = marchDist / float(steps);
vec3 accumScattering = vec3(0.0);
float transmittance = 1.0;

for (int i = 0; i < steps; ++i) {
    float t = (float(i) + jitter) * stepLen;
    vec3 p = uCameraPos + rayDir * t;

    float density = evalHeightAndNoiseDensity(p);
    float shadowVis = sampleShadowMap(p);
    vec3 stepScatter = (uFogColor * uAmbientScatter + uSunScatterColor * (hg * uSunIntensity * shadowVis)) * density;

    float sigma = max(density * uExtinctionScale, 1e-5);
    float stepTrans = exp(-sigma * stepLen);
    accumScattering += transmittance * ((stepScatter - stepScatter * stepTrans) / sigma);
    transmittance *= stepTrans;
    if (transmittance < 0.01) break;
}

vec3 finalLinear = sceneLinear * transmittance + accumScattering;
```

### 关键参数默认基准范围
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uStepCount` | 每像素步进次数（低/中/高档） | `16 / 32 / 64` | `8 ~ 64` |
| `uFogDensity` | 基准海拔处的散射密度 | `0.011` | `0.008 ~ 0.12` |
| `uAnisotropyG` | Henyey-Greenstein 相位系数 `g` | `0.62` | `0.0 ~ 0.88` |
| `uSunIntensity` | 阳光体积散射增益 | `1.1` | `0.5 ~ 6.0` |
| `uMaxFogDistance` | 最大步进距离上限（米） | `68.0` | `30 ~ 120` |

---

## 4. 移动端与后端边界

- **为什么移动端标记为 `avoid`**：全分辨率下 32~64 步的循环意味着每帧数千万次随机纹理采样（ShadowMap Cache Thrashing），且 `malioc` 静态分析会呈现极高的 ALU/Texture 周期与寄存器压力。
- **工程折中优化**：实战中几乎不会在全分辨率裸跑 64 步——通常降到 **半分辨率或 1/4 分辨率 RT** 步进，再配合 **深度感知双边模糊（Bilateral Upsampling）+ 时域 TAA 帧间抖动累积**，或直接升级到 `fog/froxel-volumetric-fog`。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`reversed_z_depth_reconstruction`**：在 Unity URP（DX/Metal/Vulkan）中，屏幕深度为 Reversed-Z（近 `1` 远 `0`），天空像素的原始深度是 **`0.0`** 而不是 OpenGL 的 `1.0`！请使用 `ComputeWorldSpacePosition(uv, rawDepth, UNITY_MATRIX_I_VP)`，并用 `#if defined(UNITY_REVERSED_Z) rawDepth <= 1e-5 #else rawDepth >= 0.99995 #endif` 判断天空。
2. **`reversed_z_depth_comparison`**：步进采样 `_MainLightShadowmapTexture` 时同样要按 `UNITY_REVERSED_Z` 翻转遮挡判定，并注意利用 `TransformWorldToShadowCoord(samplePos)` 正确跨 CSM 级联采样。
3. **`urp_render_graph_depth_copy`**：在 Unity 6 URP `RenderGraph` 中通过 `ScriptableRendererFeature` 添加全屏 Pass 时，需调用 `ConfigureInput(ScriptableRenderPassInput.Depth)` 并从 `UniversalResourceData.cameraDepthTexture` 读取深度，避免直接绑定正在写入的深度缓冲触发同步 Stall。
4. **`half_res_bilateral_upsample_halos`**：若移植时降为半分辨率步进，直接双线性放大回全屏会在近景柱子/山脊边缘产生明显亮边光晕，必须按全分辨率深度差做双边权重过滤。
5. **`raymarch_jitter_banding`**：关闭 IGN 抖动或在低步数无 TAA 时，光柱会出现明显分层横纹；在静态画面中可叠加空间模糊，动态画面中推荐逐帧旋转 Blue Noise 配合 TAA。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 光柱出现肉眼可见的横条切片（Banding） | 步数过低且未开启 IGN 起点抖动 | 调高 `uStepCount` 或确保开启 `uUseJitter` |
| 光柱噪点像沙粒一样闪烁 | 步数少 + 强随机抖动，缺少时域降噪 | 提高采样档位，或在引擎管线接入 TAA / 双边滤波 |
| 建筑背后一片死黑、没有雾气层次 | `uAmbientScatter` 过低 | 适度提高环境散射（`0.28~0.45`）保证阴影区仍有柔和蓝灰大气感 |
