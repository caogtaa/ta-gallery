# 屏幕空间抗锯齿 (FXAA 3.11 / SMAA)

## 1. 算法核心：FXAA 3.11 Quality 完整管线

FXAA（Fast Approximate Anti-Aliasing，Timothy Lottes / NVIDIA）不依赖 MSAA 多重采样、也不依赖深度/法线或历史帧，仅在**色调映射之后的感知空间（LDR sRGB）**中执行单 Pass 边缘重采样：

1. **预处理契约（Tonemap + Luma-in-Alpha, `core/tonemap-luma.frag.glsl`)**：
   - FXAA **绝不能在 Linear HDR 空间运行**！原因：线性 HDR 中像素值 `10.0` 与 `20.0` 差值高达 `10.0`，但经过 Tonemapping 与人眼 Gamma 感知后几乎都是纯白，在 Linear 空间检测亮度梯度会误触发大片亮部模糊并漏掉暗部锯齿。
   - 因此在 Uber-Post（Tonemapping + LUT）输出 `RGBA8` LDR 时，顺手计算感知亮度并写入 Alpha 通道：
     $$\text{Luma} = 0.299 R_{\text{sRGB}} + 0.587 G_{\text{sRGB}} + 0.114 B_{\text{sRGB}}$$
2. **局部对比度 Early-Out（`core/fxaa.frag.glsl`）**：
   - 读取十字 5 点（`M, N, S, E, W`）的 Alpha 通道计算 `lumaRange = lumaMax - lumaMin`。
   - 若 `lumaRange < max(uEdgeThresholdMin, lumaMax * uEdgeThreshold)`，说明当前像素位于平坦区域，**直接提前返回原色**（节省 70%+ 屏幕面积的边缘搜索开销！）。
3. **边缘走向判别 & 子像素抗锯齿 (Subpixel Aliasing)**：
   - 补采 4 个对角点（`NW, NE, SW, SE`），分别计算水平与垂直二阶梯度 `edgeHorz` vs `edgeVert`，确定锯齿边是横向还是纵向，并向梯度更陡的一侧移动半像素对准边线。
   - 计算 8 邻域低通亮度与中心亮度的偏差，得到 `subpixOffset`（由 `uSubpixQuality` 控制，越大锯齿越平滑但细微纹理越糊）。
4. **双端切线搜索 (Edge-Endpoint Walk) & 单次双线性重采样**：
   - 沿边缘切线方向正反双向步进（最多 `4 / 8 / 12` 步，步长递增），定位当前锯齿台阶的两端距离 `dist1, dist2`；
   - 计算精确亚像素偏移 `edgeOffset = 0.5 - min(dist1, dist2) / (dist1 + dist2)`，取 `max(edgeOffset, subpixOffset)` 后沿边缘法向平移 UV，**仅用 1 次硬件 Bilinear 纹理采样**完成平滑混合！

## 2. 业界四大抗锯齿方案横向对比（选型速查）

| 方案 | 几何边缘锯齿 | Shader/高光闪烁 | 纹理锐度保持 | 鬼影/拖影 | 移动端 TBDR 成本 | 典型适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **硬件 4× MSAA** | 极佳 | 无效（高频法线仍闪） | **无损（最锐利）** | 无 | **低（On-Chip Tile Resolve，仅限 Forward 无多 Pass 依赖）** | 轻度后处理手游、VR、风格化 NPR |
| **FXAA 3.11** | 良好（斜边明显改善） | 弱（仅单帧低通） | 中（会柔化高频棋盘/细字） | 无 | **极低（1 Pass LDR，5~20 taps）** | 复杂后处理栈、延迟管线、中低端机兜底 |
| **SMAA 1×** | **优秀（保留锐角）** | 弱 | **高（几乎不糊贴图）** | 无 | 中（3 Pass + 2 张全屏 RT + Area/Search LUT） | 写实/二次元无鬼影高画质 PC 与高端移动端 |
| **TAA / TSR** | **极佳（子像素级）** | **极佳（时域收敛）** | 中~高（需配 CAS 锐化） | 有（快速移动/遮挡解除） | 中~高（需 Motion Vector + 历史帧双缓冲） | 3A / 开放世界 / 次世代写实管线 |

> **SMAA 1× 与 FXAA 的核心差异**：SMAA 把单 Pass 拆成 ① 亮度/颜色边缘检测 Pass → ② 查预计算 `AreaTex`/`SearchTex` 识别 L/Z/U 形几何转角模式计算精准混合权重 Pass → ③ 邻域融合 Pass。因此 SMAA 不会像 FXAA 那样把棋盘格角点和细小文字糊成一团，代价是多了 2 次全屏 RT 读写带宽。

## 3. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uAaMode` | `int` | `1` (`0=无AA`, `1=FXAA 3.11`, `2=边缘热力图`) | 实时开关与检测调试 |
| `uEdgeThreshold` | `float` | `0.125` (`0.063 ~ 0.25`) | 相对对比度触发阈值（越低越敏感、覆盖面越大） |
| `uEdgeThresholdMin` | `float` | `0.0312` (`0.015 ~ 0.0833`) | 暗部绝对触发阈值（防止暗处纯噪声触发模糊） |
| `uSubpixQuality` | `float` | `0.75` (`0.0 ~ 1.0`) | 子像素低通抗锯齿强度（调低保留右侧棋盘格锐度） |
| `uSearchSteps` | `int` | `8` (Low `4` / Med `8` / High `12`) | 切线方向锯齿端点最大搜索步数 |

## 4. 关键移植陷阱

1. **必须排在 UI / HUD 渲染之前**：
   - 若将 FXAA 挂在包含清晰小字 UI 的最终缓冲上，文字笔画会被 `subpixQuality` 糊花；FXAA 必须只处理 3D 场景后处理链的最后一个 LDR Pass，随后再叠绘 UI。
2. **必须开启硬件 Bilinear 采样**：
   - FXAA 最终通过平移亚像素坐标做 1 次 `texture()` 实现混合；如果目标采样器误配成 `Point / Nearest`，抗锯齿会彻底失效并出现 1px 阶梯跳变。
3. **与 Unity URP 的关系**：
   - Unity URP 的 `PostProcessPass` 在开启 `AntialiasingMode.FastApproximateAntialiasing` 时，正是在 `UberPost` 输出时打开 `_FXAA` 并将 sRGB Luma 写入 Alpha，随后运行 `FinalPost` Pass 的 FXAA 3.11。
