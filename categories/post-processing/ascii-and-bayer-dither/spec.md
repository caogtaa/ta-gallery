# 实时 ASCII 字符映射与 1-bit Bayer 抖动 (ASCII & Bayer Dither)

> 融合开源项目 [s045pd/awesome-ai-art](https://github.com/s045pd/awesome-ai-art/tree/main/shaders)（MIT）的 `editorial-typography.glsl`（编辑风变字号排版）与 `retro-os-pixel.glsl`（1984 1-bit 8×8 Bayer 桌面），并扩展了工业界/创意编程常用的 **Sobel 边缘感知方向 ASCII 字符着色器**，全流程零外部字体与贴图文件。

## 交互说明

- **左键按住拖动**：在画面中激起交互式**字符/抖动磁波涟漪**，并在内圈平滑解码透视原始 3D HDR 场景。
- **相机导航**：按住右键拖动转向，右键 + `WASD`/`QE` 漫游（`Shift` 加速），中键平移，滚轮缩放；转动镜头时可直观感受屏幕空间 Bayer 抖动与 `npr/surface-stable-fractal-dither`（表面稳定分形抖动）在运动连贯性上的根本差异。
- **4 种模式与 5 套显示配色**：支持自由切换「边缘感知 ASCII」「纯明度 ASCII」「编辑风变字号排版」「1-bit Bayer 桌面（支持 2×2 / 4×4 / 8×8 矩阵阶数切换）」，以及场景原色、荧光绿 CRT、琥珀 CRT、瑞士编辑红白与 1984 黑白桌面配色。

---

## 核心技术拆解

### 1. 边缘感知方向 ASCII（Edge-Aware ASCII vs 纯明度 ASCII）
传统字符画只把晶格亮度线性映射到 `' .:-=+*#%@'`，导致 3D 物体边界被圆润的 `@/#` 字符糊成锯齿块。本实现采用双阶段字形选择：
1. 在启动时用 Canvas2D 一次性烘焙 14 槽程序化图集：前 10 槽为按油墨填充面积严格递增的明度字符，后 4 槽为等宽矢量笔画绘制的 `|`、`-`、`/`、`\`；
2. 片元着色器对晶格周围 3×3 采样做 Sobel 梯度检测：当梯度模长超过 `edgeThresh` 时，按切线方向角 $\theta = \text{atan}(g_x, -g_y)$ 量化至 4 个象限并替换为对应斜率的线条字符，使球体、环形结与斜坡轮廓瞬间锐利可读。

### 2. 编辑风变字号排版（`editorial-typography.glsl`）
不靠切换不同字符，而是让固定字母网格的**局部缩放比直接受明度驱动**：
$$\mathbf{q} = \frac{\mathbf{f}}{\max(t, 0.08)} \times 0.92 + 0.5$$
亮部字母膨胀至几乎填满晶格，暗部收缩为纤细小字，极暗背景自动退化为安静的句点圆点，仅用瑞士红与米白双色即可呈现极简平面海报质感。

### 3. 位运算 Bayer 有序抖动（2×2 / 4×4 / 8×8）与 4 邻域轮廓
无需任何阈值查找表贴图，`retro-os-pixel.glsl` 用 3 行整数位交织（Bit Interleaving）实时计算任意 $2^k \times 2^k$ Bayer 矩阵阈值：
```glsl
int x = (p.x >> i) & 1, y = (p.y >> i) & 1;
v |= ((x ^ y) << (shift + 1)) | (y << shift);
```
再配合 4 邻域硬件深度与亮度跳变检测，将粗像素网格边缘压黑勾线，精准复现 1984 经典 1-bit 桌面渲染；同时可在实验室里直接与 `npr/surface-stable-fractal-dither` 或 `post-processing/pixelize` 并排对比屏幕空间滑移与带宽差异。
