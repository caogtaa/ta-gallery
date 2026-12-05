# 远景八面体代理与抖动淡入 (Octahedral Impostor & Dithered LOD)

## 1. 为什么传统十字公告牌看一眼就穿帮，八面体代理却以假乱真？

传统远景树采用“两片交叉贴图”或“绕 Y 轴朝向相机的单图公告牌”，一旦玩家抬头/俯瞰或太阳移动，树冠就会瞬间露馅、光照僵死。**半球八面体代理（Hemi-Octahedral Impostors，Ryan Brucks / *Fortnite*）** 用两项关键升级彻底改变了远景植被：

1. **8×8 半球八面体多视角映射（64 个视角全覆盖）**：
   - 将树局部空间下的相机方向 $\mathbf{d} = (x, y, z)$（$y \ge 0$）无奇点映射到 $[0, 1]^2$ 网格（覆盖 360° 水平环绕 + 0°~90° 俯视全部角度）：
     $$\tilde{\mathbf{d}} = \frac{\mathbf{d}}{|x| + |y| + |z|}, \qquad \mathbf{u}_{\text{oct}} = \frac{1}{2}\big((\tilde{d}_x + \tilde{d}_z,\; \tilde{d}_x - \tilde{d}_z) + \mathbf{1}\big)$$
   - 在运行时，每个 2-三角形公告牌读取包裹 $\mathbf{u}_{\text{oct}}$ 的 **3 个最近八面体网格帧** 并按三角形重心权重 $(w_1, w_2, w_3)$ 混合——绕树 360° 旋转或拉高俯瞰时呈现出极其丝滑的三维视差，**零视角跳变（Popping）**！
2. **解耦烘焙“无光照 Albedo + 树局部法线/AO”实现动态打光**：
   - 烘焙图集时绝不把死阴影烤进颜色！图集 A 存纯无光照反照率 + Alpha，图集 B 存树局部空间迁移法线 + 冠心 AO；
   - 渲染时把采样出的局部法线按每棵树实例的随机 `yaw` 旋转回世界空间，实时与当前太阳方向 `uLightDir` 计算包裹漫反射与逆光透射（拖动右侧“主光方位角/仰角”滑块，所有 2-三角形远景 Impostor 树实时同步转向受光！）。
3. **4×4 Bayer 抖动跨 LOD 溶解（Dithered Cross-Fade）**：
   - 传统半透明淡入淡出会破坏深度写入并引发森林前后遮挡错乱；使用屏幕像素坐标查 4×4 Bayer 阈值矩阵做 `discard`，可在纯不透明深度管线下把 3D 实体树无缝溶解成 2-三角形八面体代理！

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform / Attribute | 阶段 | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `uImpostorAlbedoAtlas` | FS | `sampler2D` | `1024×1024 RGBA8` (`8×8` 网格) | 无光照反照率（RGB）+ 树形轮廓（A） |
| `uImpostorNormalAtlas` | FS | `sampler2D` | `1024×1024 RGBA8` (`8×8` 网格) | 树局部空间法线（`N*0.5+0.5`）+ 冠心 AO（A） |
| `aInstCenterScale` | VS | `vec4` | `(worldX, worldCenterY, worldZ, radiusScale)` | 每棵远景树的包围球心与缩放半径 |
| `aInstYawFade` | VS | `vec4` | `(yawRad, fadeInAlpha, lodTintFlag, windPhase)` | 树偏航角（用于局部视线与法线旋回）、Bayer 淡入度 |
| `uGridFrames` | FS | `float` | `8.0` (`8×8 = 64` 视角) | 八面体图集单边格数 |
| `uCellRes` | FS | `float` | `128.0` px | 图集单格边长 |
| `uCellPad` | FS | `float` | `8.0` px | 每格四周的**透明留白**宽度：树的包围球只映射到格内 `(uCellRes - 2·uCellPad)` 区域，留白保证双线性与 `log2(uCellPad)` 级 mip 都不会吸进相邻视角 |
| `uDitherFade` | FS | `float` | `1.0` (`0` / `1`) | 开启 4×4 Bayer 屏幕抖动无缝淡入 |
| `uDebugLodTint` | FS | `float` | `0.0` (`0` / `1`) | LOD 着色诊断（青=LOD0 精模 / 橙=LOD1 简模 / 紫=2-三角八面体代理） |

## 3. 关键移植陷阱（向 Unity URP / Unreal 迁移必读）

1. **烘焙相机坐标系与公告牌基向量必须 100% 同源**：
   - 烘焙 `hemiOctToDir(ix/(G-1), iy/(G-1))` 时的正交相机 `up` 向量（尤其是天顶 `dir.y > 0.995` 时的极点回退 `up = (0, 0, -1)`）必须与运行时 Impostor 公告牌顶点着色器的局部基向量完全一致，否则高空俯视时树冠会突然旋转 90°！
2. **单元格留白 + Mipmap 才是防邻帧渗边的完整解**：
   - 只做半纹素内缩（`clamp(cellUv, 0.5/cellRes, 1 - 0.5/cellRes)`）**只对 mip0 有效**；一旦给图集开 mipmap，高级 mip 的纹素跨度会直接跨过内缩量吸进相邻视角。
   - 正确做法：烘焙时把正交视锥放大 `cellRes / (cellRes - 2·pad)`，让树的包围球只占格内区域，四周留 `pad` 像素透明留白；采样时 `inner = pad/cellRes + cellUv · (1 - 2·pad/cellRes)`。这样 `log2(pad)` 级以内的 mip 都安全（`pad = 8` → mip3）。
   - 运行时用**手动 LOD 并封顶**（`clamp(0.5·log2(max(|dUV·res|²)), 0, 3)`）：远景树在屏幕上只有 20~50 px（相对 128 px 单元格缩小 3~6 倍），不封顶会走样，封顶又保证留白仍然隔离邻格。
3. **移动端性能优化选项（3-Frame → 1-Frame）**：
   - 60 米外的极远景树在屏幕中仅占 20~50 像素，完全可以关闭 3-Frame 混合只采 1 个最近八面体格（从 6 次纹理采样直降为 2 次！），画质几乎无损且省掉 66% 片元纹理带宽。
