# 噪声溶解、炭化燃烧边与空间擦除 (Noise Dissolve & Burn Edge)

## 1. 为什么高质感溶解不是一句 `clip(noise - t)` 就完事了？

入门级溶解只在 `noise < t` 处丢弃片元并加一条纯色描边，看起来像“塑料贴纸剪洞”。电影与 3A 级溶解（[dissolve-burn.frag.glsl](./core/dissolve-burn.frag.glsl)）依赖四个关键工程细节：

1. **阈值重映射防残留（Threshold Edge Remap）**：
   - 若直接用 `delta = noise - uDissolve`，当 `uDissolve = 0` 时边缘就已经有一圈亮线，当 `uDissolve = 1` 时最大值 `1.0` 处还残留亮斑！
   - 标准做法是将阈值映射为：
     $$\text{threshold} = u_{\text{dissolve}} \cdot (1 + w_{\text{edge}} + w_{\text{char}}) - 0.5\,w_{\text{edge}}$$
     确保 `0.0` 时 100% 完好无亮边、`1.0` 时 100% 彻底消散无噪点残留。
2. **双层燃烧前沿（Charred Ash + HDR Emissive Ramp）**：
   - 紧贴空洞边缘的 `uEdgeWidth` 区间输出 3 阶 HDR 过曝自发光（白金核心 → 炽橙 → 暗红，送入 Bloom 触发辉光）；
   - 紧跟在发光带后方的 `uCharWidth` 区间把未烧到部分的漫反射反照率压暗至 `14%`，模拟**火舌推进前的焦黑炭化带**——立体感瞬间翻倍！
3. **3D Triplanar / 方向性世界空间擦除**：
   - 2D UV 溶解虽然只需 1 次采样，但在复杂角色躯干/环面结的 UV 缝合线处会出现明显裂口；切换为 **3D Triplanar 投影** 或 **方向性世界高度擦除（`heightNorm + noisePerturb`）** 即可彻底消除 UV 接缝！
4. **双面渲染 + 背面闷烧内壁**：
   - 模型烧出孔洞后会露出壳体内部，需开启 `Cull Off`（`DoubleSide`），并在 `!gl_FrontFacing` 时翻转法线并赋予深暗闷烧底色，防止空洞呈现诡异透明穿帮。

---

## 2. 跨引擎移植关键陷阱（Unity URP / ShaderLab）

1. **`vfx_dissolve_shadow_caster_clip_sync`（最经典低级 Bug！）**：
   - 只在 `ForwardLit` Pass 里写 `clip(delta)` 而忘了在 **`ShadowCaster` Pass** 同步采样同一张噪声图并 `clip(delta)`，会导致**角色已经烧没了，地上还留着一个完整的黑色人影**！
2. **`vfx_dissolve_keyword_late_zs_isolation`（移动端 Early-Z 保命红线！）**：
   - 任何包含 `clip() / discard` 的 Shader 在 Arm Mali / Adreno / Apple TBDR 上都会触发 **`has_late_zs_update`**，使硬件 Early-Z 失效！
   - **绝对禁止**在全场景常态角色的标准材质里用 `if (_Dissolve > 0) clip(...)` 常驻 `discard`——哪怕 `_Dissolve == 0`，编译器仍会标记该 Shader 使用了 `discard`！务必用 `#pragma shader_feature_local _DISSOLVE_ON` 编译为独立无 `discard` 变体，仅在角色进入溶解的 1~2 秒内动态开启变体或替换材质！
3. **HDR 自发光与 Bloom 配合**：Unity URP（Linear 渲染管线）下删去片元末端的 ACES 拟合与 `pow(..., 1/2.2)`，直接将 `emissive * 3.5` 输出至 HDR 颜色缓冲即可自动触发管线 Bloom 辉光。
