# 多层视差流麻卡片与随机微闪片 BRDF

## 1. 算法与光学原理

亚克力流麻卡片（Quicksand Acrylic Brick）与抽卡闪卡的核心视觉魅力来自四层光学机制的耦合，本模块在**零离屏 RT、零外部贴图**的单 Pass 前向管线中完整复现：

1. **Snell 折射多层视差映射（Multi-Layer Interior Parallax）**：
   - 将世界视线 $\mathbf{V}$ 变换到卡片切线空间，按 PMMA 亚克力折射率 $n = 1.49$ 计算折射光线 $\mathbf{R}_{\text{tan}} = \text{refract}(-\mathbf{V}_{\text{tan}}, \mathbf{N}, 1/1.49)$；
   - 按三个物理深度层（$z = -0.10$ 前景主题箔层、$z = -0.22$ 金色星盘刻线层、$z = -0.36$ 暗夜星空背板层）计算视差偏移 $\Delta\mathbf{u}_k = z_k \cdot \mathbf{R}_{\text{tan},xy} / R_{\text{tan},z}$，使单块 3D 亚克力砖呈现立体镂空景深。
2. **随机微片 BRDF（Stochastic Micro-Flake Glitter）**：
   - 每个微片单元格随机生成一个围绕切线法线偏斜的 3D 微法线 $\mathbf{N}_{\text{flake}}$；
   - 仅当半程向量 $\mathbf{H} = \text{normalize}(\mathbf{L} + \mathbf{V})$ 严格对准 $\mathbf{N}_{\text{flake}}$ 时触发尖锐高光 $\max(0, \mathbf{N}_{\text{flake}} \cdot \mathbf{H})^{42}$，卡片轻微晃动或旋转视角即迸发真实的钻石闪点。
3. **全息镭射衍射光谱（Holographic Foil Iridescence）**：
   - 依据视角点积、浮雕法线与坐标相位查表余弦彩虹光谱，模拟光栅衍射箔随角度扫过的桃金、淡粉、冰青与薰衣草紫霓虹反光。
4. **3D 腔体黏性流沙物理（Stokes Drag & Gravity Inversion）**：
   - 1,600 颗六边形/星芒闪粉颗粒悬浮在亚克力空腔内，受重力、斯托克斯流体黏滞阻力 $v \leftarrow v \cdot e^{-\Delta t \cdot \mu}$ 与对流微涡控制，支持左键实时搅动、一键「摇一摇」与「倒置重力」。

## 2. 交互与诊断视图

- **左键交互**：轻点卡片触发局部震荡波，按住拖动在亚克力腔体内划出黏性流沙漩涡；右键可 360° 环绕检视厚亚克力侧面全反射倒角与金色塔罗背面。
- **5 种诊断模式**：完整流麻效果 / 镭射微闪片开 vs 关分屏 / 多层视差深度分层色编码 / 随机微片法线半球热图 / 纯黏性流沙空腔透视。
