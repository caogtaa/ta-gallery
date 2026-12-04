# 百分比接近软阴影 (PCSS)

## 1. 核心原理与定位

固定半径 PCF 的根本缺陷在于“无论物体离地面多近还是多远，阴影边缘的模糊程度完全一致”。PCSS（Fernando 2005）通过三阶段算法模拟真实面光源的半影几何规律：

1. **Blocker Search**：在接收点周围搜索比当前深度更靠近光源的遮挡物，求平均遮挡深度 `avgBlockerDepth`；若找不到任何遮挡物，直接 Early-Out 返回全亮。
2. **Penumbra Estimation**：利用相似三角形（正交平行光下深度差线性正比于世界距离），根据 `receiverDepth - avgBlockerDepth` 计算当前像素应使用的滤波半径。
3. **Variable-Radius PCF**：按估算出的半影半径执行旋转 Vogel Disk 过滤，实现 **接触处锐利、远离处柔和** 的自然效果。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Cull | Blend / ColorMask | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `ShadowDepthPass` | `ShadowDepth (D24)` | `LEqual / Write On / Back` | `ColorMask 0` | 与标准 ShadowMap 完全一致的正交深度 Pass |
| 2 | `PcssLitReceivePass` | `MainColor + Depth` | `LEqual / Write On / Back` | `Opaque` | 片元执行 Blocker Search + Penumbra 估算 + 变半径 PCF |

---

## 3. 关键数学与伪代码

对于**正交平行光**（深度值 `z ∈ [0, 1]` 与光空间距离严格线性相关，跨度为 `uFrustumDepthSpan = far - near`）：

```glsl
// 0. 接收平面深度梯度 dz/duv —— PCSS 的必备前置，必须在任何 Early-Out 之前求导！
vec3 dx = dFdx(shadowCoord);
vec3 dy = dFdy(shadowCoord);
float det = dx.x * dy.y - dx.y * dy.x;
vec2 dzduv = clamp(vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det,
                   -maxGrad, maxGrad);

// 搜索半径与最大滤波半径同源：由「最大遮挡距离 × 光源尺寸」推导
float maxFilterUv = clamp(uMaxBlockerDistance * uLightSize / uFrustumWorldSize,
                          4.0 * uShadowTexelSize, MAX_FILTER_UV_CAP);

// Stage 1: Blocker Search（必须读取原始深度值，不能用硬件 PCF 比较采样器！）
float blockerSum = 0.0;
int blockerCount = 0;
for (int i = 0; i < blockerTaps; ++i) {
    vec2 offset = vogelDiskSample(i, blockerTaps, rot) * maxFilterUv; // search == maxFilter
    vec2 uv = shadowCoord.xy + offset;
    float d = texture(uShadowMap, uv).r;
    // 与接收平面在该采样点的深度比较，否则斜坡会把自身上坡侧当成 Blocker
    if (d < compareDepth + dot(offset, dzduv)) {
        blockerSum += d;
        blockerCount++;
    }
}
if (blockerCount == 0) return 1.0; // Early-Out：全亮区跳过第二轮采样

// Stage 2: 正交平行光相似三角形半影估算
float avgBlockerDepth = blockerSum / float(blockerCount);
float distWorld = max(shadowCoord.z - avgBlockerDepth, 0.0) * uFrustumDepthSpan;
float penumbraUv = clamp((distWorld * uLightSize) / uFrustumWorldSize, minFilterUv, maxFilterUv);

// Stage 3: 变半径旋转 PCF（相对 Stage 1 错开 PI/2 相位防止纹路共振）
float lit = 0.0;
for (int i = 0; i < pcfTaps; ++i) {
    vec2 offset = vogelDiskSample(i, pcfTaps, rot + 1.5707963) * penumbraUv;
    vec2 uv = shadowCoord.xy + offset;
    lit += (compareDepth + dot(offset, dzduv) <= texture(uShadowMap, uv).r) ? 1.0 : 0.0;
}
return lit / float(pcfTaps);
```

### 关键参数默认基准范围（独立于 `demo.ts`）

| 参数名 | 物理/数学含义 | 推荐默认值 | 典型调节范围 |
| :--- | :--- | :--- | :--- |
| `uLightSize` | 无量纲等效面光源角尺寸系数 | `0.20` | `0.04 ~ 0.40` |
| `uMaxBlockerDistance` | 场景内接收点到遮挡物的最大沿光距离（world） | `6.0` | 按场景最高投射体 `h / sin(仰角)` 估算 |
| `uNormalBias` | 沿外法线偏移量（单位：阴影纹素） | `1.50`（URP 已有 Caster Bias 时降至 `0.2~0.6`） | `0.0 ~ 4.0` |
| `uDepthBias` | 深度斜坡基准偏移（`[0,1]` 深度空间） | `0.0022` | `0.0 ~ 0.015` |
| `uBlockerSamples` / `uPcfSamples` | Stage 1 / Stage 3 Vogel Disk 采样数 | `16` / `24` | `8..24` / `12..32` |
| `minFilterUv` | 最小滤波半径（代码中常量） | `1.5 * texelSize` | **不得小于 1 texel**（NEAREST 采样下会退化为单点采样） |
| `maxFilterUv` | 最大滤波半径 = Blocker 搜索半径 | `clamp(uMaxBlockerDistance * uLightSize / frustumWorld, 4 texel, 0.085)` | 上限 `0.085` 防止 24-tap 大核退化为纯噪点 |

