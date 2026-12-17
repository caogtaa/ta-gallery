# 解析指数高度雾 (Analytical Height Fog)

> 林间遗迹提供远、中、近三个机位。中景默认沿小径看向石拱，远景观察松林层次，近景检查柱边雾光。切换机位后可继续右键飞行，再次点击机位可归位。有雾／无雾仅改变雾的贡献，保留相同的机位与光照，切换时仍会执行雾效管线。

## 1. 核心原理与定位

当大气雾密度按海拔呈指数分布 $\rho(y) = d_0 \cdot e^{-b(y - y_0)}$ 时，沿任意倾斜视线从相机 $C$ 到目标表面 $P$（距离 $L$、垂直高度差 $\Delta y = P_y - C_y$）的光学厚度积分存在**精确闭式解**，无需任何 Raymarching 循环。

这一经典方案（Crytek / Unreal `ExponentialHeightFog` 同源公式）以几乎等同于距离雾的极低代价，提供了极具立体感的峡谷/远山空间层次，是移动与跨端开放世界性价比最高的雾效标准件。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SkyBackdropPass` | `MainColor` | `Depth Off` | 绘制天空与地平线渐变 |
| 2 | `ForwardHeightFogPass` | `MainColor + Depth` | `LEqual / Write On / Opaque` | 前向光照内联解析高度雾积分（零额外 RT 与带宽） |

> 注：在延迟渲染管线或不想修改全部材质 Shader 时，也可将该公式搬到 1 次全屏后处理 Pass（读取 `DepthTexture` 重建 `worldPos`），但移动端需权衡开启 Depth Copy 的额外带宽，且半透明物体仍需单独前向内联。

---

## 3. 关键数学与伪代码

设基准高度 `y_0 = uFogBaseHeight`，基准密度 `d_0 = uFogDensity`，高度衰减率 `b = uHeightFalloff`：

$$\tau = d_0 \cdot e^{-b(C_y - y_0)} \cdot L \cdot \frac{1 - e^{-b \cdot \Delta y}}{b \cdot \Delta y}, \qquad \text{fogFactor} = \min\!\left(1 - e^{-\tau},\; u\text{MaxOpacity}\right)$$

```glsl
vec3 viewVec = worldPos - cameraPos;
float dist = length(viewVec);
float deltaY = viewVec.y;

// 1. 夹取指数参数，防止高空/深渊视角触发 FP32/FP16 exp() 溢出产生 NaN/Inf！
float camHeightTerm = clamp(-uHeightFalloff * (cameraPos.y - uFogBaseHeight), -40.0, 20.0);
float densityAtCam = uFogDensity * exp(camHeightTerm);

// 2. 计算 (1 - exp(-x)) / x，在水平视线 |x| < 1e-4 时使用泰勒展开防 0/0 奇点！
float x = clamp(uHeightFalloff * deltaY, -40.0, 40.0);
float heightIntegralFactor = (abs(x) > 1e-4)
    ? ((1.0 - exp(-x)) / x)
    : (1.0 - 0.5 * x + (x * x) / 6.0);

float opticalDepth = max(densityAtCam * dist * heightIntegralFactor, 0.0);
float fogFactor = min(1.0 - exp(-opticalDepth), uMaxOpacity);
```

### 关键参数默认基准范围
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uFogDensity` | 基准面 `y_0` 处的密度系数 | `0.02` | `0.01 ~ 0.18` |
| `uFogBaseHeight` | 雾层基准海拔 `y_0`（米） | `-1.5` | `-5.0 ~ +8.0` |
| `uHeightFalloff` | 垂直高度衰减斜率 `b`（越大雾越贴地） | `0.32` | `0.05 ~ 1.0` |
| `uMaxOpacity` | 最大遮蔽上限（保留远山剪影层次） | `0.94` | `0.5 ~ 1.0` |
| `uSunInscatter` | 太阳方向前向散射辉光强度 | `0.65` | `0.0 ~ 1.2` |

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：完全兼容，无需深度纹理与浮点 RT。
- **精度红线**：`deltaY`、`x = uHeightFalloff * deltaY` 与 `exp()` 必须使用 **`highp`（HLSL `float`）**。在移动 GPU `mediump`（FP16 最大值仅 `65504`）下，`exp(12.0)` 就极易溢出变为 `Inf`，从而让整个地平线黑屏或爆白块！
- **TBDR 表现**：前向内联方案完全不增加 RenderTarget 带宽；实测 Mali-G78 最长路径仅增加约数个 ALU 周期。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`height_fog_horizon_singularity_nan`（头号坑！）**：当射线接近水平（`deltaY ≈ 0`）时，直接写 `(1.0 - exp(-x)) / x` 会触发 `0 / 0 = NaN`（在屏幕上表现为一条贯穿地平线的黑线或闪烁噪点）。**必须**在 `abs(x) <= 1e-4` 时退回泰勒展开 `1.0 - 0.5 * x + x * x / 6.0`！
2. **`exp_overflow_clamping`**：当玩家飞到高空或掉下深渊时，`-b * (camY - y0)` 可能超过 FP16/FP32 `exp` 安全区，务必对两个 `exp` 的指数入参做 `clamp(..., -40.0, 20.0)`。
3. **`forward_shader_injection_consistency`**：同距离雾，建议在 Unity URP 中封装成统一 `.hlsl` 函数库供 Opaque / Transparent / Water 共同调用；若是后处理版本，别忘了用 `UNITY_REVERSED_Z` 安全重建世界坐标。
4. **`linear_vs_srgb_fog_blend`**：确保散射混合在线性空间完成，移植到 Unity Linear 项目时删除原型末尾的 `pow(..., 1/2.2)`。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 地平线附近出现水平黑色断线/闪烁像素 | 水平视线 `deltaY ≈ 0` 触发除零 `NaN` | 检查泰勒展开阈值分支 `abs(x) > 1e-4` |
| 相机升高后整屏瞬间爆白或全黑 | `exp(-b * (camY - y0))` 在 `mediump` 溢出 | 强制 `float` 并对指数项做 `clamp` |
| 太阳高光透过实心拱门/山体直接照亮雾气 | 解析高度雾未采样阴影图，属算法本质取舍 | 若需真实丁达尔光柱，升级至 `fog/raymarched-volumetric-fog` 或 `fog/froxel-volumetric-fog` |
