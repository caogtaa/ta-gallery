# 薄膜干涉与程序化摄影棚铬金属 (Thin-Film Iridescence & Procedural Studio)

> 受 [s045pd/awesome-ai-art](https://github.com/s045pd/awesome-ai-art/blob/main/shaders/webgl-shaders-3d.glsl)（MIT）的 Utah Teapot 薄膜虹彩铬着色器启发，在零贴图、零离屏 RT 的纯算术渲染管线中，将原版**艺术余弦相位模型**与工业界标准的 **Belcour & Barla (SIGGRAPH 2017) / glTF `KHR_materials_iridescence` 物理薄膜干涉模型** 同台实现与对照。

## 交互说明

- **左键拖动**：在渲染窗口内拖动旋转**程序化摄影棚软箱灯阵**（实时观察顶部柔光箱、双侧条形灯与地平波纹灯带在曲面上的流动），同时在点击位置激起一道沿金属表层扩散的**膜厚干涉涟漪**。
- **相机导航**：遵循 TA Gallery 规范，按住右键拖动转向，右键 + `WASD`/`QE` 漫游（`Shift` 加速），中键平移，滚轮缩放。
- **模型对照与诊断视图**：
  - 切换 `薄膜干涉模型` 可实时在 **物理 Belcour-Barla / Airy**、**awesome-ai-art 原版艺术余弦** 与 **纯铬金属基线** 之间切换；
  - 诊断视图支持 `分屏对照：物理 Airy | 艺术余弦`、`光程差热图 (OPD nm)`、`仅薄膜干涉反射率`、`纯程序化影棚反射` 与 `菲涅尔掠射权重`；
  - 勾选 `显示程序化影棚软箱球` 可直接透视茶壶四周由纯数学 `smoothstep` 构造的 3D 摄影棚灯箱。

---

## 核心技术拆解

### 1. 零纹理程序化摄影棚环境（Procedural Studio EnvMap）
传统金属材质高度依赖 HDRI 立方体贴图（Cubemap）与预过滤 Mip 链，带来加载带宽和显存开销。本方案直接以反射向量 $\mathbf{R} = \text{reflect}(-\mathbf{V}, \mathbf{N})$ 经影棚旋转矩阵变换后，用 5 组解析 `smoothstep` 窗口实时求值 HDR 摄影棚：
- 顶部主柔光箱（暖白峰值 `2.35`）、左侧冷青竖条柔光箱、右侧暖象牙细条灯、后侧轮廓灯箱，以及沿方位角正弦起伏的地平线灯带（呼应 `awesome-ai-art` 原版的 `0.03 * sin(r.x * 9.)`）。
- **解析粗糙度柔化**：直接将 `roughness` 映射为各灯箱边界的 `smoothstep` 过渡宽度 `blur`，并按面积扩展比例做近似能量衰减，无需预过滤贴图即可从镜面镀铬丝滑过渡到拉丝缎面。

### 2. 物理薄膜干涉：Belcour & Barla (2017) Airy 多重反射级数
当金属基底（铬 $F_0 \approx (0.95, 0.96, 0.98)$）表面覆有一层厚度 $d$（纳米级）、折射率 $n_{\text{film}}$ 的透明介质薄膜时，光线在空气-薄膜界面与薄膜-金属界面之间发生多重反射干涉：
1. **斯涅尔折射角**：$\cos\theta_2 = \sqrt{1 - (n_0 / n_{\text{film}})^2 (1 - \cos^2\theta_1)}$；
2. **光程差（OPD）**：$\Delta = 2 \, n_{\text{film}} \, d \, \cos\theta_2$（单位：nm）；
3. **谱积分解析闭合（`evalSensitivity`）**：直接对 CIE XYZ 光谱灵敏度函数的高斯近似做解析傅里叶变换，将无限次 Airy 级数截断至二阶谐波（$m = 1, 2$）再转换回 Linear sRGB。
- **物理特征**：将膜厚从 `100 nm` 拖到 `1200 nm` 时，会自然重现真实牛顿环色序（暗古铜 → 紫蓝 → 金黄 → 洋红 → 青绿），并在 `> 900 nm` 厚膜区间因相干长度衰减而**自动退饱和回归中性金属白**——这是简单余弦公式做不到的核心物理差异。

### 3. 艺术余弦相位模型（`awesome-ai-art` 原版）与通道色散
- 原版 `webgl-shaders-3d.glsl` 使用 $\mathbf{F}(\phi) = 0.5 + 0.5\cos(2\pi(\phi + (0, \tfrac{1}{3}, \tfrac{2}{3})))$ 直接编码彩虹色相，再对反射向量施加微小 R/G/B 偏移（`dispersion`）采样程序化影棚，形成极具赛博与潮流视觉张力的色散高光。
- **工程取舍**：艺术余弦模型仅需约 12 条 ALU，高饱和度永不退色，适合二次元/潮流展示页；物理 Airy 模型约 35 条 ALU，准确响应 `IOR`（肥皂 `1.33` / $\text{MgF}_2$ `1.38` / $\text{TiO}_2$ `2.2`）和真实厚度退饱和，适合写实 PBR（如 UE5 Substrate / Unity HDRP / glTF `KHR_materials_iridescence`）。

### 4. 移动端精度警示（FP16 溢出陷阱）
Belcour-Barla 灵敏度函数中的高斯中心频率（$1.68\times 10^6$）与方差项（$9.3\times 10^9$）虽然在乘以 `phase = 2π·opd·1e-9` 后整体量级处于 $O(1)$，但若编译器在移动 GPU（如 Mali / Adreno）上以 `mediump`（FP16 最大值 `65504`）求值中间常量，会立即溢出成 `Inf/NaN` 导致表面变黑。跨引擎移植时必须对 `evalSensitivity` 与 `opd` 强制使用 `highp`（或预先把 `1e-9` 合并进常数项，使常量落入 `1e-3 ~ 1e1` 的 FP16 安全区间）。
