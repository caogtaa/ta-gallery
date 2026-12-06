# 水上/水下无缝过渡与斯涅尔之窗 (Underwater & Waterline Split)

在仅支持“水上俯视”的水体方案中，一旦相机潜入水面或半浸在波浪上，就会瞬间穿帮：画面要么彻底变黑/消失，要么水下完全没有体积散射雾与焦散，更没有镜头被波浪劈成上下两半的半浸水线。本条目参考 **Scrawk/Ceto (`UnderWater` / `OceanMask`)** 与现代 **Crest / Unity HDRP Water** 架构，完整打通**水上 → 半浸水线剖面 → 深潜仰视**闭环。

---

## 1. 3-Pass 水上/水下闭环渲染管线

```
[Pass 1] 不透明场景预渲染 -> opaqueRT (Linear RGBA8 + Hardware Depth)
              ↓
[Pass 2] 双面水面网格渲染 -> waterRT (RGBA8, A=1.0 标记水上正面, A=0.5 标记水下底面)
    ├── gl_FrontFacing  : 正常水上折射 + Beer-Lambert + 焦散 + 菲涅尔反射
    └── !gl_FrontFacing : 水下仰视底面 -> 48.6° 斯涅尔之窗色散折射 + 全内反射 (TIR)
              ↓
[Pass 3] 全屏水线与水下后处理合成 (underwater-post.frag.glsl)
    ├── 反推每个像素在相机近裁剪面 (ndcZ = -1) 的世界坐标 P_near
    ├── 用与水面顶点完全同源的波高函数求 signedH = P_near.y - waveHeight(P_near.xz)
    ├── signedH < 0  : 水下区域 -> 显示底面斯涅尔之窗 或 叠加水下焦散 + Beer-Lambert 雾 + 丁达尔光束
    ├── signedH >= 0 : 水上区域 -> 显示水上正面水体 或 干燥天空/建筑
    └── |signedH| < w: 绘制紧贴动态波浪曲线的弯月面折射带 (Waterline Meniscus)
```

---

## 2. 两大决定真实感的物理现象

### 2.1 近裁剪面逐像素水线切割（Waterline Meniscus Split）
普通水下效果只判断“相机中心点 `camPos.y < waterY`”，导致相机跨过水面时整屏瞬间闪切为水下雾，毫无过渡感。
在 [underwater-post.frag.glsl](./core/underwater-post.frag.glsl) 中，我们对每个屏幕像素反推其落在**相机近裁剪面（`ndcZ = -1`）上的真实世界点 `P_near`**，并与动态波浪高度求差 `signedH`：
- 上半屏高于波面时保持晴朗天空与水面正面；
- 下半屏低于波面时立即启用水下光学摇曳、深度重建投影焦散与体积散射雾；
- 在 `signedH ≈ 0` 的交界带渲染一道折射暗边 + 青碧高光的**液面弯月面（Meniscus）**，随波浪起伏实时划过镜头！

### 2.2 斯涅尔之窗与全内反射（Snell's Window & Total Internal Reflection）
当光线从光密介质（水 $n_1 \approx 1.333$）射向光疏介质（空气 $n_2 = 1.0$）时，遵循斯涅尔定律 $\sin\theta_t = \frac{n_1}{n_2}\sin\theta_i$。在 [water-surface.frag.glsl](./core/water-surface.frag.glsl) 的 `!gl_FrontFacing` 分支中：
- **临界角 $\theta_c = \arcsin(1 / 1.333) \approx 48.6^\circ$ 以内（`sin2ThetaT < 1`）**：整个 180° 空中半球与太阳被压缩进头顶一个明亮晃动的圆形亮窗（**Snell's Window**），我们在临界边缘附加微小 RGB 折射率色散（`eta ± 0.018`）与精确非偏振菲涅尔系数；
- **临界角 $48.6^\circ$ 以外（`sin2ThetaT >= 1`）**：发生 **100% 全内反射（TIR）**，水面底面变成一面深青色流动水银镜，反射水下深渊与晃动的焦散微光。

在实验室中直接**向下拖拽轨道相机潜入水面以下**（或拉高「水位高度偏移」滑块让水面漫过镜头）即可从水上俯视无缝滑过弯月面水线并仰视斯涅尔之窗，也可在分屏模式下与其他水体方案 1:1 对齐对比水下渲染差异。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`water_underwater_near_plane_meniscus_sync`**：近裁剪面弯月面计算所用的波高函数**必须与水面顶点着色器 100% 同源**！若开放大洋改用 FFT 位移图，不能再用解析正弦波，而应在 Pass 3 对齐采样同一张低频 FFT 位移图（或在相机近裁剪面放置一条极窄的动态水线 Mask 网格渲染到 `R8` 掩码图，即 Crest/HDRP 的 `Waterline Skirt` 方案）。
2. **`water_snells_window_critical_angle_tir`**：GLSL/HLSL 的 `refract(I, N, eta)` 在发生全内反射（`1 - eta^2*(1 - (N·I)^2) < 0`）时会直接返回 **`vec3(0.0)`**！严禁对 `refract()` 返回值直接做 `normalize()`，否则会在 `48.6°` 以外产生全屏 `NaN` 黑斑；必须先用 `sin2ThetaT < 1.0` 分支显式切换至全内反射分支。
3. **`water_reversed_z_depth_linearization`**：在 Unity URP（DX12/Metal/Vulkan 默认 Reversed-Z）中，近裁剪面 NDC 深度为 `UNITY_NEAR_CLIP_VALUE`（`1.0` 而非 WebGL2 的 `-1.0`！），反推 `nearWorldPos` 务必传入 `UNITY_NEAR_CLIP_VALUE`，线性化深度务必使用 `LinearEyeDepth(rawDepth, _ZBufferParams)`。
4. **移动端按需开关**：务必在 C# `ScriptableRendererFeature` 中判断 `camera.position.y > maxWaterY + 1.5f` 时直接跳过 Pass 2（水面底面掩码）与 Pass 3（全屏水下后处理），确保陆地/高空场景 **0 额外带宽开销**。

---

## 参考工程

- **Unity Built-in 水下掩码与后处理参考**：[Scrawk / Ceto](https://github.com/Scrawk/Ceto)
- **现代 Unity URP / HDRP 水下闭环标杆**：[Wave Harmonic / Crest Ocean System](https://github.com/wave-harmonic/crest)
