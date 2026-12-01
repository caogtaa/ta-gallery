# 赛璐璐卡通色阶光照 (Cel / Toon Ramp)

## 1. 核心原理与定位

写实 PBR 追求连续平滑的能量衰减，而卡通赛璐璐（Cel Shading）的核心恰恰是**主动压缩中间调、强化明暗交界线与色相冷暖对比**：

1. **多阶色带离散化**：对 `Half-Lambert`（或 `N·L`）使用可控羽化宽度的 `smoothstep`（或 1D Ramp 贴图）切分为 `2 / 3 / 4` 个明暗台阶，避免低模多边形在硬 `step()` 下出现锯齿闪烁。
2. **暗部色相冷偏移（Hue-Shifted Shadow）**：卡通暗部切忌直接把 Albedo 乘 `0.3`（会发灰发脏），而是将暗部向偏蓝紫的冷色相偏移，同时在明暗交界带加入微妙的高饱和度暖过渡（模拟皮肤/手绘颜料次表面感）。
3. **风格化切块高光 + 菲涅尔边缘光**：用锐利 `smoothstep` 切出块状 Blinn-Phong 高光，再叠加受光照方向调制的 Fresnel 边缘光，迅速拉开角色与背景层次。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SkyBackdropPass` | `MainColor` | `Depth Off` | 分段风格化天空 |
| 2 | `CelForwardPass` | `MainColor + Depth` | `LEqual / Write On / Opaque` | 场景与蒙皮角色单 Pass 卡通色阶着色 |

---

## 3. 关键数学与伪代码

```glsl
float ndl = dot(N, L);
// 2~4 阶可控羽化卡通色带（避免纯 step 引发的锯齿）
float halfL = ndl * 0.5 + 0.5;
float litBand = smoothstep(uShadowThreshold - uFeather, uShadowThreshold + uFeather, halfL);
// 可选中间过渡阶
float midBand = smoothstep(uShadowThreshold - 0.16 - uFeather, uShadowThreshold - 0.16 + uFeather, halfL);

// 暗部冷色偏移 + 亮部暖阳光 + 明暗交界饱和度微提亮
vec3 shadowCol = albedo * uShadowTint;
vec3 midCol    = albedo * mix(uShadowTint, vec3(1.0), 0.52);
vec3 litCol    = albedo * uSunColor;
vec3 diffuse   = mix(shadowCol, mix(midCol, litCol, litBand), midBand);

// 风格化硬边高光 & 受光方向调制的 Fresnel 边缘光
vec3 H = normalize(L + V);
float spec = smoothstep(1.0 - uSpecSize, 1.0 - uSpecSize + 0.025, max(dot(N, H), 0.0));
float rim  = smoothstep(1.0 - uRimWidth, 1.0 - uRimWidth + 0.08, pow(1.0 - max(dot(N, V), 0.0), uRimPower));
rim *= smoothstep(-0.2, 0.4, ndl); // 仅在受光侧点亮边缘光
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uBandCount` | 色阶档位（2 / 3 阶） | `3` | `2 ~ 4` |
| `uShadowThreshold` | 明暗交界阈值（Half-Lambert） | `0.52` | `0.25 ~ 0.75` |
| `uFeather` | 交界线羽化柔度（越小越硬） | `0.035` | `0.005 ~ 0.18` |
| `uSpecSize` | 块状高光面积 | `0.06` | `0.01 ~ 0.2` |
| `uRimIntensity` | Fresnel 边缘光强度 | `0.55` | `0.0 ~ 1.2` |

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：100% 原生支持，片元逻辑全部可在 `mediump`（HLSL `half`）下无损运行。
- **Ramp LUT 扩展**：实际二次元项目中常将上述 `smoothstep` 替换为 1 张 `256×N` 的 **2D Ramp LUT**（不同行对应皮肤、布料、金属、头发），仅多 1 次极小纹理采样即可赋予美术完全自由的渐变色相控制权。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`half_lambert_shadow_terminator_aliasing`**：若羽化宽度 `uFeather` 设为 `0.0`（纯 `step`），在低模或移动相机下明暗交界线会出现严重锯齿闪烁；可用 `max(uFeather, fwidth(halfL) * 1.5)` 做屏幕空间自适应抗锯齿。
2. **`fresnel_rim_flat_surface_blowout`**：在平坦表面（如木箱侧面、角色平面胸甲）以掠射角观察时，传统 `pow(1 - N·V, p)` 会把整块平面刷成一大片亮白。若角色需要锐利等宽的二次元边缘光，应升级至 `npr/anime-character-npr` 的深度偏移边缘光。
3. **`linear_vs_srgb_ramp_lut_sampling`**：若改用 Ramp 贴图，务必确认采样 `WrapMode = Clamp`（防 `0.0` 与 `1.0` 处循环串色！）并在 Linear 空间下与 Albedo 相乘。
4. **`srp_batcher_cbuffer`**：全部标量/颜色参数收入 `CBUFFER_START(UnityPerMaterial)`；Unity URP 下可结合 `GetMainLight(shadowCoord)` 将实时阴影衰减与 `halfL` 取 `min` 融合。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 明暗交界线呈锯齿状跳动 | `uFeather` 过小且无 `fwidth` 保护 | 将 `uFeather` 调至 `0.02~0.05` 或叠加 `fwidth` 抗锯齿 |
| 角色阴影区发灰发脏像泥巴 | 暗部直接乘以低灰度系数未偏冷色相 | 调整 `uShadowTint` 向偏蓝/紫冷色偏移并提高一点暗部明度 |
| 平面木箱或角色平面边缘泛白过大 | Fresnel 依赖法线夹角而非屏幕几何轮廓 | 对比 `npr/anime-character-npr`（屏幕深度偏移边缘光） |
