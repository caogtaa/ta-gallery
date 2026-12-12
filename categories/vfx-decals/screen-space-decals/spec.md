# 屏幕空间延迟贴花 (Screen-Space Projected Decals)

## 1. 为什么游戏中的魔法阵、弹孔与焦痕不用“切 Mesh”而用“反推深度”？

在阶梯、斜坡、柱脚交错的复杂场景里，放一张平片 Quad 会一半悬空一半插进台阶里；而运行时用 CPU 对地形三角形做裁剪生成贴合网格又极其昂贵且不支持动态移动物体。

**屏幕空间投影贴花（Screen-Space Projected Decals）**（[screen-space-decal.frag.glsl](./core/screen-space-decal.frag.glsl)）只需画一个 12 三角形的**单位立方体（Unit Cube）**框住目标区域：
1. 在片元阶段读取硬件深度缓冲 `uSceneDepth`，乘以 `uInvViewProj` 反推出当前像素落在不透明模型上的真实世界坐标 $\mathbf{P}_{\text{world}}$；
2. 乘以贴花盒的逆模型矩阵变换至局部空间：$\mathbf{P}_{\text{local}} = \mathbf{M}_{\text{decal}}^{-1}\,\mathbf{P}_{\text{world}}$；
3. 丢弃所有落在单位盒 `[-0.5, +0.5]³` 之外的像素，直接以 `localPos.xz + 0.5` 作为贴花 UV 采样——**无论盒内是 3 级石阶、90° 柱脚还是斜坡，贴花都会像素级严丝合缝包裹上去！**

---

## 2. 三个决定生产级可用性的核心细节

1. **必须渲染立方体背面（`Cull Front` / `THREE.BackSide`）+ 关闭深度测试（`ZTest Always`）**：
   - 若用默认的正面 + 开启深度测试，一旦玩家镜头走进魔法阵包围盒内部，包围盒正面立刻被近裁剪面裁掉，**整张贴花瞬间消失**！
   - 渲染背面 + 关闭深度测试，并在片元中用 `uSceneDepth` 反推判断是否在盒内，确保相机在盒外、盒边、盒内任意角度永不闪灭。
2. **法线夹角防拉丝剔除（`angleStretchFade` — 实验室可一键开关对照！）**：
   - 向下投影的平面贴花在碰到台阶竖壁或石柱侧面时，由于投影射线几乎平行于墙面，贴花纹理会被拉成难看的**垂直条形码拉丝**！
   - 我们在片元中直接利用硬件屏幕导数 `normalize(cross(dFdx(worldPos), dFdy(worldPos)))` 零额外 RT 重建表面法线，当 `|dot(surfN, decalUp)| < cutoff` 时平滑淡出，立刻还你干净利落的阶梯投影！
3. **垂直边界淡出（`boxFadeY`）**：
   - 在 `|localPos.y| ∈ [0.38, 0.50]` 区间做平滑衰减，避免贴花盒上下边缘刚好切过斜面时出现一条突兀硬线。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`vfx_decal_rendering_layer_character_bleed`（项目必踩！）**：屏幕空间贴花默认会糊在包围盒里的**所有不透明深度像素**上——当主角走进 Boss 红色预警圈或爆炸焦痕时，焦痕会被直接印在主角的腿和衣服上！在 Unity URP 中务必开启 **`Use Rendering Layers`**，把场景地表标为 Layer 0、角色标为 Layer 1，让 Decal Projector 仅勾中地表 Layer（或在移动端用 Stencil 标记角色跳过）。
2. **`vfx_decal_angle_stretch_dfdx_artifact`**：用 `dFdx/dFdy` 重建法线在物体剪影边缘（2×2 像素块横跨前景柱子和背景地板）会产生 1 像素法线毛刺；如果项目已开启 G-Buffer 或 `DepthNormals` Pass（如 SSAO 已开启），直接读取 `_CameraNormalsTexture` 可彻底消除 1 像素毛刺。
3. **`water_reversed_z_depth_linearization`**：移植到 Unity URP（DX12/Metal/Vulkan 默认 Reversed-Z）反推世界坐标时，务必使用 URP 内置 `ComputeWorldSpacePosition(screenUv, rawDepth, UNITY_MATRIX_I_VP)`（并在 `!UNITY_REVERSED_Z` 的 Android GLES3 上做 `lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)` 适配）。
4. **DBuffer vs Screen-Space 选型**：若贴花只需要改写颜色/自发光（魔法阵、血迹、焦痕），选轻量 **Screen-Space Decal**；若需要让弹孔/积水同时改写金属度、粗糙度并参与主光法线打光，则需切换 URP **DBuffer Technique**（额外 1~3 张 G-Buffer 带宽，移动端慎用）。

---

## 参考资料

- **Unity URP 官方贴花文档**：[Decal Renderer Feature (Screen-Space & DBuffer)](https://docs.unity3d.com/Packages/com.unity.render-pipelines.universal@17.0/manual/renderer-feature-decal.html)
- **GDC 经典屏幕空间贴花分享**：[Screen-Space Decals in Warhammer 40,000 Space Marine](https://www.slideshare.net/blindrenderer/screen-space-decals-in-warhammer-40000-space-marine)
