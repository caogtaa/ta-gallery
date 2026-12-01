# 运行时虚拟纹理与 GPU 细分地形 (RVT & GPU-Driven Tessellation)

## 1. 为什么开放世界最终都走向 RVT + GPU-Driven Terrain？

当你把前 4 项地形增强技巧全部叠在一起时，会遭遇经典的**组合爆炸**：
- 开放世界需要 **8~16 层地表**（超过 4 层触发 AddPass）+ **Height-Blend** + **Triplanar (3×)** + **Hex Anti-Tiling (3×)** + **道路样条与弹坑贴花**；
- 如果每帧在主渲染 Pass 里逐像素实时算完，单像素采样高达 **40~100+ 次**，任何 GPU 都会瞬间崩溃！

**运行时虚拟纹理（Runtime Virtual Texturing, RVT）**的核心哲学是用 **时间局部性（相机每帧移动很慢，98% 地表内容与上一帧相同）** 换取 **主 Pass 恒定 $O(1)$ 成本**：

1. **Feedback Pass（1/4 或 1/8 分辨率）**：
   - 在极低分辨率下输出每个可见地形像素请求的 `(VirtualPageX, VirtualPageY, MipLevel)`，经 `AsyncGPUReadback`（或纯 GPU Compute 去重直方图）送入 LRU 页表调度器。
2. **Page Bake Pass（每帧严格限额 2~4 个物理 Tile）**：
   - 仅对新进入视野或 Mip 升级的缺页，把昂贵的 16 层 Height-Blend + Hex-Tiling + 道路贴花**离屏烘焙**进固定大小的物理缓存图集（Physical Cache Atlas，如 `4096×4096` 存 `16×16` 个带边框填充的 `256×256` 瓦片），同时更新极小的 **Indirection Page Table**（每纹素存 `(physTileX, physTileY, bakedMipLevel)`）。
3. **主渲染 Pass（恒定 $O(1)$ 查表，`core/rvt-terrain-sample.hlsl.txt`）**：
   - 主地形着色器完全不再采样 Splatmap 或 16 层材质！只做 **1 次点采样 Page Table** → 将虚拟 UV 重映射到物理瓦片内部（严格扣掉 Border Padding 防相邻瓦片渗色！）→ **2 次 `SAMPLE_TEXTURE2D_GRAD` 读物理缓存的 Albedo 与 Normal+Rough**。
   - **附赠超级红利**：场景中所有**静态山石、树根、草丛**也可以直接用世界坐标 `worldPos.xz` 采同一张 RVT，实现“石头/草根底部与泥土雪地零接缝融边（Terrain Blending）”！

## 2. 几何端演进：为何放弃硬件曲面细分，转向 Compute + Meshlet？

| 方案 | 细分机制 | 裂缝控制 | 移动端 TBDR 表现 | 现代管线推荐度 |
| :--- | :--- | :--- | :--- | :--- |
| **硬件 Hull/Domain Tessellation (DX11)** | 固定硬件管线按边因子细分 | 需手工对齐相邻 Patch 边因子 | **极差**（片上缓存溢出、Metal 需模拟 Compute、功耗爆炸） | **已逐步淘汰** |
| **CDLOD / Geometry Clipmap** | 四叉树 + 单 Instanced Patch + 顶点 Morph | 数学级零裂缝 | **极佳**（GLES 3.0 通用） | **手游/跨端主力** |
| **Compute Quadtree + SSE + Meshlet / Nanite** | Compute Shader 按屏幕空间像素误差（SSE）分裂 + Hi-Z 遮挡剔除 → `IndirectDraw` / Mesh Shader | 统一边缘误差或 Nanite Cluster DAG | 旗舰机 Vulkan/Metal 逐步落地 | **PC / 主机次世代标配** |

## 3. 核心生产参考代码 (`core/rvt-terrain-sample.hlsl.txt`)

`core/rvt-terrain-sample.hlsl.txt` 提供了可直接接入 Unity URP / Unreal 自定义 HLSL 的完整 RVT 核心采样与反馈管线，涵盖：
- 虚拟 Mip 级别计算（含各向异性与物理页分辨率对齐）；
- Indirection Page Table 解码（自带低清已驻留 Mip 回退，防止镜头瞬切出现黑块！）；
- **Physical Tile Border Padding 重映射**（严格把局部 `frac` 缩进 `[border, tileSize - border]` 并在 `ddx/ddy` 导数中按 `tileInnerSize / atlasSize` 缩放，根治 4×/8× 各向异性滤波跨瓦片渗色！）；
- 屏幕空间误差（SSE）GPU 四叉树细分判据参考函数。

## 4. 关键移植陷阱

1. **物理瓦片必须带 Border Padding（通常 4~8 像素）**：
   - 若直接把 256×256 物理图块紧挨着拼接，硬件双线性/各向异性过滤必然把隔壁完全不相关的地形瓦片颜色吸进来，在地面上划出难看的亮色格子线！烘焙时必须把虚拟范围向外多烤 `border` 像素，采样时把局部 UV 内缩并按有效内宽缩放显式梯度 `ddx/ddy`。
2. **异步回读 2~3 帧延迟与 Fallback Mip 驻留**：
   - `AsyncGPUReadback` 存在 2~3 帧延迟；绝不能等缺页烘焙完才渲染！Page Table 的低级别 Mip（如整张地图的 Top Mip 0/1）必须**常驻物理缓存永不驱逐**，缺页时 Indirection Table 直接指向对应的低清祖先页，实现平滑渐进清晰化（无闪黑块）。
3. **RVT 在 90° 纯垂直悬崖上的固有局限**：
   - RVT 本质仍是顶视 2D 世界 XZ 虚拟空间，对 85°~90° 垂直悬崖依然会拉伸；3A 开放世界（如 UE5 地形）的标准组合是：**地表起伏走 RVT + 陡峭垂直悬崖直接用独立静态崖壁模型（Static Cliff Mesh）叠加并读取 RVT 做底部融边**！
