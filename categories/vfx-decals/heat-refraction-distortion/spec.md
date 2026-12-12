# 屏幕空间热浪折射与冲击波扭曲 (Heat Haze & Shockwave)

## 1. 屏幕空间扭曲的两大工程核心

1. **熔炉热浪（Noise Gradient Slope）与冲击波（Radial Derivative + RGB 色散）**：
   - 在 [heat-distortion.frag.glsl](./core/heat-distortion.frag.glsl) 中，熔炉热浪对向上滚动的双层湍流噪声求有限差分梯度 `(hX - hC, hY - hC)` 得到连续无接缝的折射法线；
   - 脉冲冲击波环则按径向高斯包络的一阶导数 `-distToRing / ringWidth` 把环前方像素向外推、环后方像素向内拉，并对 `R / G / B` 三通道施加不同倍率的 UV 偏移（`1 + disp`、`1`、`1 - disp`），呈现电影级的棱镜色散冲击感；
   - 偏移量严格按视口宽高比 `aspect` 与距离 `1 / vViewDepth` 衰减，避免靠近镜头或超宽屏下画面撕裂过猛。
2. **前景深度防漏色校验（Foreground Depth Guard — 实验室可一键开关对照！）**：
   - 当热浪羽流位于前景石柱或主角**后方**时，朴素折射直接采样 `screenUv + uvOffset`，极易把**前景石柱边缘的像素错误拉进热浪内部**，形成一圈极其扎眼的拖影鬼影！
   - **标准修复**：在采样 `uSceneColor(refrUv)` 之前，先在 `refrUv` 处查 `uSceneDepth`；若 `refrEyeZ < vViewDepth - 0.04`（说明偏移后的像素比热浪面片**更靠近相机**！），立即回退到未偏移的 `screenUv`！

---

## 2. 移动端优化的黄金架构：共享抓屏 vs 独立 Distortion Buffer

- **千万避坑：每特效一次 `GrabPass`**：在老式 Unity Built-in Shader 里写匿名 `GrabPass {}`，同屏 8 个火球就会触发 8 次整屏 DDR 回写，直接把手机帧率打骨折！
- **主流方案 A（URP 共享 `_CameraOpaqueTexture`）**：全场景仅在所有不透明物体之后抓取 **1 次** `2x Bilinear` 半分辨率 OpaqueTexture（直接省下 75% 带宽！），所有热浪、冲击波与折射水体共用同一张贴图；
- **进阶方案 B（合并 Distortion Vector Buffer）**：若同屏叠加大量全屏扭曲粒子，先把所有扭曲特效以 `Additive` 混合渲染到一张 **1/4 分辨率 `RG8` 扭曲矢量图**，最后用 1 次全屏 Blit 统一偏移主画面——把多次全屏抓屏的 Overdraw 彻底归零！

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`vfx_distortion_foreground_depth_bleed`**：严禁省略 `refrEyeZ < vViewDepth` 的前景深度校验；移植到 Unity URP 时使用 `LinearEyeDepth(SampleSceneDepth(refrUv), _ZBufferParams)` 与 `IN.positionCS.w` 比较。
2. **`water_urp_copy_color_downsampling`**：移动端强烈建议将 URP Asset 的 `Opaque Downsampling` 设为 **`2x Bilinear`**，热浪折射视觉不仅毫无损失，反而因双线性轻微柔化减少锯齿闪烁，同时砍掉 75% 外部内存带宽。
3. **`double_gamma_encoding_in_urp`**：删除片元末尾的 `pow(colLinear, 1/2.2)`（仅用于 Three.js `RawShaderMaterial` 直出 sRGB 画布），Unity URP 管线全程保持 Linear 输出。
