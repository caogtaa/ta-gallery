# 3DGS 动态重光照与高斯软阴影（SuperSplat 真实训练资产）

> 资产来源：直接内置并实时解码 PlayCanvas 官方 MIT 仓库 [`examples/assets/splats/guitar.compressed.ply`](https://github.com/playcanvas/engine/blob/main/examples/assets/splats/guitar.compressed.ply)（由 **SuperSplat 2.7.1** 生成，含 **90,854 个真实训练的 3D 高斯椭球**，磁盘仅占 `1.41 MiB`）。
> 扩展阅读：[PlayCanvas 官方 3DGS 重光照 + 软阴影在线 Demo](https://playcanv.as/p/SooIwZE8/) · [SuperSplat 在线编辑器](https://superspl.at/editor) · [2DGS 论文主页](https://surfsplatting.github.io/)

## 1. 为什么真实训练的 3DGS 边缘丝滑、而随机采样球会凹凸不平？

真实通过梯度下降训练（Adaptive Density Control）并经 SuperSplat 导出的 `guitar.compressed.ply` 具备两个程序化均匀撒点难以比拟的几何特征：
1. **自适应边界细化与极致扁平度**：统计这 90,854 个真实高斯的 3 轴尺度，最短轴中位数仅 `0.6 mm`、最长轴中位数 `24.2 mm`（约 **1 : 40 的超薄贴面椭球**），且在琴弦、品丝、琴身外轮廓处自动分裂出细小切向拉长的微椭球，不会把大圆盘伸出轮廓外；
2. **背前深度排序 + 连续高斯羽化 Alpha 混合**：每个高斯沿 $2.83\sigma$ 衰减（$\alpha_i \exp(-\frac{1}{2}r^2)$），边界平滑淡出到零，彻底杜绝硬 `discard` 裁剪造成的扇贝形锯齿。

---

## 2. 完整实时解码与 2-Pass 软阴影重光照管线

1. **SuperSplat `.compressed.ply` 比特级解码（[compressed-ply.ts](file:///k:/workspace/TAGallary/categories/3dgs/relight-soft-shadows/core/compressed-ply.ts)）**：
   - 按每 256 个高斯为一个 Chunk（共 355 块）反量化 `11-10-11` 位位置与对数尺度、`2-10-10-10` 最大分量四元数与 `8-8-8-8` 颜色/不透明度；
   - 自动将 COLMAP Y-Down 坐标系翻转至 Y-Up，计算每个真实高斯的完整 3×3 对称协方差矩阵 $\Sigma_{3D} = R S^2 R^T$，并取 $\arg\min(s_x, s_y, s_z)$ 对应的旋转列向量作为**精确的协方差最短主轴法线** $\mathbf{n}_i$；
   - 全部 90,854 点一次性打包进 4 张 `512 × 178` 的 `RGBA32F` 浮点数据纹理（约 `5.8 MiB`）。旋转相机时仅用 4096 桶 $O(N)$ 计数排序重排单个 `355 KB` 索引缓冲（约 `1.1 ms`，相机静止时为 `0 ms`）。
2. **Pass 1 · 真实高斯正交阴影贴图（On-Demand Cache）**：
   - 将 90,854 个真实 3D 高斯的协方差经正交光照矩阵投影到 `ShadowMap`（支持右侧全局 `256²~2048²` 切换），按不透明度衰减裁剪写入深度；仅当太阳方位/仰角或核缩放变化时重绘，静态光源下零额外开销。
3. **Pass 2 · 影棚地面软投影 + 背前排序 EWA PBR 重光照**：
   - **影棚舞台地面**：对每个像素采样 Pass 1 高斯阴影图，执行 **8-Tap 遮挡搜索 + 16-Tap 旋转 Vogel-Disk PCSS**，实时投下吉他琴身、琴颈与弦钮的接触硬化软阴影；
   - **真实 3DGS 重光照**：顶点阶段执行标准 Zwicker 2001 / Kerbl 2023 透视雅可比 EWA 投影 $\Sigma_{2D} = J W \Sigma_{3D} W^T J^T + 0.3 I$（含视锥正切钳制防边缘炸裂）；片元阶段以协方差最短主轴法线评估 **Cook-Torrance GGX 太阳光 × 真实高斯自阴影 + 左键可拖动动态点光源 + 影棚环境补光**。

---

## 3. 实验室里的核心对比与诊断

- **「分屏：动态重光照 vs 原始 SuperSplat」**：右侧为未重光照的原始静态 SuperSplat 捕获，左侧为实时 PBR 重光照、自阴影与暖色点光源效果；拖动右侧主光方位角或左键移动点光源即可直观对比。
- **「高斯协方差最短主轴法线」**：直接透视这 90,854 个真实训练高斯的几何法线场，可以看到扁平高斯如何自然贴合吉他曲面。
- **「收缩高斯椭球核检视」**：将全部真实高斯的投影核缩至 `0.36×`，瞬间暴露底层 9 万多个细长各向异性 3D 椭球分布，以及它们在地面投射的真实离散阴影。
- **左键交互**：按住鼠标左键拖动即可把动态发光点光源移到吉他任意一侧，观察木纹漆面与金属弦钮上的实时高光与地面暖色漫反射。
