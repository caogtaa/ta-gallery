# 表面稳定分形抖动 (Surface-Stable Fractal Dithering)

## 1. 痛点溯源：从《Return of the Obra Dinn》到 Runevision `Dither3D`

经典 1-bit 黑白点阵名作 ***Return of the Obra Dinn*（《奥伯拉丁的回归》）** 让复古抖动（Dithering）美学在现代 3D 游戏中焕发新生，却也暴露出 3D 实时抖动长期存在的两大对立痛点：

| 传统方案 | 实现方式 | 致命缺陷（可在本 Demo 切换「抖动算法对照」直接体验） |
| :--- | :--- | :--- |
| **屏幕空间有序抖动** | 按 `gl_FragCoord.xy` 查 8×8 Bayer 矩阵（Obra Dinn 初版后经球面映射缓解旋转滑动） | **纱窗效应（Shower-Door Effect）**：镜头平移或角色奔跑时，点阵牢牢粘在屏幕上，物体像隔着一层纱窗滑动并剧烈闪烁 |
| **普通 2D UV 贴图抖动** | 直接用物体表面 `vUv` 查 2D 点阵贴图 | **尺度失控**：虽然点贴合在角色身上，但相机拉近时点膨胀成巨大马赛克，拉远时压缩成刺眼摩尔纹 |
| **表面稳定 3D 分形抖动（本方案）** | **Rune Skovbo Johansen (`runevision/Dither3D`, 2025)**：2×2 UV 雅可比 SVD + 3D 拜耳分形纹理栈 + 亮度-点距数学抵消 | **同时满足双约束**：① 点牢牢粘附在移动角色与 3D 表面；② 拉近时仅**新增长出**分形子点而不移除旧点，推远时平滑合并，屏幕点大小始终恒定！ |

---

## 2. 核心数学原理拆解

### 2.1 为什么用 2×2 雅可比 SVD 而不是 `fwidth(uv)`？
直接用 `fwidth(uv)` 会产生强烈的屏幕轴对齐偏差且无法分离斜视角下的最大/最小拉伸方向。本实现直接对片元屏幕导数矩阵 $J = [\partial_x \mathbf{u},\ \partial_y \mathbf{u}]$ 做闭式 2×2 奇异值分解（SVD）：

$$Q = \|\partial_x \mathbf{u}\|^2 + \|\partial_y \mathbf{u}\|^2, \qquad R = \det(J) = u_x v_y - u_y v_x$$
$$\sigma_{\max} = \sqrt{\frac{Q + \sqrt{\max(0,\ Q^2 - 4 R^2)}}{2}}, \qquad \sigma_{\min} = \frac{|R|}{\max(\sigma_{\max},\ 10^{-5})}$$

- **免抵消奇异值与多通道共享**：用 $|R| / \sigma_{\max}$ 计算 $\sigma_{\min}$ 既避免了掠射角 $Q - \sqrt{Q^2 - 4R^2}$ 的灾难性相消，又省去 1 次 `sqrt`；且 CMYK 四色旋转是正交变换，奇异值完全不变，可在 RGB/CMYK 通道外仅计算一次 SVD 复用于全部通道；
- **点距（Spacing）取最小频率 $\sigma_{\min}$**（最大拉伸轴）：确保倾斜表面上的圆点沿压扁方向收缩而不是膨胀成巨斑；在基准缩放 `uDotScale = 0` 下，令 `spacing = freqMin * (DOTS_PER_SIDE * DOT_SPACING_PX_BASE)`（本 Demo 标定 `DOT_SPACING_PX_BASE = 4.5 px`），确保分形层级两端相邻圆点中心距严格恒定为 4.5 屏幕像素；
- **对比度（Contrast）按各向异性比值 $(\sigma_{\min} / \sigma_{\max})^{\gamma}$ 衰减**：按 3D 纹理径向斜率（$\approx 1.044 / D_{\text{px}}$）标定抗锯齿锐度并随掠射角自动柔化，平滑过渡回原灰阶 `baseVal = mix(0.5, b, 1.05 / (1 + contrast))`，同时在阈值两端保留 `[1.002, -0.002]` 微边际防止纯黑/纯白残留 `0.5` 孤立灰点。

### 2.2 拜耳矩阵的分形自相似性与 3D 纹理堆栈（`64×64×16`）
递归生成的 $4 \times 4$ 拜耳点集共有 16 个点，前 4 个点恰好构成 $2 \times 2$ 网格（周期放大 2 倍）。将“含 $1, 2, \dots, 16$ 个径向圆点”的 16 张 2D 距离场沿 Z 轴堆成 `64×64×16` 3D 纹理：
- 取最近 2 的幂分形层级 $L = \lfloor \log_2(\text{spacing}) \rfloor$ 与小数部分 $f = \log_2(\text{spacing}) - L$；
- 缩放表面 UV：$\mathbf{u}' = \mathbf{u} / 2^L$；
- 3D 纹理 Z 切片在 $[0.25 N,\ N]$（即第 `4..16` 层）随 $1 - f$ 连续插值！当 $L$ 跳变 $+1$、瓦片尺寸缩小一半时，新层级第 4 层的 4 个点与旧层级第 16 层的 16 个点**在 3D 表面坐标上 100% 重合**——点只会优雅地分形裂变或合并，绝不会无端闪烁消失！

