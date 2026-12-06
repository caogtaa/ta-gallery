# 边缘检测型后处理 (Edge Detection Suite)

> **Unity 平台移植指引**：本大类收录自浅墨（毛星云）开源的 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)** 中的 `EdgeDetection` 算法族，并补充了 `Depth + Normal` 几何轮廓对照模式。**移植到 Unity（Built-in PPS v2 / URP）时，请直接参考原工程 `X-PostProcessing/Effects/EdgeDetection*` 下的完整 Shader 与 C# 实现**；在 Unity URP 中使用 `Depth + Normal` 时可直接通过 `ConfigureInput(ScriptableRenderPassInput.Depth | Normal)` 复用内置缓冲。

---

## 1. 边缘检测算法族总览（通过右侧「边缘检测子类」实时切换）

| 子类模式 | 卷积核与采样数 | 核心特征与对比 |
| :--- | :---: | :--- |
| **Roberts / Roberts Neon** | $2\times 2$ 交叉对角（**4 taps**） | 采样最少、速度最快，对细锐 45° 边响应敏感但抗噪性弱 |
| **Sobel / Sobel Neon** | $3\times 3$ 权重 `[1, 2, 1]`（**8 taps**） | 业界最经典平衡算子，兼具一定平滑抗噪与清晰梯度 |
| **Scharr / Scharr Neon** | $3\times 3$ 权重 `[3, 10, 3]`（**8 taps**） | 与 Sobel **完全相同开销**，但在倾斜/对角线边缘具备更高的旋转不变精度 |
| **Depth + Normal** | 深度 + 视图法线交叉（**9 taps**） | **对照基准**：观察场景右侧的**棋盘格测试板**——颜色算子会把棋盘花纹全部描出，而 Depth+Normal 只勾勒真实 3D 物体轮廓 |

---

## 2. 移动端与 Unity 移植要点

1. **优先用 Scharr 替代 Sobel**：两者都是 8 次邻域采样、ALU 成本几乎一致，但 Scharr 的 `[3, 10, 3]` 核能显著减轻斜线边缘断续。
2. **颜色边缘 vs 几何边缘选型**：
   - 做“赛博扫描 / 全息线框 / 艺术滤镜”选 **Scharr Neon / Sobel Neon**（零 DepthNormals Prepass 开销，且连发光霓虹灯带都能勾出炫彩流光）；
   - 做“二次元角色/建筑常规描边”必须用 **Depth + Normal**（详见 [npr/screen-space-outline](../../npr/screen-space-outline/spec.md)）。
3. **Unity Reversed-Z**：若启用 `Depth + Normal` 模式，深度线性化务必改用 Unity 内置 `LinearEyeDepth(rawDepth, _ZBufferParams)`。

---

## 3. 主要参考信息来源（References）

1. **QianMo / X-PostProcessing-Library**（Unity 原工程完整实现，Unity 移植请直接参考）：[github.com/QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)
