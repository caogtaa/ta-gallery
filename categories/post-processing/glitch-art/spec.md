# 故障艺术型后处理 (Glitch Art Suite)

> **Unity 平台移植指引**：本大类完整收录自浅墨（毛星云）的知乎专栏名篇 **[《高品质后处理：十种故障艺术 (Glitch Art) 算法的总结与实现》](https://zhuanlan.zhihu.com/p/148256756)** 以及开源工程 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)**。**移植到 Unity 平台（Built-in PPS v2 / URP）时，请直接参考原工程 `X-PostProcessing/Effects/Glitch*` 下的完整 Shader 与 C# 实现**，在 Unity URP 中只需通过 `FullScreenPassRendererFeature` 或 `RenderGraph` `AddBlitPass` 挂载即可零门槛落地。

---

## 1. 十种故障艺术算法总览（通过右侧「故障艺术子类」实时切换）

故障艺术（Glitch Art）本质上是利用**离散时间量化 + 空间块状/条纹哈希 + UV 错位重采样 + RGB 通道错相分离**，模拟数字解码损坏、显存溢出与老式模拟电视信号干扰：

| 编号 | 子类名称 | 核心视觉特征 | 核心实现机制 |
| :---: | :--- | :--- | :--- |
| 01 | **RGB 颜色分离（RGB Split）** | 画面红/绿/蓝三通道向不同方向错位重影 | 按动态方向向量对 R/G/B 分别偏移 UV 做 3 次采样 |
| 02 | **错位图块（Image Block）** | 大小嵌套矩形块随机错位与色散撕裂 | 双层不同尺度 `floor(uv * blockSize)` 哈希相乘门控偏移 |
| 03 | **错位线条（Line Block）** | 横向细长条带分段错位撕裂 | 高频行索引 `floor(uv.y * lines)` 与段索引组合门控 |
| 04 | **图块抖动（Tile Jitter）** | 交错水平条带周期性左右晃动 | `mod(band, 2.0)` 奇偶交错带叠加正弦与随机门控 |
| 05 | **扫描线抖动（Scan Line Jitter）** | 逐扫描行高频随机水平拉丝错位 | 按像素行哈希后用 `step(threshold, abs(jitter))` 稀疏触发 |
| 06 | **数字条纹（Digital Stripe）** | 显存花屏式彩色数字噪点条块 | 块状哈希门控 UV 位移并混入青/品红高饱和故障伪色 |
| 07 | **模拟噪点（Analog Noise）** | 老电视雪花噪点 + 滚动暗同步条 + 扫描线 | 高频白噪与周期性滚屏同步带叠加 |
| 08 | **屏幕跳跃（Screen Jump）** | V-Sync 失锁导致的画面纵向瞬时跳帧回绕 | `fract(uv.y + jumpOffset)` 间歇性纵向循环滚动 |
| 09 | **屏幕震动（Screen Shake）** | 剧烈高频画面震荡 + 边缘色散 | 帧量化二维随机位移叠加沿位移方向的 RGB 分离 |
| 10 | **波动抖动（Wave Jitter）** | VHS 磁带信号受扰式的正弦波纹扭曲 | 双频正弦波调制水平 UV 偏移并随振幅放大色散 |

---

## 2. 移动端与工程落地要点

1. **按需启用与 Uber-Post 合批**：
   - 故障特效通常只在受击、转场、技能爆发的短时间窗口内激活；`intensity <= 0.001` 时必须在 C# / RenderGraph 侧**直接跳过 Pass**，避免常驻空跑消耗全屏带宽。
   - 若项目已有最终 Uber-Post Pass（Tonemap + LUT），可直接将 RGB Split / Screen Shake / Analog Noise 以宏开关内联进 Uber-Post，实现**零额外 RT 带宽**。
2. **LDR 空间采样与 sRGB 约定**：
   - 故障艺术中的 RGB 分离和伪色叠加在 **LDR 感知空间（Tonemapping 之后）** 视觉对比更可控；移植到 Unity URP 时直接采样 `BlitTexture`（或放在 `AfterRenderingPostProcessing` 阶段），删除原型 Shader 中的 AgX 色调映射即可。
3. **无障碍与防眩晕**：
   - `Screen Jump`、`Screen Shake`、`Image Block` 属于高频强闪烁特效，商业游戏应配合时间衰减包络曲线（爆发 0.15~0.4 秒后迅速回落），并在设置菜单提供“降低屏幕震动/闪烁”选项。

---

## 3. 主要参考信息来源（References）

1. **浅墨（毛星云）** — *《高品质后处理：十种故障艺术 (Glitch Art) 算法的总结与实现》*：[zhuanlan.zhihu.com/p/148256756](https://zhuanlan.zhihu.com/p/148256756)
2. **QianMo / X-PostProcessing-Library**（Unity 原工程完整实现，Unity 移植请直接参考）：[github.com/QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)
