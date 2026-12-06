# 塞尔达风之杖卡通水体 (Wind Waker Toon Water)

2002 年任天堂在 GameCube 上打造的《塞尔达传说：风之杖》大洋（The Great Sea），证明了**无需昂贵的实时反射、折射与物理流体，仅凭极简数学与双层卡通贴图就能创造出二十年不过时的海面美学**。本条目结合知乎简易版教程（[p/26551505](https://www.zhihu.com/column/p/26551505)）与 GameCube 原版双层 TEV / 现代深度岸线思路，在 `water-cove` 场景中提供完整可交互复现。

---

## 1. 风之杖海面的四大核心视觉配方

### 1.1 复合正弦顶点涌浪（[wind-waker-water.vert.glsl](./core/wind-waker-water.vert.glsl)）
不同于写实海面追求尖峰摆线的 6 波 Gerstner，风之杖的海浪追求**饱满圆润、有呼吸节奏的块状涌动**：
$$h(x, z, t) = A_1 \sin(k_1 x + \omega_1 t)\cos(k_2 z - \omega_2 t) + A_2 \sin(\mathbf{k}_3 \cdot \mathbf{p} + \omega_3 t) + A_3 \cos(\mathbf{k}_4 \cdot \mathbf{p} - \omega_4 t)$$
顶点阶段同步解析求导得到法线与浪高 `vWaveHeight`，用来驱动片元的二阶海面明暗色块与浪峰泡沫加粗。

### 1.2 正弦 UV 扭曲 + 双层错位细胞网纹（[wind-waker-water.frag.glsl](./core/wind-waker-water.frag.glsl)）
这是风之杖海面最具辨识度的灵魂，仅需**同一张 256² 无缝 Voronoi 细胞边网纹贴图**：
1. **正弦 UV 扭曲（Compound Sine UV Warp）**：用低频交叉正弦/余弦函数周期性扭曲采样 UV，让原本规整的网纹像被海风轻抚一样有机呼吸、弯曲，彻底消除机械滑动感；
2. **双层错位叠印（Dual-Layer Foam Web）**：
   - **前景亮白层**：正向滚动 + 正向 UV 扭曲，经抗锯齿硬阈值 `celStep` 截出锐利雪白的海面泡沫环（并在浪峰处略微加粗）；
   - **背景暗蓝阴影层**：略微缩放并反向滚动 + 反向扭曲，以深邃皇家蓝叠加在海面底色上，再辅以淡青色微漩涡点缀——瞬间形成 GameCube 原版那种“白网浮在水面、蓝影沉在水下”的立体交织层次！

### 1.3 硬边色带与动态同心岸线白环（Depth Intersection）
- **阶梯海面色板**：深海钴蓝 → 中层天蓝 → 浪峰亮青，加上靠近浅滩时硬切出的一圈明快绿松石浅水色带；
- **同心脉冲岸线泡沫**：读取硬件深度图 `uSceneDepth` 计算水深 `d = sceneEyeZ - vViewDepth`，通过内圈贴岸白边 + 外圈随 `sin(d * 9.5 - t * 3.4)` 周期拍岸扩散的断续白环，自动紧紧包裹海岸、淹没石阶、石柱与游动浮球；
- **0-RT 经典模式一键对照**：关闭实验室的 **「启用硬件深度岸线/柱体白环」** 开关，即可瞬间对比原版 GameCube **零离屏 RT、零抓屏带宽** 的极限轻量化成本与效果差异！

### 1.4 抗锯齿硬边 `celStep`（消除卡通线条远景闪烁）
朴素的 `step(cutoff, x)` 在斜视角和远景会产生刺眼的像素锯齿与闪烁。本实现统一用 `fwidth` 屏幕导数计算 1 像素过渡宽度：
```glsl
float celStep(float edge, float x) {
  float w = max(fwidth(x) * 1.15, 0.015);
  return smoothstep(edge - w, edge + w, x);
}
```
在保留手绘矢量硬边质感的同时，让远处的白色泡沫网纹与岸线环丝滑抗锯齿。

---

## 2. 跨引擎移植关键陷阱（Unity URP / Shader Graph）

1. **`water_toon_cel_step_fwidth_aa`**：在 Unity Shader Graph 中切忌直接用 `Step` 节点切割高频滚动噪声/Voronoi 网纹——在移动机中远景会严重闪烁；务必改用 `Smoothstep(edge - fwidth(x), edge + fwidth(x), x)`（或开启 MSAA/Alpha-to-Coverage）保持锐利且平滑。
2. **`water_reversed_z_depth_linearization`**：开启深度岸线白环时，Unity URP（DX12/Metal/Vulkan 默认 Reversed-Z）中严禁手写 OpenGL 深度反算公式，必须使用 `LinearEyeDepth(SampleSceneDepth(screenUv), _ZBufferParams)` 与 `IN.positionCS.w`（观察空间线性深度）求差；且注意 **无需开启 URP `Opaque Texture`（CopyColor）**，仅需勾选 `Depth Texture` 即可省下 60%+ 带宽！
3. **`water_transparent_zwrite_sorting`**：风之杖水体本身为高不透明度卡通风格面，若希望水体完全遮挡水下几何体（只靠深度环呈现浅水感），可直接关闭半透明混合并设 `Queue = "Geometry+10"` / `ZWrite On`，进一步降低移动 TBDR 半透明 Overdraw。

---

## 参考资料

- **知乎简易实现教程**：[塞尔达风之杖卡通水体简易实现 (zhihu.com/column/p/26551505)](https://www.zhihu.com/column/p/26551505)
- **Unity URP 卡通水体深度白边与网纹教程**：[Roystan — Toon Water Shader](https://roystan.net/articles/toon-water/)
