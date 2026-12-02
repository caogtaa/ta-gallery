# 盒投影视差校正 CubeMap (Box-Projected Cubemap Reflection)

## 1. 为什么传统 CubeMap 在室内地板上看起来总是“浮在空中”？

标准环境贴图采样 `texture(uEnvCube, R)` 隐含了一个强假设：**环境位于无穷远处**（例如室外天空与远山）。一旦进入室内展厅或走廊，距离墙壁只有 2~5 米，直接拿反射向量 $\mathbf{R}$ 去采样会导致：
- 墙角与地板交界处的倒影严重错位、不相连；
- 摄像机平移时，地板里的红墙与发光灯条像粘在镜头上一样僵硬滑动。

**Sebastien Lagarde 盒投影校正（Box-Projected Cubemap）** 仅用几条极轻 ALU 指令，就在片元里求出了反射射线 $\mathbf{P} + t\mathbf{R}$ 与房间包围盒 $[\mathbf{B}_{\min}, \mathbf{B}_{\max}]$ 的精确交点：
$$\mathbf{t}_1 = \frac{\mathbf{B}_{\max} - \mathbf{P}}{\mathbf{R}}, \quad \mathbf{t}_2 = \frac{\mathbf{B}_{\min} - \mathbf{P}}{\mathbf{R}}, \quad t_{\text{hit}} = \min\!\big(\max(\mathbf{t}_1, \mathbf{t}_2)\big)$$
$$\mathbf{R}_{\text{box}} = (\mathbf{P} + t_{\text{hit}} \mathbf{R}) - \mathbf{P}_{\text{probe}}$$

> 在实验室中一键关闭/开启 **「启用盒投影视差校正」**，可清晰看到地板上的红墙、蓝墙、发光琥珀/青色灯条与天窗瞬间从漂浮错位精准“吸合”到真实墙脚！

---

## 2. 粗糙度 Mip 映射与零除保护（[box-cubemap.frag.glsl](./core/box-cubemap.frag.glsl)）

- **防轴对齐除零 `NaN`**：当反射向量严格平行于某坐标轴（如 `R.y == 0`）时，直接除以 `R` 在某些移动 GPU 上会产生 `0 / 0 = NaN` 黑点；务必使用带符号安全分母 `safeDir` 保护。
- **感知粗糙度 Mip 曲线**：采用 Unity URP 同款感知非线性映射 `mip = rough * (1.7 - 0.7 * rough) * uMaxMip`，使中等粗糙度抛光石材的模糊过渡比线性映射更贴合 GGX 波瓣。
- **动态局限一眼可见**：请注意画廊中移动的**橙红发光球**——由于环境 CubeMap 是启动时静态烘焙的，地板与铬球里**不会**出现移动发光球的实时倒影（对比 `screen-space-reflections` 即可直观体会静态探针与实时 SSR 的根本取舍）。

---

## 3. 跨引擎移植关键陷阱（Unity URP / UE5）

1. **`gi_box_projection_zero_div_nan`**：在 Unity URP 中，Shader 只要包含 `Lighting.hlsl` 并开启 `#if defined(_REFLECTION_PROBE_BOX_PROJECTION)`，引擎内置的 **`BoxProjectedCubemapDirection(reflectVector, positionWS, unity_SpecCube0_ProbePosition, unity_SpecCube0_BoxMin, unity_SpecCube0_BoxMax)`** 已内置安全求交（且通过 `unity_SpecCube0_ProbePosition.w > 0` 自动判断是否启用盒投影！）。
2. **`gi_cubemap_hdr_decode_rgbm_vs_fp16`**：WebGL2 演示直接采样 `RGBA16F` 线性浮点 CubeMap；移动端 Unity 若压缩为 RGBM/dLDR 格式，必须使用 **`DecodeHDREnvironment(encodedIrradiance, unity_SpecCube0_HDR)`**，否则高光灯条会被截断在 `1.0` 失去 HDR 亮度。
3. **`gi_cubemap_roughness_mip_curve`**：Unity 端务必使用 `PerceptualRoughnessToMipmapLevel(perceptualRoughness)`（对应 `UNITY_SPECCUBE_LOD_STEPS`），不要硬编码 `uMaxMip = 6.0`，以防低配机降 Mip 后读黑。
4. **`double_gamma_encoding_in_urp`**：删除 GLSL 末尾的 `acesLite` 与 `pow(1/2.2)`，Unity URP 保持线性 HDR 输出交由 Post-Processing Tonemapper 统一处理。
