# Split-Sum PBR IBL 与多散射能量补偿 (Split-Sum Specular IBL + Multi-Scatter)

## 1. 算法直觉与物理原理

PBR 镜面环境光积分（Rendering Equation 镜面项）在半球上对所有入射方向积分：

$$L_o(\mathbf{v}) = \int_{\Omega} f_r(\mathbf{l}, \mathbf{v})\, L_i(\mathbf{l})\, (\mathbf{n} \cdot \mathbf{l})\, \mathrm{d}\mathbf{l}$$

直接蒙特卡洛积分每像素需要几十上百次 CubeMap 采样。Brian Karis（Epic Games, SIGGRAPH 2013 *Real Shading in Unreal Engine 4*）提出 **Split-Sum 近似**，把积分拆成两个可离线预计算部分的乘积：

$$L_o(\mathbf{v}) \approx \underbrace{\left(\frac{1}{N} \sum_{k=1}^{N} L_i(\mathbf{l}_k)\right)}_{\text{Pre-Filtered Env Map (按粗糙度存 Mip)}} \cdot \underbrace{\left(F_0 \cdot \text{scale}(N\cdot V, \alpha) + \text{bias}(N\cdot V, \alpha)\right)}_{\text{2D BRDF Integration LUT }(128\times 128\text{ RG16F})}$$

### 为什么单散射 Split-Sum 会让粗糙金属发黑？（Fdez-Agüera 2019 多散射补偿）

标准 GGX 微表面 BRDF 只计算光在微表面上弹射**一次**即离开的能量。当表面粗糙度较高（$\text{roughness} \in [0.4, 1.0]$）时，大量光线会在微谷之间发生二次/多次弹射，单散射模型直接把这部分能量丢弃——在白炉测试（均匀白光环境中放置 $F_0 = 1$ 的粗糙金属球）中，球体会严重发暗甚至损失超过 40% 能量。

Emmanuel Turquin 与 **Carlos Fdez-Agüera (JCGT 2019)** 证明，无需任何额外 LUT 或采样，只需直接复用 Karis BRDF LUT 中的 `(scale, bias)`：

```glsl
vec3  FssEss = F0 * envBRDF.x + envBRDF.y;      // 单散射定向反照率
float Ess    = envBRDF.x + envBRDF.y;           // 理想导体单散射反照率 E(NoV)
float Ems    = max(1.0 - Ess, 0.0);             // 丢失的多散射能量比例
vec3  Favg   = F0 + (1.0 - F0) / 21.0;          // Schlick 菲涅尔半球平均值
vec3  Fms    = FssEss * Favg / max(1.0 - Ems * Favg, vec3(1e-4));
vec3  specMS = prefilteredEnv * (FssEss + Fms * Ems);
```

在 `gi-gallery` 右侧的三颗拉丝金球（`roughness = 0.12, 0.44, 0.78`）上，切换 **Multi-Scatter ON/OFF** 或开启 **多散射增量诊断视图**，可以直观看到粗糙金球瞬间恢复饱满的金属明度与色饱和度，且严格满足能量守恒。

## 2. 本实现管线拆解（零外部二进制资源）

1. **启动期一次性积分 Pass 1（`core/brdf-lut.frag.glsl`）**：使用 Hammersley 低差异准蒙特卡洛序列（在线演示 64 samples，离线烘焙建议 512–1024 samples）与 IBL 专用 Smith 几何项 $k = r^2 / 2$（其中 $r$ 为感性粗糙度 $\text{roughness}$，区别于直接光的 $(r+1)^2/8$），生成 `128×128 RGBA16F` BRDF LUT。
2. **启动期一次性预过滤 Pass 2（`core/prefilter-env.frag.glsl`）**：使用 GGX 重要性采样 + Colbert-Krivanek 滤波重要性采样 Mip 偏移（抑制天花板天窗高光萤火虫噪点），把原始 `128²×6` 线形 HDR CubeMap 卷积成 `64²×6` 完整 7 级 Mip 链（本演示按线性 `rough * uMaxPrefilterMip` 建链；移植到 Unity 内置 `unity_SpecCube0` 时须用 `PerceptualRoughnessToMipmapLevel(rough)` 对齐引擎预过滤曲线）。
3. **运行期前向 Pass（`core/splitsum-ibl.frag.glsl`）**：对每个像素做盒投影视差校正采样预过滤 CubeMap + `clamp([0.005, 0.995])` 采样 BRDF LUT + Fdez-Agüera 多散射能量补偿 + 空间 L2 SH 漫反射 IBL。

## 3. 工程选型与 Unity URP 移植要点

- **Unity URP 内置现状**：URP 默认前向管线使用多项式拟合 `EnvironmentBRDFSpecular`（无 2D LUT 贴图采样，但在高粗糙金属上默认仍是单散射）。若项目有大量拉丝金属/金饰/武器且追求 3A 质感，将本目录的 `Fdez-Agüera` 多散射公式（或接入一张 128×128 `RGHalf` LUT）注入自定义 Lit Shader，仅增加 ~6 ALU 即可获得肉眼可见的材质跃升。
- **IBL Smith Geometry `k` 值陷阱**：直接光使用 $k_{\text{direct}} = (r + 1)^2 / 8$，而 IBL 预积分 **必须** 使用 $k_{\text{IBL}} = r^2 / 2$；混用会导致掠射角异常发亮或压暗。
- **LUT 边缘钳位**：采样 `uBrdfLut` 必须设 `ClampToEdge` 且把 UV 钳位到 `[0.005, 0.995]`，避免 $N\cdot V \to 0$ 处采样到纹理边缘产生黑色轮廓环。
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 J2。
