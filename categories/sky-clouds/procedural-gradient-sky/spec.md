# 程序化梯度天空与圆盘太阳 (Analytical Gradient Sky)

## 1. 算法直觉与适用边界

商业手游中 **80%+ 的风格化与中低端项目**并不会为天空跑昂贵的物理积分或挂载 8~16 MB 的静态 HDRI 立方体贴图，而是采用**解析梯度天空盒（Analytical Gradient Sky）**：

1. **三段式天顶-地平线-地底渐变**：按射线垂直分量 $y = \text{clamp}(\mathbf{d}_y, 0, 1)$ 做幂曲线插值 `mix(zenith, horizon, pow(1 - y, 3.2))`，再按太阳仰角 $\sin(\text{el})$ 在正午、黄金时刻、日落和蓝调夜空 4 组线性调色板之间平滑切换。
2. **方向性 Mie 近似光晕与圆盘太阳**：用 $(\mathbf{d} \cdot \mathbf{L})$ 的低次/高次幂模拟太阳周围的暖色散射辉光，用 `smoothstep` 绘制锐利太阳圆盘并在地平线下方平滑裁切。
3. **零贴图 3D 单元格哈希星空**：当太阳沉入地平线（$\text{elevation} < 0^\circ$）时，用 `floor(dir * 260)` 稳定映射世界方向网格并输出闪烁星点，视角旋转时绝不抖动。

## 2. 移动端关键优化：Early-Z 后绘铁律

- **千万不要在场景最前面（`Queue = Background` 之前或 `ZTest Always`）画天空！**
- 正确渲染顺序：**先画全部不透明地形/建筑（写深度）→ 最后画天空（`ZTest LEqual`、`ZWrite Off`）**。
- 在 Unity 平台中，全屏远平面天空顶点裁剪深度必须适配 Reversed-Z（`#if UNITY_REVERSED_Z` 时 `z = 0.0`，OpenGL/GLES3 时 `z = w`）！这样被山体与湖面遮挡的下半屏像素会被硬件 Early-Z 100% 零开销剔除。

## 3. 工程选型与 Unity URP 移植要点

- **Unity URP Skybox Shader**：`Tags { "Queue"="Background" "RenderType"="Background" "PreviewType"="Skybox" }`，URP 管线默认把 `DrawSkybox` 安排在 **所有 Opaque 物体之后**，天然吃满 Early-Z；在 `Lighting` 面板指定该自定义 Skybox 材质即可同步供 Reflection Probe 烘焙使用。
- **美术工作流扩展**：生产项目中可将本 Shader 里的 `zenithDay/Sunset/Night` 常量替换为 Unity `Gradient` 烘焙成的 `256×4` 1D 时间轴调色板贴图，让灯光美术直接拖拽 24 小时关键帧。
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 K1。
