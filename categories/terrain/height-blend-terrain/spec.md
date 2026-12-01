# 高度混合与细节融合地形 (Height-Based Splat Blending)

## 1. 核心原理：为什么线性混合像“糊泥”，高度混合却逼真？

现实世界中，草皮不会像半透明塑料膜一样均匀糊在鹅卵石顶部，而是顺着泥土缝隙钻出来，石块凸起的部分依然干爽坚硬。**高度混合（Height-Based Splat Blending，GDC Mishkina / Unreal `HeightLerp` / Unity HDRP Terrain）** 用极小的 ALU 代价还原这一物理规律：

1. **零新增采样的通道打包**：将每层的灰度高度图 $h_i \in [0, 1]$ 打包进 `Albedo.a`（或 Unity MaskMap 的 `B` 通道）——鹅卵石顶面 $h \approx 0.90$、石缝砂浆 $h \approx 0.10$。
2. **防零权重渗漏的高度竞争公式**：
   - 若直接写 `s_i = h_i + w_i`，当某像素 `w_cobble == 0`（纯草地）但石块高度 `h_cobble = 0.95`、草沟高度 `h_grass = 0.25` 时，石块会错误地“渗漏”出来！
   - 我们采用 $C^1$ 连续的零权重门控竞争分数：

$$s_i = w_i + h_i \cdot \operatorname{smoothstep}(0.0,\; 0.12,\; w_i)$$

$$m = \max(s_0, s_1, s_2, s_3) - \Delta_{\text{depth}}, \qquad b_i = \max(s_i - m,\; 0.0) \cdot \mathbf{1}_{w_i > 0.001}$$

$$\tilde{w}_i = \frac{b_i}{\sum_{k=0}^{3} b_k}$$

- 当 $\Delta_{\text{depth}} \to 0.04$ 时，过渡极其锐利：石块高点 100% 显示石材，石缝低谷 100% 长出青草；
- 当 $\Delta_{\text{depth}} \to 0.50$ 时，退化为柔和的近似线性过渡；
- 随相机距离平滑增大 `effectiveDepth = mix(uBlendDepth, max(uBlendDepth, 0.22), distFade)`，消除远景高频切换带来的闪烁锯齿！

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uUvScale` | `float` | `0.24` (`0.10 ~ 0.55`) | 世界米 → 纹理平铺频率 |
| `uBlendDepth` | `float` | `0.11` (`0.02 ~ 0.50`) | 高度竞争带宽（越小接缝越锐利，0.5 近似退回线性） |
| `uEnableHeightBlend` | `float` | `1.0` (`0` / `1`) | 一键开关高度混合对比线性混叠 |
| `uMacroVariation` | `float` | `0.35` (`0.0 ~ 0.85`) | 程序化低频宏观色相/明暗微扰强度（零纹理采样） |
| `uCreviceAo` | `float` | `0.35` (`0.0 ~ 0.80`) | 基于胜出层高度的微缝环境光遮蔽压暗 |
| `uNormalStrength` | `float` | `1.1` (`0.0 ~ 1.8`) | 切线空间微表面法线起伏强度 |
| `uDebugMode` | `int` | `0` (`0=正常`, `1=混合后高度图`, `2=高度竞争胜出层`) | 实时诊断高度接缝分布 |

## 3. 工程取舍与跨引擎移植陷阱

1. **防零权重渗漏（头号常见 Bug）**：
   - 千万不要用教程里简化的 `max(h + w - ma, 0)`！在 4 层权重中只要有一层为 0、另一层高度偏低且 `depth > 0.25`，就会出现“无中生有”的斑点渗漏；必须加上 `smoothstep(0, 0.12, w)` 门控与 `step(0.001, w)` 保险。
2. **Unity URP / HDRP 对接**：
   - Unity Terrain Layer 的 `Mask Map` 默认格式为 `R = Metallic, G = AO, B = Height, A = Smoothness`；直接读取 `mask.b` 作为高度图即可无缝复用 Unity 原生 Terrain 资产工作流，无需额外自制贴图。
3. **远景高频闪点抑制**：
   - 极窄的 `uBlendDepth`（如 `0.03`）在近处像刀刻般锐利，但在 30 米外会因为子像素高度跳变引发 Mipmap 抗锯齿不足的闪烁；随 `dist` 平滑放宽有效 `blendDepth` 并微降远距法线强度是 3A 地形标准修补手段。
