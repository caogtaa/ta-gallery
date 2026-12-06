# 像素化型后处理 (Pixelize Suite)

> **Unity 平台移植指引**：本大类收录自浅墨（毛星云）开源的 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)** 中的 `Pixelize` 算法族。**移植到 Unity（Built-in PPS v2 / URP）时无需从零编写，请直接参考原工程 `X-PostProcessing/Effects/Pixelize*` 下的完整 Shader 与 C# 代码**；在 Unity URP 中只需通过 `FullScreenPassRendererFeature` 挂载全屏材质即可直接使用。

---

## 1. 几何像素化算法族总览（通过右侧「像素化子类」实时切换）

所有像素化算法的核心均只需 **2 步纯解析运算**：① 将像素坐标 `fragPx = vUv * uResolution` 映射到目标几何晶格的中心 `centerPx`；② 以 `centerPx / uResolution` 执行单次屏幕采样，再按晶格内部有符号距离场叠加网格描边或子像素形态：

| 子类模式 | 晶格拓扑 | 视觉特征与适用场景 |
| :--- | :--- | :--- |
| **Pixelize Quad** | 正交方格 `floor(fragPx / sz)` | 经典 8-bit / 16-bit 像素画、马赛克转场 |
| **Pixelize Hexagon** | 扁顶六边形双格竞争（`s = (1, √3)`） | 有机蜂窝马赛克、科幻能量护盾视野 |
| **Pixelize Hexagon Grid** | 六边形距离场 `max(dot(|p|, n), |p.x|)` + 描边 | 赛博装甲面罩、机甲 HUD、电子蜂窝屏 |
| **Pixelize Diamond** | 45° 旋转曼哈顿方格 `(x+y, y-x)` | 菱形花窗、复古拼布与艺术转场 |
| **Pixelize Circle** | 方格中心圆盘距离截断 | 波普艺术半调圆点、复古印刷质感 |
| **Pixelize LED** | 发光圆点 + R/G/B 垂直子像素条纹 | 户外 LED 巨幕、演唱会/赛博大屏监视器 |
| **Pixelize Triangle** | 奇偶交替对角切分三角形 | Low-Poly 几何拼贴马赛克 |
| **Pixelize Leaf** | 双偏移圆交集（Vesica 叶片轮廓） | 装饰性自然/植物纹样艺术滤镜 |

---

## 2. 移动端与工程落地要点

1. **像素宽高比校准（必查）**：切勿直接对归一化 `uv ∈ [0, 1]` 做 `floor(uv * N)`（会导致宽屏上矩形被拉扁成横条！），必须乘以 `_ScreenParams.xy` 在像素空间做晶格量化，再除以分辨率还原 UV。
2. **动态画面防闪烁**：单点中心采样在相机缓动时，细小高光落入/移出晶格中心会产生明暗跳变；对高品质过场可先对画面做 1 趟 1/2 降采样或开启 `Mipmap` 后再做像素化采样。
3. **色彩空间**：像素化与色阶量化建议在 Tonemapping 之后的 LDR sRGB 空间执行（可与最终后处理合并），移植进 Unity URP 时删除原型 Shader 内的 AgX 映射。

---

## 3. 主要参考信息来源（References）

1. **QianMo / X-PostProcessing-Library**（Unity 原工程完整实现，Unity 移植请直接参考）：[github.com/QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)
