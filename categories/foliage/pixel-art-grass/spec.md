# 实时 3D 像素风草地与旋转防抖管线 (t3ssel8r Pixel Art Grass)

本条目系统性总结并复现独立技术美术开发者 **t3ssel8r** 的实时 3D 像素风草地与像素稳定渲染管线，核心攻克两大问题：**① 如何在 3D 场景中渲染出宛如手绘像素画的连绵草海**；**② 如何在相机平移与旋转时彻底抑制“像素沸腾（Pixel Boiling / Crawl）”与 Mixel 畸变**。

---

## 1. 从 V1 到 V2：t3ssel8r 像素草的核心演进

1. **V1（早期屏幕空间 GrabPass）的痛点**：
   - 早期做法让草片在屏幕空间直接抓取底层地形的渲染颜色来融色，但在低分辨率像素网格下，镜头一移动草片背后采样到的地形像素就会来回跳变，产生肉眼难忍的**逐帧闪色与边缘穿帮**。
2. **V2（静态地形法线/坐标继承 + GPU 实例化像素草簇，[pixel-grass.vert.glsl](./core/pixel-grass.vert.glsl) & [pixel-grass.frag.glsl](./core/pixel-grass.frag.glsl)）**：
   - **静态底层地形数据继承**：每株草簇实例在生成时直接烘焙其扎根点的**世界坐标 `aInstancePosVariant` 与底层地形法线 `aInstanceNormalScale`**；
   - **地形/草海共用同一套四阶色板（[pixel-terrain.frag.glsl](./core/pixel-terrain.frag.glsl)）**：草簇片元直接用**底层地形法线**去计算完全相同的 4 阶离散卡通光照（冷青绿暗部 → 深翠绿 → 暖草绿 → 阳光嫩黄绿），只通过草尖高度掩码与风浪值把草尖微抬 1 个色阶——草海瞬间与起伏山坡浑然一体，绝不杂乱炸裂；
   - **多变体 8×8 像素精灵图集 + 8 FPS 定格风动**：通过 4 种手工像素图案（3 种草簇 + 1 种像素野花），并将风浪时间与草尖水平位移量化为**整数低分像素步进**，呈现出复古手绘定格动画般的微风麦浪感。

---

## 2. 核心难点攻坚：为什么 3D 像素风在相机旋转时会剧烈抖动？怎么解？

直接把普通 3D 透视相机渲染到 `320×180` 再 `Nearest` 放大，只要稍微拖动或旋转相机，整个画面就会像“沸腾的噪点”一样剧烈蠕动。根源来自三个层面的冲突，本实现用 **四层组合拳** 逐一击破（可在实验室自由拖拽旋转相机，实时切换 3 种模式对照！）：

### 冲突 A：平移抖动 → 正交投影 + 视空间 Texel 网格吸附 + 亚像素补偿
- **为什么首选正交投影（Orthographic）？** 透视投影下近景与远景物体的屏幕移动速度不同，**不存在任何一个全局步长能同时锁死所有深度的像素**；而正交投影是线性的，相机每移动 1 个世界 Texel（`texelSize = orthoHeight / lowResH`），全屏所有深度物体严格平移整数 1 像素！
- **平滑与锁死兼得（Sub-Pixel Blit，[demo.ts](./demo.ts) & [pixel-upscale.frag.glsl](./core/pixel-upscale.frag.glsl)）**：
  1. 在相机局部 `(right, up)` 基底下，将相机位置吸附到整数 Texel 网格：`snapX = round(dot(pos, right) / texelW) * texelW`；
  2. 记录真实浮点位置与吸附位置的余数误差 `err = (pos - snap) / texelSize ∈ [-0.5, +0.5]`；
  3. 用**吸附后的相机**渲染到比目标多 `+2 px` 边框的低分 RT（锁死内部 3D 像素栅格），再在 Pass 2 放大贴到高分屏幕时，将 UV 反向平移 `uSubpixelOffset = err / rtSize`——既做到内部像素 **0 抖动**，又保持 60/144 FPS 丝滑运镜！

### 冲突 B：旋转草叶“Mixel 畸变”与宽窄沸腾 → 草簇锚点 1:1 低分像素锁
- 普通 3D Billboard 在相机旋转时，其中心坐标与四个角点落在低分像素网格的亚像素位置不断变化，导致原本 8×8 像素的草图一会儿变成 7×9、一会儿某一列草叶突然变粗 2 倍或彻底消失（俗称 **Mixel 沸腾**）。
- **解法（[pixel-grass.vert.glsl](./core/pixel-grass.vert.glsl)）**：
  1. 将草根世界坐标投影到 NDC 后，直接吸附到低分 RT 的像素中心：`ndcCenter = floor(ndcCenter * halfRes + 0.5) / halfRes`；
  2. 公告牌宽高严格按**低分 RT 整数像素（`8×8` 或 `16×16` px）**在裁剪空间展开，确保精灵图集中的 **1 个像素永远严格等于低分画布上的 1 个像素**——无论相机如何 360° 旋转，每一簇像素草都棱角分明、绝不忽胖忽瘦！

