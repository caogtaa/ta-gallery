# 图像模糊型后处理与景深 (Image Blur & Bokeh DoF)

> **Unity 平台移植指引**：本大类收录自浅墨（毛星云）的《高品质后处理：十种图像模糊算法的总结与实现》与开源库 **[QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)**，并合并了本库原有的物理散景景深（Bokeh DoF）。**移植到 Unity（Built-in PPS v2 / URP）时无需从零重写，请直接参考原工程 `X-PostProcessing/Effects/` 下的 `Blur` 系列 Shader 与渲染器实现**（Unity 6 URP 下仅需按 RenderGraph 规范迁移 `Blitter.BlitTexture` 与 `RTHandle` 申请）。

---

## 1. 算法族全景总览（通过右侧「图像模糊子类」切换）

本大类将所有实时图像模糊算法按**管线拓扑与应用场景**统一整合为 11 个可实时对比的子模式：

| 子类模式 | 核心原理 | Pass / 采样特征 | 典型用途与移动端建议 |
| :--- | :--- | :--- | :--- |
| **`bokeh-dof` 物理深度散景景深** | 薄透镜有符号 CoC + 黄金角旋转 Vogel Disk + 前后景防串色保护 | `CoC Pass` + 16~40 tap Gather | 过场特写、角色展示、拍照模式（移动端须半分辨率） |
| **`dual-kawase` 双重金字塔模糊** | 逐级 1/2 降采样（5-tap）+ 逐级上采样（8-tap Tent） | `2M` Pass，总面积 `< 1/3` 屏 | **移动端大半径模糊性价比之王**（UI 背景、柔光、低耗伪景深） |
| **`kawase` Kawase 迭代模糊** | 每轮迭代按 `offset = i + 0.5` 做 4-tap 对角双线性采样 | `N` Pass × 4 taps | 中大半径背景模糊，4 轮以上逼近高斯分布 |
| **`gaussian` 分离轴高斯模糊** | 将 2D $K\times K$ 卷积拆为水平 + 垂直两趟 1D 卷积 | `2N` Pass × 5 taps（双线性优化） | 经典平滑无振铃，但极大半径需多轮迭代，不如 Dual Kawase 省 |
| **`box` 方框均值模糊** | 4-tap 对角双线性等权平均（近似 $4\times 4$ 盒滤波） | `N` Pass × 4 taps | 极低 ALU，但单轮存在明显方形拖影，常需迭代 2~3 次 |
| **`bokeh` 全屏散景模糊** | 全屏均匀半径黄金角 Vogel 螺旋盘采样 + 高光加权 | 单 Pass × 16~40 taps | 柔和摄影散景与高光圆斑，带宽消耗高 |
| **`tilt-shift` 移轴微缩模糊** | 按屏幕水平带距离 `abs(uv.y - center)` 调制模糊半径 | 单 Pass 区域遮罩 + 散景 | 城市/战棋“小人国”微缩景观效果 |
| **`iris` 光圈聚焦模糊** | 按屏幕中心椭圆半径调制外围虚化 | 单 Pass 径向遮罩 + 散景 | 人物/道具中央聚焦、弹窗背景柔焦 |
| **`grainy` 粒状噪点模糊** | 每像素随机哈希采样圆盘，保留胶片颗粒噪点质感 | 单 Pass × 8~20 taps | 风格化胶片、梦境、受击噪点模糊 |
| **`radial` 径向速度线模糊** | 沿像素到画面中心向量线性步进平均 | 单 Pass × 16~32 taps | 冲刺加速、技能爆发、冲击波与径向光束 |
| **`directional` 方向线性模糊** | 沿指定角度 `uBlurAngleRad` 双向线性采样 | 单 Pass × 16~32 taps | 镜头运动模糊、星芒/拉丝眩光（Glare） |

---

## 2. 核心数学速览

- **Dual Kawase 下采样（5-tap）与上采样（8-tap Tent）**：
  $$\text{Down}(p) = \frac{4 I(p) + \sum_{\pm} I(p + (\pm d_x, \pm d_y))}{8}, \qquad \text{Up}(p) = \frac{2\sum_{\text{diag}} I + \sum_{\text{cardinal}} I}{12}$$
- **物理薄透镜有符号弥散圆（Signed CoC）**：
  $$\text{CoC} = \operatorname{clamp}\!\left(\frac{z - D_{\text{focus}}}{\max(z, 0.25)} \cdot \frac{D_{\text{focus}}}{R_{\text{focus}}},\; -1,\; +1\right)$$
  负值表示近景前景虚化（允许柔和溢过合焦边缘），正值表示远景虚化（通过 `sCoc > centerCoc ? min(sRad, centerRad) : sRad` 严格防止背景亮斑渗透到合焦主体轮廓上）。

---

## 3. 移动端边界与 Unity 移植说明

1. **直接复用 Unity 原工程**：
   - `QianMo/X-PostProcessing-Library` 已内置全部 10 种模糊算法的完整 Unity Shader（`.shader`）与 C# Volume 控制器；
   - 若目标为 **Unity URP（URP 14 / Unity 6 RenderGraph）**，仅需将原 PPS v2 的 `PostProcessEffectRenderer` 壳替换为 `ScriptableRenderPass` + `Blitter.BlitTexture`，核心采样 Kernel 代码可直接保留复用。
2. **带宽优先级铁律**：
   - 只要不需要真实光学圆斑或物理景深，**90% 的移动端大半径模糊场景都应首选 `Dual Kawase Blur`**；
   - `Bokeh DoF` 在移动端必须将 `CoC + Color` 降至 1/2 分辨率打包为 `RGBA16F` 再执行 Gather。
3. **跨平台注意事项**：
   - `bokeh-dof` 深度线性化在 DX11/Metal/Vulkan Reversed-Z 平台务必改用 Unity 内置 `LinearEyeDepth(rawDepth, _ZBufferParams)`；
   - 移植进 Unity Linear 管线时删除原型 Shader 末尾的手动 AgX sRGB 编码，交由 URP Uber-Post 统一色调映射。

---

## 4. 主要参考信息来源（References）

1. **浅墨（毛星云）** — *《高品质后处理：十种图像模糊算法的总结与实现》*：[zhuanlan.zhihu.com/p/125744132](https://zhuanlan.zhihu.com/p/125744132)
2. **QianMo / X-PostProcessing-Library**（Unity 完整源码工程）：[github.com/QianMo/X-PostProcessing-Library](https://github.com/QianMo/X-PostProcessing-Library)
3. **Marius Bjørge (Arm, SIGGRAPH 2015)** — *Bandwidth-Efficient Rendering*（Dual Kawase Blur 移动端金字塔架构原典）
