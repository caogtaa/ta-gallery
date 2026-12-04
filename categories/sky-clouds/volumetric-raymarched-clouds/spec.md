# 体积云光线步进与银边散射 (Schneider / Nubis Volumetric Clouds)

## 1. 算法架构：Horizon Zero Dawn (SIGGRAPH 2015 / 2017) 核心配方

真实积云的迷人之处在于**蓬松的花椰菜状边缘（Cauliflower Billows）**、**向阳银边（Silver Lining）**以及**虽然极厚却依然柔和透亮的蓝灰云底**。Andrew Schneider（Guerrilla Games）与 Magnus Wrenninge（Pixar, *Oz: The Great and Powerful*）确立了现代实时体积云的标准公式：

### 1.1 3D Perlin-Worley 形状与高频侵蚀
- **基础形状（`32³` 3D 纹理 `R/G` 通道）**：用无缝周期 3D Perlin FBM 与反向 3D Worley 泡状噪声重映射合成，奠定宏大蓬松的云团主轮廓，并按 2D 天气图（Coverage + Cloud Type）调制垂直高度包络与顺风切变（Wind Shear）；
- **高频侵蚀（`B` 通道）**：仅在进入云体内部且计算主密度时以 `2.85×` 频率做细节侵蚀（向日阴影锥步进时跳过侵蚀以省 50% 3D 纹理带宽！）。

### 1.2 为什么单散射云底漆黑如墨？—— Oz 4-八度多散射与糖霜效应
真实水滴的单次反照率接近 `1.0`，光线在厚云内弹射数十次才逸出。若只用单次 Beer's Law $e^{-\tau}$，厚云底部立刻黑成死块。Wrenninge (2013) 的 **多八度多散射近似** 用仅 4 次纯 ALU 循环完美模拟无限次内部散射：

$$L_{\text{ms}}(\tau, \theta) = \sum_{n=0}^{3} c^n \, e^{-a^n \tau} \, P(\theta, b^n g), \qquad a \approx 0.48,\ c \approx 0.52,\ b \approx 0.55$$

再叠加 Schneider 的 **Beer-Powder（糖霜效应）** $1 - 0.62\,e^{-3.8\,\rho \Delta s}$，让背阳翻卷的云泡褶皱呈现标志性的油画立体暗边。在本 Demo 中切换 **「启用 Oz 4-八度多散射」** 开关即可瞬间对比黑云底 vs 通透云底！

### 1.3 半分辨率步进 + 保守深度早退 + 天空双边上采样
1. **自适应粗细步长**：空域走 `1.85×` 大步，首次撞到云体回退半步并切入 `1.0×` 细步；透射率 $T < 0.018$ 立即早退；
2. **保守 2×2 深度早退**：半分辨率下检测对应 4 个全分辨率子像素深度，仅当 4 格全为不透明地形才跳过，确保山脊与前景石拱轮廓零空洞；
3. **对齐中心 4-tap 天空感知上采样**：全分辨率合成时拒绝非天空邻域半分辨率纹素，彻底消除半分辨率体积云在锯齿山峰边缘的白边光晕（`sky_cloud_halfres_silhouette_halo`）。

## 2. Unity URP 移植要点
- **Texture3D 与精度**：Unity Shader 中 `Texture3D` 须设置 `wrapMode = TextureWrapMode.Repeat` 且 `sRGB = false`；GLES3/Vulkan 下 `sampler3D` 声明 `highp` 避免大坐标漂移；
- **4×4 Checkerboard 升级**：若目标 60fps 旗舰手游或 4K PC，请结合下一条目 `realtime-volumetric-sky-pipeline` 的 16 帧 Checkerboard 时域重投影将每帧追踪像素再砍 93.75%！
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 K4。
