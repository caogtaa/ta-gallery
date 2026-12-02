# L2 球谐光照探针 (L2 Spherical Harmonics Diffuse GI)

## 1. 为什么 9 个系数就能捕获 99% 的漫反射全局光照？

根据 **Ramamoorthi & Hanrahan (SIGGRAPH 2001)** 的经典证明：朗伯漫反射表面的余弦积分核 $\max(\mathbf{N}\cdot\mathbf{L}, 0)$ 在频域是一个极强的低通滤波器——**前 3 阶（$l = 0, 1, 2$，共 9 个基函数）球谐系数**已经捕获了任意复杂环境漫反射辐照度 **99.2%** 的能量！

本条目在画廊左右两侧实时积分康奈尔红墙、钴蓝墙、顶部天窗、背墙发光灯条与移动橙球生成 **9 阶 L2 球谐探针**，在片元中做空间插值并仅凭 9 项多项式还原任意法线 $\mathbf{N}$ 的反弹光：
$$E(\mathbf{N}) \approx c_0 L_{00} + c_1(L_{1,-1}N_y + L_{10}N_z + L_{11}N_x) + c_2\big(\dots\big)$$

### 三档横向对照（实验室参数一键切换）
| 模式 | 计算成本 | 视觉表现 |
| :--- | :---: | :--- |
| **`0` 常数环境光** | 0 指令 | 白色雕塑背光面死灰扁平，完全缺失空间立体感 |
| **`1` 半球天/地环境光** | 2 指令 | 仅有上下明暗渐变，左红右蓝墙面色溢完全丢失 |
| **`2` L2 球谐探针（推荐）** | ~15 FMA，**0 纹理** | 雕塑左侧泛出温暖红墙反弹、右侧透出冷冽钴蓝反光，开启探针球阵列可直视 3D 空间光场！ |

---

## 2. 球谐振铃（Ringing）与薄墙漏光（Light Leaking）

- **Ringing 负值**：当环境中存在极高亮度的小面积点/面光源时，截断到 L2 的球谐基函数在背光侧可能震荡出负值，产生异常黑斑或互补色光环。工程中必须在展开结果处执行 `max(res, vec3(0.0))` 并在烘焙端施加轻微 **Hanning 窗滤波** 压制 L2 高频权重。
- **薄墙漏光**：经典四面体探针网格仅按空间距离插值，若一堵薄墙两侧一明一暗，角色靠墙站立时会吸进墙另一侧探针的亮光。业界解法包括 **Unity APV（Adaptive Probe Volumes）虚拟偏移** 与 **NVIDIA DDGI Chebyshev 深度方差可见性加权**。

---

## 3. 跨引擎移植关键陷阱（Unity URP / UE5）

1. **`gi_sh_unity_unity_sha_packing_convention`**：Unity URP 已将 9 个球谐系数和基函数常数提前预乘并打包进 **7 个 `float4` 常量**（`unity_SHAr/g/b`、`unity_SHBr/g/b`、`unity_SHC`）。注意本仓 `evalSH9()` 使用的是 **Y-Up 置换基函数**（`sh[6]: 3y²-1`, `sh[8]: x²-z²`）且系数已预除 $\pi$（输出 $E/\pi$，直接乘 `albedo`）。移植到 Unity 时**绝不要手动传 `float3 uSH[9]`**：
   - 仅传统 Light Probes：调用 `SampleSH(normalWS)`；
   - 完整兼容 **Lightmap + Unity 6 APV (Adaptive Probe Volumes)**：声明 `#pragma multi_compile _ PROBE_VOLUMES_L1 PROBE_VOLUMES_L2`，顶点用 `DECLARE_LIGHTMAP_OR_SH` + `OUTPUT_SH4(positionWS, normalWS, viewDirWS, OUT.vertexSH, OUT.probeOcclusion)`，片元用 **`SAMPLE_GI(IN.staticLightmapUV, IN.vertexSH, normalWS)`**（或 `EvaluateAdaptiveProbeVolume`）！`SampleSH(normalWS)` 本身**不**经过 APV 与 Lightmap。
2. **`gi_sh_ringing_negative_clamp`**：若自研管线手动展开 L2 SH，务必在末尾加上 `max(0.0, shColor)` 且开启 Unity 端 `SampleSH` 的 `EVALUATE_SH_MIXED` 顶点/片元混合模式（L0+L1 在片元，L2 在顶点，移动端更省 ALU）。
3. **`gi_sh_thin_wall_light_leaking`**：面向室内多房间场景，开启 Unity 6 **Adaptive Probe Volumes (APV)** 并启用 `Sampling Noise` + `Normal Bias / View Bias` 消除薄墙漏光。
