# 随机纹理与反平铺重复消除 (Stochastic / Hex-Tiling)

## 1. 算法原理：3-Tap Simplex / Hex 晶格随机采样

在开放世界高空/远眺视角下，无论贴图制作得多精良，只要是周期平铺（Periodic Tiling），人眼在 10 米外就会瞬间捕捉到机械重复的“壁纸网格”。**Simplex / Hex Stochastic Tiling**（Heitz & Neyret 2018; Morten Mikkelsen 2022, *Practical Real-Time Hex-Tiling*，广泛应用于 *Far Cry 5*、*God of War*、Unity HDRP）通过以下步骤在零新增贴图下彻底打破周期性：

1. **斜交晶格划分（Simplex Lattice Skew）**：
   - 将世界平铺坐标 `uv` 乘以斜交矩阵转为等边三角形晶格，定位包裹当前像素的 3 个晶格顶点 $\mathbf{v}_1, \mathbf{v}_2, \mathbf{v}_3$ 及其连续重心权重 $(w_1, w_2, w_3)$（$w_1 + w_2 + w_3 = 1$）。
2. **每顶点随机偏移与 2D 旋转**：
   - 用纯整数/无纹理哈希 `hash22(v_k)` 为每个顶点生成独立随机平移 `offset_k` 与旋转角 $\theta_k$，计算变换矩阵 $\mathbf{R}_k = \begin{pmatrix}\cos\theta_k & -\sin\theta_k \\ \sin\theta_k & \cos\theta_k\end{pmatrix}$ 与子坐标 $\text{uv}_k = \mathbf{R}_k \cdot \text{uv} + \text{offset}_k$。
3. **显式解析导数（防 1px Mipmap 接缝的关键！）**：
   - 相邻像素若落在不同晶格三角形内，硬件自动差分 `dFdx(uv_k)` 会跨越随机跳变产生巨大梯度，把三角形边线采样成模糊的最低级 Mip！
   - 必须先对未跳变的原始 `uv` 求 `duvdx = dFdx(uv)`、`duvdy = dFdy(uv)`，再按各顶点的旋转矩阵变换导数传入 `textureGrad(tex, uv_k, R_k * duvdx, R_k * duvdy)`！（本 Demo 提供“显式 `textureGrad` 开关”，关闭即可亲眼目睹三角形 Mipmap 裂纹！）
4. **法线贴图反向旋转补偿**：
   - 纹理被顺时针旋转 $\theta_k$ 采样后，切线空间法线 $(n_x, n_y)$ 的朝向也随之旋转了；融合前**必须乘以逆矩阵 $\mathbf{R}_k^{\top}$** 旋回世界切线基，否则每个三角形块上的太阳高光方向会乱转！
5. **高对比度方差保持加权（Contrast-Preserving Blend）**：
   - 若直接用线性重心权重混合 3 张采样，三角形中心处 `0.33*A + 0.33*B + 0.33*C` 会丢失微表面对比度、糊成一团灰泥；通过 `pow(w, uHexContrast)`（推荐 `4.0 ~ 7.0`）锐化权重过渡带，使每块保持清晰纹理的同时完全藏住接缝。

## 2. 移动端廉价降级对比：双尺度距离混叠 (Dual-Scale Crossfade)

本条目内置 **模式 1：双尺度远近混叠**（仅需 `2×` 采样，零 `textureGrad` 依赖，兼容 GLES 2.0）：将近景高频 `uv` 与远景低频 `uv * 0.27 + (0.37, 0.71)` 按相机距离平滑过渡，并叠加低频程序化宏观色扰，是低端手游最常用的反平铺折中方案。

## 3. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uAntiTileMode` | `int` | `0` (`0=Hex/Simplex随机`, `1=双尺度远近混叠`, `2=原始周期平铺`) | 算法对比模式 |
| `uUvScale` | `float` | `0.24` (`0.12 ~ 0.55`) | 世界平铺频率（调大可剧烈放大周期网格对比感） |
| `uHexScale` | `float` | `1.35` (`0.6 ~ 3.0`) | Simplex 随机晶格密度 |
| `uHexContrast` | `float` | `5.0` (`1.0 ~ 10.0`) | 重心权重对比度幂次（1.0 会发糊，5.0+ 保锐利） |
| `uRotateAmount` | `float` | `1.0` (`0.0 ~ 1.0`) | 随机旋转幅度（1.0 = 全 360° 随机旋转，0.0 = 仅随机平移） |
| `uUseExplicitGrad` | `float` | `1.0` (`0` / `1`) | 显式 `textureGrad` 开关（关=复现 Mipmap 三角裂纹 Bug） |
| `uDebugLattice` | `float` | `0.0` (`0` / `1`) | 叠加显示 Simplex 晶格边界与权重分布 |

## 4. 关键移植陷阱

1. **严禁对同一图层直接叠加 `Triplanar (3×) × Hex-Tiling (3×) = 9×`**：
   - 在移动端直接跑 9 倍采样会彻底击穿带宽；应只在平缓草地/高原层跑 Hex-Tiling，陡崖岩层跑 Triplanar，或在 PC/主机中通过 **RVT (Runtime Virtual Texturing)** 把昂贵的合成烘焙进物理页缓存。
2. **HLSL 中 `ddx/ddy` + `SAMPLE_TEXTURE2D_GRAD` 必须用于原始连续 UV**：
   - 切忌把跳变后的 `uv_k` 传给 `ddx`；旋转后的导数按 `mul(rotMat, duvdx)` 传入 `SAMPLE_TEXTURE2D_GRAD`，并且记得对法线 `.xy` 乘 `transpose(rotMat)`。
3. **Unity URP `Texture2DArray` 搭配**：
   - 若多图层合并入 `Texture2DArray`，可把 3 个晶格的采样封装成统一通用函数 `SampleStochasticArray(texArr, layerIdx, uv, duvdx, duvdy)`，大幅精简 Shader 变体与寄存器占用。
