# 散景景深 (Bokeh Depth of Field)

## 1. 物理模型与算法拆解

### 1.1 薄透镜带符号弥散圆 (Signed Circle of Confusion)

真实相机镜头对偏离焦平面 $D_{\text{focus}}$ 的物点会在传感器上形成直径为 CoC 的圆斑。为了区分**近景虚化（Near Field，应允许向合焦物体上方渗出）**与**远景虚化（Far Field，严禁向合焦物体上方渗出）**，我们计算带符号的归一化 CoC $\in [-1, +1]$：

$$\text{CoC}(z) = \operatorname{clamp}\!\left(\frac{z - D_{\text{focus}}}{\max(z, 0.25)} \cdot \frac{D_{\text{focus}}}{R_{\text{focus}}},\; -1.0,\; +1.0\right)$$

- $\text{CoC} < 0$：前景（Near Field，CoC 调试视图呈青色 Cyan）；
- $\text{CoC} \approx 0$：清晰合焦带（In-Focus，CoC 调试视图呈翠绿 Green）；
- $\text{CoC} > 0$：远景（Far Field，CoC 调试视图呈琥珀 Amber）。

### 1.2 单 RT 打包与旋转 Vogel Disk 汇聚

- **Pass 2 (`core/coc-pass.frag.glsl`)**：读取线性 HDR 颜色与深度图，计算线性视距 $z$ 与带符号 CoC，打包为 `vec4(hdrRGB, coc * 0.5 + 0.5)` 存入单张 `RGBA16F` 纹理（将 CoC 映射到 `[0, 1]` 保证即使退化到 8-bit 目标也不会丢失负号）。
- **Pass 3 (`core/bokeh-dof.frag.glsl`)**：
  1. 使用黄金角 $\varphi = 2.39996323$ 与 **Vogel 螺旋圆盘**均匀分布采样点（半径 $r_i = \sqrt{(i + 0.5) / N} \cdot R_{\max}$），并叠加逐像素 IGN 蓝噪声旋转打散规律环纹；
  2. **防背景渗色守卫 (Background Bleed Guard)**：若某采样点位于远景且比中心像素更远（`sCoc > 0 && sCoc > centerCoc`），则将其有效散景半径截断为 `min(sRad, centerRad)`。这样合焦主体（如中央铬金属扭结）轮廓极其锐利，绝不被后方高亮霓虹背景“晕染出黑/亮光边”；
  3. **高光散景增强 (Specular Bokeh Highlight Preservation)**：对高亮度 HDR 采样点按亮度平滑提升汇聚权重，让远处的 HDR 点光源（`far-bokeh-orb-*`）在虚焦时膨胀为清晰饱满的圆形光学光斑，随后统一进入 AgX Tonemapping 输出。

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uFocusDistance` | `float` | `7.1` (`3.0 ~ 18.0` 米) | 相机焦平面距离（7.1m 恰好合焦中央金属扭结，前景灯笼约 4.6m，远景光球约 17m） |
| `uFocusRange` | `float` | `3.2` (`1.0 ~ 8.0` 米) | 景深清晰带范围（模拟光圈大小：越小景深越浅、散景越强） |
| `uMaxBlurRadius` | `float` | `15.0` (`4.0 ~ 24.0` px) | 最大散景弥散圆半径（像素） |
| `uSampleCount` | `int` | `32` (Low `16` / Med `32` / High `48`) | Vogel Disk 采样点数 |
| `uBokehHighlight` | `float` | `1.8` (`0.0 ~ 4.0`) | HDR 高光散景圆斑亮度保持系数 |
| `uDebugCoC` | `float` | `0.0` (`0` / `1`) | 开启三色 CoC 深度热力图（青=近景 / 绿=合焦 / 琥珀=远景） |

## 3. 工程取舍与跨引擎移植建议

1. **移动端必须走半分辨率 + 分离前/后景**：
   - Unity URP 内置的 `BokehDepthOfField` 正是采用：Full-res CoC Pass → 1/2-res Prefilter → 1/2-res Bokeh Kernel → 1/2-res Post-Filter (3×3 tent 消噪) → Full-res Combine。在移动端如果硬跑全分辨率 32-tap Vogel Gather，内存带宽会直接突破移动端 5~8 ms 整帧预算。
2. **Reversed-Z 线性深度替换**：
   - 移植至 Unity URP 时，把 `coc-pass.frag.glsl` 中的 `linearizeDepth` 替换为 `LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams)`，天然兼容 DX11/DX12/Metal/Vulkan 的 Reversed-Z 与 OpenGL 正向深度。
3. **必须在 Tonemapping 之前、线性 HDR 空间计算散景**：
   - 若在 Tonemapping 之后（LDR 0..1 空间）做景深模糊，高亮光源会被提前压扁到 `1.0`，模糊后只剩暗淡灰糊块，彻底丧失光学圆形 Bokeh 光斑。