> **两个必须同时成立的约束**：
> 1. `searchRadius >= filterRadius`：否则半影外缘的像素在 Blocker Search 阶段找不到遮挡物而提前
>    Early-Out，半影会被一圈生硬边界截断。本实现把两者绑定为同一个 `maxFilterUv`，从构造上排除该瑕疵。
> 2. `minFilterUv >= 1 texel`：深度图是 `NEAREST` 采样，亚纹素半径会让所有采样点落进同一纹素，
>    "接触硬化"退化成锯齿硬边而不是锐利边缘。
>
> **搜索半径的固有权衡（平行光 PCSS 无法回避）**：平行光没有透视深度可用来按像素缩放搜索半径，
> 只能取「场景最大遮挡距离 × 光源尺寸」。搜索半径越大，半影越完整但**接触处会被远处遮挡物拉高
> `avgBlockerDepth` 而变软**；越小则接触越锐利、但高遮挡物的半影会被截断。`uMaxBlockerDistance`
> 就是这个权衡的显式旋钮：按场景最高投射体设置即可，不要为了锐利接触而调小。

---

## 4. 移动端与后端边界

- **为什么移动端默认标记为 `avoid`**：
  - Blocker Search 半径与大面积半影采样跨度远大于 3×3 邻域，在 Mali / Adreno 的小容量 L1 Texture Cache 上会造成严重的 **Cache Thrashing**。
  - Warp/Wavefront 内只要有少量像素进入阴影区，整组线程就无法享受 Early-Out，分支发散严重。
- **精度要求**：`blockerSum`、`avgBlockerDepth` 与 `receiverDepth` 必须使用 `highp`（FP32），否则差值量化会让半影出现明显断层带。
- **实用优化手段（若在旗舰机强行落地）**：使用屏幕空间 Blue Noise + TAA 帧间累积将每帧采样压至 `8 + 8 taps`，或改用半分辨率屏幕空间阴影遮罩（Screen Space Shadow Mask）再做双边滤波上采样。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`shadow_depth_raw_vs_compare_sampler`（头号大坑！）**：Unity URP 默认对 `_MainLightShadowmapTexture` 绑定的是硬件比较采样器 `sampler_LinearClampCompare`（`SAMPLE_TEXTURE2D_SHADOW` 只返回 0/1 比较结果，无法拿到原始深度！）。移植 PCSS 时必须显式声明普通点采样器 `SAMPLER(sampler_PointClamp)` 并用 `SAMPLE_TEXTURE2D(_MainLightShadowmapTexture, sampler_PointClamp, uv).r` 读取原始深度做 Blocker Search！
2. **`reversed_z_depth_comparison`**：在 `UNITY_REVERSED_Z` 下，更靠近光源的遮挡物深度值 **更大**（`d > compareDepth`），并且遮挡距离为 `avgBlockerDepth - receiverDepth`！若直接照搬 OpenGL 减法符号会导致半影完全失效或反向。
3. **`screen_space_dither_banding`**：Blocker Search 与 PCF 两轮采样如果共用同一个旋转角 `rot`，容易在半影过渡带产生共振纹路；建议给第二轮叠加一个固定相位偏移或更换蓝噪声通道。
4. **`receiver_plane_depth_bias`（PCSS 的生死线）**：Blocker Search 半径动辄数十纹素，远超任何静态 Bias 的覆盖能力。若每个采样点都拿**中心点深度**去比，斜坡/台阶/柱子/曲面这类「自身也是投射体」的受光面会把上坡侧读成 Blocker：Early-Out 失效、`avgBlockerDepth` 被自身污染、Stage 3 再自遮挡一次，最终整片受光面变暗并带噪点。必须用 `dFdx/dFdy(shadowCoord)` 解出 `dz/duv` 并逐采样点补偿，且导数必须在任何 Early-Out 之前求值。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 大面积半影呈现明显颗粒噪点 | `uLightSize` 过大而 `pcfTaps` 偏少 | 提高画质档位采样数，或在项目中结合 TAA / Blue Noise |
| 接触边缘呈阶梯锯齿而非锐利 | 最小滤波半径 < 1 texel，NEAREST 采样退化为单点采样 | 保持 `minFilterUv >= 1.5 * texelSize`；注意 `uNormalBias` 过大也会让接触发虚 |
| 半影外缘被一圈生硬边界截断 | Blocker 搜索半径小于最大半影半径，边缘找不到 Blocker 提前 Early-Out | 搜索半径必须 `>=` 最大滤波半径（本实现已绑定为同一 `maxFilterUv`） |
| 斜坡/台阶/柱子受光面整体发暗带噪点 | 缺少接收平面深度梯度，接收面自身被当成 Blocker | 补上 `receiver_plane_depth_bias`；靠调大 `uNormalBias` 无法解决 |
