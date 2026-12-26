# 差分高斯与切线流轮廓 (DoG / XDoG / FDoG)

> 综合 Winnemöller et al. (2012) **XDoG**、Kyprianidis & Döllner (2008) **Flow-Based DoG (FDoG)** 与 `awesome-ai-art` 收录线索 `@Acerola_t` 的实时实现，在共享 3D 测试场（`post-stage`）中构建完整 6 Pass 结构张量与流线积分墨线管线，可直接与现有 `post-processing/edge-detection`（Sobel / Scharr / Depth+Normal）卷帘对照。

## 交互说明

- **左键按住拖动**：在视口内开启**原场景透视镜**，实时对比墨线边缘与原始 HDR 几何及高光。
- **相机导航**：按住右键拖动转向，右键 + `WASD`/`QE` 漫游（`Shift` 加速），中键平移，滚轮缩放。
- **模式与中间态诊断**：支持 5 种算法模式（FDoG 切线流钢笔线、各向同性 XDoG、经典无锐化 DoG 基线、水彩漫画叠色、双阈值版画阴影）以及 4 种管线诊断视图（切线流方向场 ETF、原始带通差分信号、经典 DoG vs FDoG 左右分屏）。

---

## 核心技术拆解

### 1. 为什么传统 Sobel 像电子线框，而 XDoG 像手绘钢笔？
传统边缘算子（Sobel/Roberts）只计算 1 像素宽的离散一阶梯度，阈值稍低满屏噪点、稍高线条断裂。**扩展差分高斯（XDoG）** 用两个尺度的高斯模糊（窄核 $\sigma_e$ 与宽核 $k\sigma_e$，通常 $k \approx 1.6$）构造带通响应，并引入锐化权重 $p$ 与连续双曲正切软截断：
$$D(\mathbf{x}) = (1 + p) G_{\sigma_e}(\mathbf{x}) - p \, G_{k\sigma_e}(\mathbf{x})$$
$$T(D) = \begin{cases} 1, & D \ge \varepsilon \\ 1 + \tanh(\varphi \cdot (D - \varepsilon)), & D < \varepsilon \end{cases}$$
这既保留了多尺度边缘的平滑抗噪特性，又允许线条随局部反差自然产生类似钢笔按压的浓淡过渡与阴影块面。

### 2. 结构张量与切线流引导（Structure Tensor ETF + FDoG）
各向同性 XDoG 在平滑渐变边缘仍易产生毛刺与断线。**Flow-Based DoG (FDoG)** 通过三步彻底解决：
1. **结构张量构造与高斯平滑**：用 3×3 Scharr 算子求感知亮度导数 $(I_x, I_y)$，将对称张量 $(I_x^2, I_y^2, I_x I_y)$ 经可分离高斯平滑（$\sigma_c$），求取最小特征值对应的特征向量即**切线流（Edge Tangent Flow, ETF）** $\mathbf{t}$——沿边缘切线方向连续流动；
2. **垂直边缘的一维差分高斯**：沿梯度法线 $\mathbf{g} = (-t_y, t_x)$ 仅在**跨过边缘**的方向执行双高斯差分，既大幅减少采样数又避免沿边模糊；
3. **沿切线流的曲率线积分（LIC, $\sigma_m$）**：沿平滑 ETF 向量双向步进追踪曲线并高斯加权平均 $D(\mathbf{x})$，将破碎短线自动缝合为优雅连贯的手绘长弧线，同时抹平孤立孤点噪点。

### 3. 工程移植与成本优化
- **与 Kuwahara 共享张量**：若项目同时使用 `npr/kuwahara-painterly`，两者可完全共用同一套平滑结构张量 RT，节省 3 个 Pass。
- **HDR 预压缩**：计算结构张量前务必对线性 HDR 亮度做 `hdr / (1 + hdr)` 压缩与近似 Gamma，否则高亮自发光物体（如测试场中的霓虹环与光源球）会导致梯度数值爆炸并淹没普通几何轮廓。
