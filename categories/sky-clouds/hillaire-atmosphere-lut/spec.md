# 多散射物理大气 LUT 与空气透视 (Hillaire EGSR 2020)

## 1. 算法突破：从 4D 巨型表到 3 张 0.3 MB 微型 LUT

早期 Bruneton (2008) 物理多散射大气需要占用数十 MB 显存的 4D 预计算纹理且参数难以实时调整。**Sébastien Hillaire（Epic Games, EGSR 2020 *A Scalable and Production Ready Sky and Atmosphere Rendering Technique*）** 彻底重构了管线，用 3 张总计仅 **0.30 MB** 的 2D LUT 实现了实时多散射与任意海拔飞行：

1. **Transmittance LUT (`256×64 RGBA16F`, 参数变更时重烘)**：
   存储任意高度 $r$ 与天顶角 $\cos\theta$ 到达大气顶层的光学透射率 $T(r, \mu)$，替代所有昂贵的嵌套太阳步进循环。
2. **Multiple-Scattering LUT (`32×32 RGBA16F`, 参数变更时重烘)**：
   假设高阶散射近似各向同性，在每个 $(r, \mu_s)$ 处沿 64 方向球面斐波那契积分二阶入散射 $L_{2\text{nd}}$ 与多散射传递因子 $f_{\text{ms}}$，再用**等比级数解析求和无限次散射**：
   $$\Psi_{\text{ms}}(r, \mu_s) = \frac{L_{2\text{nd}}}{1 - f_{\text{ms}}}$$
   将 $\sigma_s \cdot \Psi_{\text{ms}}$ 叠加到单次散射项，立刻消除日落背阳面地平线的漆黑失能，并自动带入地表反照率二次反弹！
3. **Sky-View LUT (`192×108 RGBA16F`, 每帧更新 `< 0.1 ms`)**：
   采用**非线性地平线加密纬度映射**（`v = 0.5 + 0.5 * sign(lat) * sqrt(|lat| / (π/2))`），将 50% 纵向纹素密集分配在 $\pm 22.5^\circ$ 地平线晚霞过渡带内，仅用 `192×108` 分辨率就能在 4K 屏上输出毫无色带的电影级日落！
4. **远山空气透视（Aerial Perspective）**：
   商业项目中还可追加一张 `32×32×32` Camera-Volume Froxel LUT 存储场景空间透射率与入散射（本 WebGL2 Demo 直接在地形/湖面着色器执行 4 步 `Transmittance + MultiScatter` LUT 解析积分，精准呈现 3 层远山在 2.5 km / 11 km / 20 km 的蓝金层次推移）。

## 2. 两大必避工程坑点

- **太阳圆盘必须与 Sky-View LUT 分离（`sky_hillaire_sun_disk_separate_from_lut`）**：`192×108` 纹理每个像素横跨约 $1.8^\circ$，而太阳视角仅 $0.53^\circ$；若把太阳盘画进 Sky-View LUT 会瞬间糊成锯齿方块，必须在全分辨率天空 Pass 用解析圆盘 × `TransmittanceLUT` 单独叠加。
- **Sky-View LUT 水平环绕（`WrapS = Repeat`, `WrapT = Clamp`）**：经度 $\phi \in [0, 2\pi)$ 首尾相接必须开启 `RepeatWrapping`，否则背对相机接缝处会出现 1 像素竖线接缝！

## 3. Unity URP 移植要点
- 在 Unity 6 RenderGraph 中将 `TransmittanceLUT` 与 `MultiScatteringLUT` 设为持久化 `RTHandle`（仅参数变更时脏标记重绘，**严禁每帧重跑 64 方向球面积分**），每帧仅执行 1 个 `192×108` `AddRasterRenderPass` 更新 `SkyViewLUT` 并用 `SetGlobalTextureAfterPass` 暴露给 Skybox 与所有地表/水体 Shader。
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 K2。
