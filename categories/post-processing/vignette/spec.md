# 渐晕与暗角型后处理 (Vignette Suite)

> **Unity 平台移植指引**：本大类收录自浅墨（毛星云）开源的 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)** 中的 `Vignette` 算法族。**移植到 Unity（Built-in PPS v2 / URP）时，请直接参考原工程 `X-PostProcessing/Effects/Vignette*` 下的完整实现**；若项目仅需基础暗角，也可直接复用 Unity URP 内置 `Vignette` Volume 组件（已自动合入 `UberPost` 零额外 Pass）。

---

## 1. 渐晕暗角算法族总览（通过右侧「渐晕暗角子类」实时切换）

| 子类模式 | 核心实现 | 典型应用场景 |
| :--- | :--- | :--- |
| **Rapid Vignette** | `pow(dot(centered, centered) * 0.5, p)` 径向压暗 | 电影构图引导、潜行压迫感 |
| **Rapid Color Vignette** | 径向遮罩混合 HSV 氛围色与亮度保留 | 角色低血量红边、中毒紫雾、冰霜冻伤状态 |
| **Aurora Vignette** | 随时间流动的双频正弦彩虹极光色带混合 | 幻想/二次元演出、梦境与技能充能氛围 |
| **Rapid Old TV Vignette** | 桶形畸变 `1 + k * r²` + 4 次方超椭圆电视圆角 + 动态扫描线 | 复古 CRT 电视、录像带回放、监控摄像机 |
| **Chromatic Lens Vignette** | 沿径向向量做 R/G/B 三通道偏移 + 四角暗角 | 广角摄影镜头像差、冲击波边缘色散 |

---

## 2. 移动端合批建议

- **切忌单独开全屏 Pass**：在移动端 TBDR 架构下，单独为了画一个暗角多做一次全屏 RT Blit 极不划算；除需要桶形 UV 扭曲的 `Old TV` 外，其余暗角/极光/色散逻辑均应直接内联到最终 **Uber-Post（Tonemapping + Bloom Composite）** 末尾，实现**零额外带宽**。

---

## 3. 主要参考信息来源（References）

1. **QianMo / X-PostProcessing-Library**（Unity 原工程完整实现，Unity 移植请直接参考）：[github.com/QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)
