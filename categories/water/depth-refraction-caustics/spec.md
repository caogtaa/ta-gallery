# 深度折射、Beer-Lambert 吸收与水下焦散 (Depth Refraction & Caustics)

## 1. 为什么“清澈浅滩到深蓝海底”不能靠线性 `Alpha` 伪造？

普通透明混合（`mix(bg, waterColor, alpha)`）会把浅水、中水、深水一刀切地蒙上一层均匀灰膜。真实物理水体遵循 **Beer-Lambert 指数吸收定律**：红光在水下穿透不到 2 米即大幅衰减，绿光次之，蓝光穿透最深：
$$\mathbf{T}(d) = \exp\!\left(-d \cdot \boldsymbol{\sigma}_{\text{rgb}}\right), \quad \boldsymbol{\sigma}_{\text{rgb}} \approx (0.52,\; 0.165,\; 0.072)$$
因此只要从硬件深度缓冲求出视线穿过水柱的线性深度 $d = z_{\text{scene}} - z_{\text{water}}$，水底颜色乘以 $\mathbf{T}(d)$ 并与深海散射底色混合，就能在**浅处呈现晶莹剔透的暖沙与绿松石色、深处自然沉入深蓝海渊**。

---

## 2. 四大核心工业技巧（[depth-water.frag.glsl](./core/depth-water.frag.glsl)）

1. **屏幕折射防前景漏色校验（Depth-Leak Guard — 实验室可一键开关对比！）**：
   - 朴素折射用 `refrUv = screenUv + N.xz * strength` 直接采样场景颜色，会导致**伸出水面的石柱/角色腿部像素被错误拉进周围水面**，形成难看的半透明光晕（Bleeding Artifact）。
   - **标准修复**：在 `refrUv` 处再读一次 `uSceneDepth`，若 `refrEyeZ - vViewDepth < 0`（说明采样点在水面**前面**！），立即回退到未偏移的 `screenUv`！
2. **深度反推世界坐标 + 太阳光线投影焦散（World-Space Projected Caustics）**：
   - 利用 `uInvViewProj` 从水下深度直接重建水底点的世界坐标 $\mathbf{P}_{\text{bed}}$，无需给所有水底石头单独写焦散 Shader；
   - 沿太阳光线方向将 $\mathbf{P}_{\text{bed}}$ 投影到水面上方，叠加两层反向滚动的 Voronoi 焦散脊线并施加微小 RGB 色散，让阳光网格精准贴合水下台阶、马赛克砖与斜坡。
3. **自动硬件深度接触泡沫（Depth Contact Foam）**：
   - 只要 `baseWaterDepth < uFoamDepth`，不论是静态海岸斜坡、水中石柱还是**正在游动的红/黄浮球**，都会自动产生随时间拍岸律动的泡沫白边。
4. **水岸线防锯齿羽化**：
   - 在 `baseWaterDepth ∈ [0, 0.06]` 极薄交界带做 `smoothstep` 边缘混合，消除硬切锯齿。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`water_refraction_foreground_depth_leak`**：严禁省略第二次深度校验；务必先用 `refrUv` 检查 `refrWaterDepth >= 0.03`（移动端 `2x Bilinear` 半分辨率 OpaqueTexture 须留微正余量防止边缘渗透，且排除天空像素误采）再决定采纳折射采样或回退 `screenUv`。
2. **`water_reversed_z_depth_linearization`**：WebGL2 为 `[0, 1]` 非反转深度；移植到 Unity URP（DX12/Metal/Vulkan 默认 Reversed-Z）**必须使用 `LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams)`**；而在重建水底世界坐标时，**Android GLES3（`!UNITY_REVERSED_Z`）必须先执行 `deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)` 再传入 `ComputeWorldSpacePosition(uv, deviceDepth, UNITY_MATRIX_I_VP)`**，并对天空深度做早退保护防止 `NaN` 污染焦散！
3. **`water_caustics_world_pos_reconstruct_uv_flip`**：在 `UNITY_UV_STARTS_AT_TOP` 平台，传给 `ComputeWorldSpacePosition` 的 `screenUv` 需遵循 URP `GetNormalizedScreenSpaceUV(IN.positionHCS)` 约定，投影高度差用 `(bedWorldPos.y - vWorldPos.y)` 以适配任意海拔湖面。
4. **`water_urp_copy_color_downsampling`**：移动端在 URP Asset 中开启 `Opaque Texture` 时，强烈建议将 `Opaque Downsampling` 设为 **`2x Bilinear`**（1/4 像素量），折射视觉几乎无损却能省下 75% `CopyColor` 内存带宽。
5. **`double_gamma_encoding_in_urp`**：删除 GLSL 末尾的 `pow(colorLinear, 1/2.2)`（仅用于 Three.js `RawShaderMaterial` 直出 sRGB 画布），Unity URP 管线全程保持 Linear 输出。