### 冲突 C：连续旋转导致的斜向几何“像素爬行” → Sharp-Bilinear AA 与离散角步进
- 即使锁死了正交平移与草簇锚点，当相机做**任意连续角度旋转**时，斜向地形/建筑边缘与像素栅格的夹角连续变化，不可避免会出现阶梯状像素跳动（Rotation Pixel Crawl）。业界与 t3ssel8r 常用两种互补方案：
  1. **t3ssel8r Texel-Space 锐利双线性滤波（`computeSharpTexelUv`，[pixel-upscale.frag.glsl](./core/pixel-upscale.frag.glsl)）**：开启低分 RT 的硬件 `LinearFilter`，在放大 Shader 中用 `fwidth(tx)` 计算原生屏幕像素跨过低分像素边界的比例 `clamp((frac - 0.5) / box + 0.5, 0, 1)`——**保持 95% 像素内部如刀切般锐利，仅对 1 原生像素宽的接缝做亚像素过渡**，大幅柔化旋转时的刺眼阶梯跳闪；
  2. **离散角度步进（`15°` / `22.5°` / `45°` 旋转锁定）**：在实验室切换至 **「正交 Texel 锁 + 15° 离散旋转角」**，相机仅停留在干净的离散朝向上，彻底消除连续斜线爬行。

### 额外加分项：低分深度轮廓描边与凸边提亮（t3ssel8r Imgur `qwhbHQq`）
- 在 [pixel-upscale.frag.glsl](./core/pixel-upscale.frag.glsl) 中对低分硬件深度缓冲执行 4 邻域十字差分：在前景与远景深度跃变处压暗形成 **1-texel 像素外轮廓**，在上/左受光折痕处轻微提亮，显著提升低分辨率下的建筑、山坡与草海层次感。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`foliage_pixel_grass_rotation_mixel_boiling`**：移植到 Unity 时，严禁把 8×8 像素草作为普通世界空间大小 Quad 渲染进低分 RT；必须在顶点着色器将草根投影到齐次裁剪空间后按 `_LowResTexelSize` 吸附，并按整数倍低分像素尺寸展开（同时确保低分草图导入设置 `FilterMode = Point`、`MipMap = Off`）。
2. **`foliage_pixel_ortho_texel_snap_subpixel_blit`**：正交相机 Texel 吸附必须在**相机局部基底 `(cam.right, cam.up)`** 中做 `Mathf.Round`，不能在世界 `XYZ` 轴直接取整（否则相机旋转 45° 后立即失效！）；并且低分 RT 必须比目标分辨率多留 `2 px` 边框给亚像素 Blit 偏移，避免屏幕边缘出现 1 像素拉伸黑边。
3. **`foliage_pixel_v2_terrain_normal_inheritance`**：Unity 中建议在离线/启动烘焙草地实例 `StructuredBuffer` 时，直接把 `TerrainData.GetInterpolatedNormal(u, v)` 写入每株草实例数据，草片 Shader 直接用它走与地表完全相同的 Toon Ramp，彻底摆脱高开销且易闪的 `_CameraOpaqueTexture` GrabPass。
4. **`foliage_pixel_sharp_bilinear_linear_filter`**：使用 `computeSharpTexelUv` 时，低分 Color RT 必须设为 **`FilterMode.Bilinear`**（若误设为 `Point`，锐利抗蠕动公式的亚像素插值会完全失效退化回硬锯齿！），而低分 Depth RT 仍须保持 **`FilterMode.Point`** 防止深度边沿插值出伪影描边。

---

## 主要参考资料

- **t3ssel8r 实时 3D 像素风渲染管线开发日志**：[Creating a Pixel Art Scene in Realtime 3D (Imgur)](https://imgur.com/gallery/creating-pixel-art-scene-realtime-3d-qwhbHQq)
- **t3ssel8r 像素草 V2 视频展示**：[Pixel Art Grass Shader V2 (YouTube)](https://www.youtube.com/watch?v=thUXblUXKeU)
- **社区完整复刻教学流程**：[t3ssel8r 风格 3D 像素草流程教学 (Bilibili)](https://b23.tv/yYv15FU)
