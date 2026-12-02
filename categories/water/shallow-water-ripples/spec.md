# 浅水波 PDE 实时交互涟漪 (Interactive 2D Shallow-Water Wave Equation)

## 1. 离散波动方程与物理反弹原理

在 [wave-pde.frag.glsl](./core/wave-pde.frag.glsl) 中，我们在 `256×256` 的双缓冲 `RGBA16F` 纹理中同时打包了当前步波高 `R = h(t)` 与上一步波高 `G = h(t - Δt)`，每固定步长直接显式积分经典的二维波动方程：
$$h_{i,j}^{n+1} = \Big(2 h_{i,j}^{n} - h_{i,j}^{n-1} + c_{\text{cfl}} \cdot (h_{i-1,j}^n + h_{i+1,j}^n + h_{i,j-1}^n + h_{i,j+1}^n - 4 h_{i,j}^n)\Big) \cdot \gamma$$

### 三项决定成败的物理边界处理
1. **CFL 数值稳定性红线（$c_{\text{cfl}} < 0.5$）**：二维 5 点显式拉普拉斯格式一旦 $c_{\text{cfl}} \ge 0.5$，任意微小扰动都会在 10 帧内呈指数级棋盘格爆炸成 `±Inf / NaN`！本实现硬钳制 `c2 <= 0.42` 并配合 **60 Hz 固定子步累加器**，保证 30 FPS 与 144 FPS 显示器波速完全一致且永不炸屏。
2. **Neumann 零通量障碍反射（$\partial h / \partial n = 0$）**：当某邻格落在石柱或岸坡内（`obs > 0.5`）时，将该方向邻格高度替换为当前格高度 `hCurr`，等效于刚性垂直墙面全反射——浮球尾浪与雨滴圆环会在石柱表面清晰弹回并发生绕射干涉！
3. **外边界海绵阻尼层（Sponge Absorbing Layer）**：在贴图外缘 `6.5%` 宽度内将阻尼系数平滑降至 `0.86`，彻底吸收传向开阔海面的外行波，避免贴图方框边界产生虚假回声。

---

## 2. 为什么必须使用 `RGBA16F` 而不能省成 `RGBA8`？

- 波动方程依赖二阶时间差分 $2h^n - h^{n-1}$ 与极小的空间曲率 $\nabla^2 h$；
- 在 8-bit 定点格式（精度 $1/255 \approx 0.0039$）下，波纹扩散 1~2 米后幅度迅速跌破量化台阶，**不仅会提前僵死消失，还会因为舍入误差向正负方向反复偏置产生“沸腾噪点”**；
- `256×256 RGBA16F` 双缓冲总共仅占 **1.0 MB** 显存，在现代移动 GPU（Adreno 6xx+ / Mali-G7x+ / Apple A12+）全部原生支持硬件半浮点渲染。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`water_wave_pde_cfl_explosion_fixed_dt`**：严禁把变长 `Time.deltaTime` 直接乘进 $c^2$！务必在 C# `ScriptableRendererFeature` 中维护 `accum += Time.deltaTime`，每达到 `1f / 60f` 推进 1 次 Ping-Pong（单帧封顶最多 3 步防止切后台卡顿暴冲）。
2. **`water_wave_pde_rgba16f_required`**：Unity 中务必申请 `GraphicsFormat.R16G16B16A16_SFloat`（或 `R16G16_SFloat` 双通道省一半带宽），并在 RenderGraph 中采用外部持久化双 `RTHandle` + `builder.AllowPassCulling(false)` + 多相机 `CameraType.Game && CameraRenderType.Base` 防护（详见移植手册模式 G2/I3）。
3. **`water_wave_pde_neumann_wall_reflection`**：全屏更新 Pass 必须用 `GetFullScreenTriangleTexCoord` 适配 `UNITY_UV_STARTS_AT_TOP`，防止 Ping-Pong 每一帧上下翻转产生 60 Hz 剧烈闪烁。
4. **`foliage_trail_rt_sliding_window_snap`**：大世界随主角平移窗口时，偏移 `prevUv = uv + (currCenter - prevCenter) / windowSize` 且用 `PointClamp` 采样，防止历史波纹因双线性插值在平移时瞬间糊掉。
