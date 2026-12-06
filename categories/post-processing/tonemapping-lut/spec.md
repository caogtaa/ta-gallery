# 色彩调整与色调映射 (Color Adjustment, Tonemapping & LUT)

> **Unity 平台移植指引**：HDR 色调映射与 3D LUT 建议直接复用 Unity URP 内置 `Tonemapping` / `ColorLookup`（合入 `ColorGradingLut` + `UberPost`）；风格化色彩滤镜子类（Bleach Bypass、Lens Filter、White Balance、Technicolor、Contrast/Saturation/Hue）收录自 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)**，**移植到 Unity 时可直接参考原工程 `ColorAdjustment/*` 实现**（或将其逻辑预烘焙进 3D LUT 零额外运行时开销）。

## 1. 核心原理与定位

真实物理光照与发光材质的线性辐射度（Linear HDR）常高达 `5.0 ~ 20.0+`（例如 `post-stage` 中的橙/青/品红霓虹灯管亮度为 `12.0`）。若不经色调映射直接截断输出到显示器 `[0, 1]`，超高亮度通道会率先饱和撞墙，引发刺眼的**色相突变与硬色块**。

本条目在同一 HDR 测试场内提供业界 **5 种核心映射曲线 + 16³ 3D 调色 LUT** 的即时横向对比：
- **None (Linear Clip)**：直接截断，直观暴露高光死白与边缘生硬断层；
- **Reinhard (`c / (1 + c)`)**：极简低成本，但高光区整体发灰、对比度偏软；
- **ACES Filmic**：影视与游戏十余年标配，对比度扎实，但注意观察左侧**橙色霓虹管会明显偏黄（著名 ACES 橙转黄偏移）**；
- **AgX（Blender 4 / UE5 新趋势）**：在进入 S 曲线前先经内缩矩阵（Inset Matrix）统一向无彩色衰减，**高饱和橙/品红/青霓虹在高亮度下依然保持纯正色相自然过渡至白芯**；
- **Khronos PBR Neutral**：专为电商/产品展示/精准材质校准设计，中低亮度近乎无失真还原固有色。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | 格式 | 说明 |
| :--- | :--- | :--- | :---: | :--- |
| 1 | `HdrScenePass` | `SceneColorHDR` | `RGBA16F` / `R11G11B10F` | 线性无界光照与高强度自发光渲染 |
| 2 | `UberTonemapLutPass` | `Backbuffer (LDR sRGB)` | `RGBA8` | 曝光调节 → Tonemapping 曲线 → 3D LUT 查表 → sRGB 编码 |

---

## 3. 关键数学与伪代码

```glsl
// 1. 曝光补偿（EV 档位：每 +1 EV 亮度翻倍）
vec3 hdr = texture(uSceneColor, vUv).rgb * exp2(uExposureEV);

// 2. AgX 简洁拟合（Troy Sobotka / Benjamín E. 6阶多项式拟合）
vec3 agxTonemap(vec3 val) {
    const mat3 agxInset = mat3(
        0.84247906, 0.04232824, 0.04237565,
        0.07843360, 0.87846864, 0.07843360,
        0.07922375, 0.07916613, 0.87914297
    );
    val = agxInset * max(val, vec3(1e-6));
    val = clamp((log2(val) - (-12.47393)) / (4.026069 - (-12.47393)), 0.0, 1.0);
    // 6阶 S 曲线对比度拟合 + Outset 还原矩阵 -> 输出 [0, 1] sRGB 编码值
    ...
}

// 3. 16x16x16 3D LUT（256x16 2D Strip 查表，严格半纹素钳位防相邻 Blue 切片串色！）
vec3 sampleLutStrip(sampler2D lutTex, vec3 srgbCol, float lutSize) {
    float maxIdx = lutSize - 1.0;
    float blueSlice = clamp(srgbCol.b, 0.0, 1.0) * maxIdx;
    float s0 = floor(blueSlice);
    float s1 = min(s0 + 1.0, maxIdx);
    float u0 = (s0 + clamp(srgbCol.r, 0.0, 1.0) * (maxIdx / lutSize) + 0.5 / lutSize) / lutSize;
    float u1 = (s1 + clamp(srgbCol.r, 0.0, 1.0) * (maxIdx / lutSize) + 0.5 / lutSize) / lutSize;
    float v  = (clamp(srgbCol.g, 0.0, 1.0) * maxIdx + 0.5) / lutSize;
    return mix(texture(lutTex, vec2(u0, v)).rgb, texture(lutTex, vec2(u1, v)).rgb, fract(blueSlice));
}
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uTonemapMode` | `0=None, 1=Reinhard, 2=ACES, 3=AgX, 4=PBR Neutral` | `3` (`AgX`) | `0..4` |
| `uColorAdjMode` | `0=Standard, 1=BleachBypass, 2=LensFilter, 3=WhiteBalance, 4=Technicolor, 5=Sepia` | `0` | `0..5` |
| `uExposureEV` | 曝光档位（EV） | `0.0` | `-2.5 ~ +2.5` |
| `uLutStrength` | 3D LUT 调色混合强度 | `0.85` | `0.0 ~ 1.0` |
| `uContrast / uSaturation / uHueShift` | 对比度 / 饱和度 / 色相旋转 | `1.0 / 1.0 / 0.0` | 连续可调 |