### 2.3 亮度控制与恒定点大小的“数学抵消”奇迹
- **传统半调（`sizeVariability = 1`）**：点间距固定，调低阈值使亮处圆点变大、暗处圆点变小；
- **恒定点大小（`sizeVariability = 0`）**：在进入 $\log_2(\text{spacing})$ 之前，先将点距除以亮度曲线 $b_c$：
  $$\text{spacing}' = \text{spacing} \cdot (2 b_c + 0.001)^{-(1 - v_{\text{size}})}$$
  亮度越高 → 点距越小（自动滑入更密的分形子层级，**生出更多点**），同时阈值放宽导致的“点相对图案变大”与点距缩小导致的“图案整体缩小”**精准抵消**，最终呈现出**点大小恒定、亮部点更密集**的经典像素抖动质感！
- **逆累积分布亮度校准 Ramp（`64×1`）**：在生成 3D 纹理时统计 256 桶像素灰度直方图并求逆 CDF，确保输入 50% 灰阶经阈值化后屏幕平均覆盖面积严格等于 50%。

### 2.4 `AltUV` 双导数择小防 UV 接缝 & 广角径向补偿
- **UV 接缝消除**：在物体 UV 从 `1.0 → 0.0` 跳变处，同时计算 `altUv = fract(uv + 0.5)` 的导数并逐分量取平方模更小者；注意球面天空经度 `lonNorm = atan(dir.x, dir.z) / (2π) ∈ [-0.5, +0.5]` 的接缝位于 `±0.5`，其互补坐标必须取 **`fract(lonNorm)`**（不加 `+0.5`，使断口错开至 `lon = 0`）才能真正消除背向经线缝。
- **径向透视补偿（`radialComp`）**：广角相机边缘处视平面投影拉长，按 `dot(viewDirProj, viewDirProj) + 1.0` 修正导数，令相机旋转时画面四角的点阵更加稳固（移植 Unity 正交相机时须按 `unity_OrthoParams.w` 禁用补偿）。
- **量化分形层级（`quantizeLayers`）**：开启后将 `subLayer` 吸附到整数层并施以 $\sqrt{\text{subLayer} / \text{origSub}}$ 阈值微调，可保持单点像素直径绝对稳定（以略微牺牲局部平均覆盖面积守恒为代价）。

### 2.5 `64×64×16` 3D 拜耳分形纹理与逆 CDF Ramp 生成契约（C# 复现规范）
为保证离线编辑器生成（如 Unity `Dither3DTextureMaker.cs`）与本库 WebGL2 运行时 **100% 数值一致**，规范如下：
1. **递归 Bayer 4×4 点序**（16 点位于 $[0,1)^2$）：初始 4 点 `[(0,0), (0.5,0.5), (0.5,0), (0,0.5)]`（构成严格 $2\times 2$ 网格）；第二轮递归以 `offset = 0.5` 将现有 4 点分别平移 `bayerPoints[1..3] * 0.5` 追加至 16 点。
2. **3D 距离场写入**（`size = 64, layers = 16`，`GraphicsFormat.R8_UNorm`，线性数组索引 `x + y * 64 + z * 64 * 64`）：
   - 对每一层 **`z = 0..15`**，活跃点数 **`dotCount = z + 1`**（即 `z = 0` 仅 1 点、`z = 3` 含 4 点、`z = 15` 含 16 点）；
   - 单点面积 `dotArea = 0.5 / dotCount`，标称半径 `dotRadius = sqrt(dotArea / PI)`，归一化斜率 `invNormRadius = 1.0 / (dotRadius * 2.4)`；
   - 对像素中心 `(px, py) = ((x + 0.5)/64, (y + 0.5)/64)`，在周期环绕距离 `dx = wrap(px - pt.x) ∈ [-0.5, 0.5)` 上取到前 `dotCount` 个点的最小欧氏距离 `minDist`，写入 `val = clamp(1.0 - minDist * invNormRadius, 0.0, 1.0)` 并量化至 `[0, 255]`。
3. **逆 CDF 亮度校正 Ramp（`64×1` `R8_UNorm`）**：
   - 遍历全部 16 层所有像素统计 256 桶直方图 `buckets[0..255]`；
   - 因 Shader 使用 `threshold = 1.0 - bCurve`（像素值高于阈值即变白），**从高桶向低桶（`255 → 0`）累加**生成单调递增 CDF `cdf[0..256]`；
   - 对 `i = 0..63`，令 `desired = i / 63.0`，在 `cdf` 中找到 `cdf[k-1] <= desired <= cdf[k]` 线性反插出 `threshold = (k - 1 + lerpFactor) / 256.0`，写入 `ramp[i]`（设为 `sRGB = false, Clamp, Bilinear`）。

---

## 3. 工程选型与 Unity URP 移植要点

- **Unity 3D 纹理导入器 Z 层反转大坑（`npr_dither3d_texture_z_slice_order`）**：切勿直接用 Unity 2D Flipbook 导入器把 PNG 图条转成 `Texture3D`（Unity 导入器与 `Texture3D.SetPixels` 的 Z 层顺序相反，会导致分形裂变完全失效！）；应通过 `Dither3DTextureMaker.cs` 代码生成 `.asset` 资产，并将 `wrapModeW` 设为 `Clamp`、`sRGB = false`、`mipChain = false`、`FilterMode.Bilinear`。
- **URP 色彩空间与防双 Gamma（`npr_dither3d_srgb_perceptual_ramp`）**：本算法在**感知 sRGB 亮度空间**下阈值化才符合人眼灰阶均匀度；在 Unity URP Linear 管线中须先 `LinearToSRGB` 得到 `perceptual` 执行抖动，注意 Material 面板的 `_InkColor`/`_PaperColor` 已是 Linear（切勿二次 `SRGBToLinear`），仅 RGB/CMYK 或天空盒 sRGB 梯度输出需经 `SRGBToLinear` 写回 Linear HDR 缓冲！
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 D5。
