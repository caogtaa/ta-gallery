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
// Stage 1: Blocker Search（必须读取原始深度值，不能用硬件 PCF 比较采样器！）
float blockerSum = 0.0;
int blockerCount = 0;
for (int i = 0; i < blockerTaps; ++i) {
    vec2 uv = shadowCoord.xy + vogelDiskSample(i, blockerTaps, rot) * searchRadiusUv;
    float d = texture(uShadowMap, uv).r;
    if (d < compareDepth) {
        blockerSum += d;
        blockerCount++;
    }
}
if (blockerCount == 0) return 1.0; // Early-Out：全亮区跳过第二轮采样

// Stage 2: 正交平行光相似三角形半影估算
float avgBlockerDepth = blockerSum / float(blockerCount);
float distWorld = max(receiverDepth - avgBlockerDepth, 0.0) * uFrustumDepthSpan;
float penumbraUv = clamp((distWorld * uLightSize) / uFrustumWorldSize, minFilterUv, maxFilterUv);

// Stage 3: 变半径旋转 PCF（相对 Stage 1 错开 PI/2 相位防止纹路共振）
float lit = 0.0;
for (int i = 0; i < pcfTaps; ++i) {
    vec2 uv = shadowCoord.xy + vogelDiskSample(i, pcfTaps, rot + 1.5707963) * penumbraUv;
    lit += (compareDepth <= texture(uShadowMap, uv).r) ? 1.0 : 0.0;
}
return lit / float(pcfTaps);
```

### 关键参数默认基准范围（独立于 `demo.ts`）

| 参数名 | 物理/数学含义 | 推荐默认值 | 典型调节范围 |
| :--- | :--- | :--- | :--- |
| `uLightSize` | 无量纲等效面光源角尺寸系数 | `0.20` | `0.04 ~ 0.40` |
| `uNormalBias` | 沿外法线偏移量（单位：阴影纹素） | `1.50`（URP 已有 Caster Bias 时降至 `0.2~0.6`） | `0.0 ~ 4.0` |
| `uDepthBias` | 深度斜坡基准偏移（`[0,1]` 深度空间） | `0.0022` | `0.0 ~ 0.015` |
| `uBlockerSamples` / `uPcfSamples` | Stage 1 / Stage 3 Vogel Disk 采样数 | `16` / `24` | `8..24` / `12..32` |
| `minFilterUv` / `maxFilterUv` | 最小/最大滤波半径（代码中常量） | `0.85 * texelSize` / `0.052` | 按场景视锥尺度微调 |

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
4. **`shadow_bias_handedness`**：大滤波半径采样远处纹素时，斜坡上容易出现 **Self-Shadowing Halo**，需要适度提高 `uNormalBias` 或按采样偏移量动态附加微弱接收平面坡度补偿。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 大面积半影呈现明显颗粒噪点 | `uLightSize` 过大而 `pcfTaps` 偏少 | 提高画质档位采样数，或在项目中结合 TAA / Blue Noise |
| 接触边缘发虚、失去接触硬化 | 最小滤波半径（代码默认 `0.85 * texelSize`）或 `uNormalBias` 过大 | 缩小最小滤波半径系数，降低法线偏移（注意 Unity URP 是否存在双重 Bias） |
| 半影外缘被一圈生硬边界截断 | `searchRadiusUv` 小于最大半影半径，导致边缘找不到 Blocker 提前 Early-Out | 保证 Blocker 搜索半径与 `uLightSize` 同步放大 |