---

## 4. 移动端与后端边界

- **Uber-Post 合批红线**：绝对不要把 Exposure、Tonemapping、LUT、Vignette 拆成多个全屏 Pass！移动端每多一次全屏 RT 读写就要多花 `~16 MB/帧` 显存带宽；应全部合入最终 Uber-Post Pass。
- **URP 烘焙内部 LUT 架构**：Unity URP 实战中采用“**1 次低成本 32³ Internal LUT 预烘焙 Pass**”（仅渲染 `1024×32` 极小纹理，将曝光、白平衡、曲线、ACES/Neutral 与外部 User LUT 全部烘焙进同一张 Log 编码 3D LUT），Uber-Post 阶段每全屏像素只需 **1 次 LUT 查表** 即可完成全部调色与色调映射！

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`hdr_vs_ldr_lut_domain_order`**：普通 sRGB `[0, 1]` 3D LUT 必须放在 Tonemapping **之后**；若想在 Tonemapping 前对 HDR 直接做 Log-space 调色，必须用 `LinearToLogC` 编码输入，否则所有 `> 1.0` 的高亮都会被截死。
2. **`lut_half_texel_clamp_bleeding`**：用 2D Strip 模拟 3D LUT 时，若 `u` 坐标未按 `(0.5 .. size-0.5)/size` 内缩，在 `r = 1.0` 处硬件 `LinearFilter` 会把下一个 Blue 切片的 `r = 0.0` 混进来，导致屏幕高饱和红边突然爆出青/黑杂色！
3. **`aces_vs_agx_orange_hue_skew`**：美术如果反馈“火焰/橙色技能特效发黄刺眼、肤色过饱和发橘”，优先尝试从 ACES 切换至 AgX 或给 ACES 增加红橙色相回拉微调。
4. **`double_gamma_encoding_in_urp`**：Unity URP 输出至 sRGB Backbuffer 时硬件自动做 Linear→sRGB 转换；注意本原型中 **AgX 多项式直接输出 sRGB 空间值**，若移植进 URP Linear 输出目标，必须先做 `SRGBToLinear` 还原再交由硬件 sRGB 写入！

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 左侧橙色霓虹管在 ACES 下变成刺眼亮黄 | ACES RRT 矩阵固有的高亮度红橙偏黄特性 | 切换至 **AgX**（`uTonemapMode = 3`）对比纯正橙白过渡 |
| 调色后鲜红色物体边缘出现青/黑色杂点 | 2D Strip LUT 切片边界未做半纹素内缩导致跨片插值 | 检查 `u` 坐标 `(0.5 / N .. (N-0.5) / N)` 内缩公式 |
| 画面整体发灰对比度极弱 | 使用了简单 Reinhard 曲线且未拉暗部 | 切至 ACES Filmic 或 AgX，配合轻量电影 LUT |
