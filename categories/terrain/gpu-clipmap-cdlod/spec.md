# GPU 几何嵌套环与连续地形 LOD (Geometry Clipmap / CDLOD)

## 1. 为什么开放世界不能用均匀网格？CDLOD 数学原理解析

在千米级地形上，如果全图采用近景所需的 0.25 米顶点间距，仅 $1\text{ km}^2$ 就高达 **3200 万三角形**；不仅爆顶点缓冲，更致命的是远景海量**亚像素微三角形（Sub-pixel Triangles）**会让移动 TBDR GPU 的 2×2 Pixel Quad 利用率跌破 25%！

本条目完整实现了 **Filip Strugar 的 CDLOD（Continuous Distance-Dependent LOD）** + **GPU 实例化嵌套网格** 架构（`core/clipmap-cdlod.vert.glsl`）：

1. **轻量四叉树节点选取（2D XZ 距离一致）+ 单次 Instanced DrawCall**：
   - 将整个 `64 × 64 m` 地形作为四叉树管理（节点尺寸 `64m → 32m → 16m → 8m → 4m`）；每帧仅需 ~0.05ms 遍历，当节点 **2D XZ 包围盒**到焦点的水平距离小于 `splitDist(S) = S × lodFactor` 时细分（**CPU 与顶点着色器必须同用 2D XZ 距离**，切忌混用 3D AABB 距离导致高空飞行视角撕裂！）；
   - 所有选中的叶子节点共享**同一份 `M × M` 静态网格**（如 `16 × 16` 格，`M` 必须为偶数），通过实例属性 `aNodeRect = (originX, originZ, nodeSize, lodLevel)` **仅用 1 次 `drawElementsInstanced` 绘制全图**！
2. **双侧严格零裂缝连续顶点形变（Geomorphing）**：
   - 顶点先对网格坐标取整 `gridInt = floor(aGridCoord + 0.5)` 防止浮点精度下 `mod(1.99999, 2.0)` 爆炸，再计算水平距离 `dist2D = length(baseXZ - uFocusPos.xz)` 与过渡因子 `morph ∈ [0, 1]`（最粗根层级 `lodLevel >= uMaxLodLevel` 禁用形变）；
   - 将所有**奇数行列顶点**（`fract(gridInt * 0.5) * 2.0`）沿偶数父节点方向连续滑动：

$$\mathbf{f} = \operatorname{fract}(\mathbf{g} \cdot 0.5) \cdot 2.0, \qquad \mathbf{g}_{\text{morph}} = \mathbf{g} - \mathbf{f} \cdot \text{morph}$$

- **双侧零 T-Junction 裂缝精确数学定理**：在细节点 $A$（边长 $S$）与粗邻节点 $B$（边长 $2S$）的共享边界上，不仅要保证细侧 $A$ 已经到达 `morph_A == 1.0`，还**必须同时保证粗侧 $B$ 严格保持 `morph_B == 0.0`**（否则粗侧奇数顶点提前滑动脱离细侧偶数顶点就会撕开 T-Junction 裂缝！）。记 `morphStart = alpha * morphEnd`（`morphEnd = 2 * nodeSize * lodFactor`），对于完整 4 子节点分裂的 2D XZ 四叉树，严格无裂缝充要条件为：

$$(2\alpha - 1) \cdot \text{lodFactor} \ge \sqrt{2}$$

  - 取 `alpha = 0.86` 且 `lodFactor >= 2.0` 时，$(2 \times 0.86 - 1) \times 2.0 = 1.44 > \sqrt{2} \approx 1.4142$，双侧 100% 数学零裂缝且相邻节点绝不跨 2 级 LOD！
3. **先 Morph + 半纹素对齐再采高度场（VTF）**：
   - 用形变后的 `morphedXZ` 计算半纹素居中 UV `terrainUv = (normUv * (N - 1) + 0.5) / N`，调用 `textureLod(uHeightNormalMap, terrainUv, 0.0)` 同步读取高度；片元着色器再从高精度法线图读取连续宏法线，使 LOD 切换在光照上彻底隐形。

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform / Attribute | 阶段 | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `aGridCoord` | VS | `vec2` | `[0..uGridSize]` 偶数格整数 | 单 Patch 局部网格坐标（须取整防压缩误差） |
| `aNodeRect` (Instanced) | VS | `vec4` | `(originX, originZ, nodeSize, lodLevel)` | 每个四叉树叶节点的空间包围与 LOD 层级 |
| `uHeightNormalMap` | VS+FS | `sampler2D` | `256×256 RGBA16F` (`LinearFilter`) | 原型打包 `R=height/uMaxHeight, GBA=N*0.5+0.5`（Unity 生产请拆为 `R16_UNorm` + 独立 `RG` 宏法线图！） |
| `uSplatMap` | FS | `sampler2D` | `256×256 RGBA8` | 4 层权重控制图（全零未涂刷像素自动回退层 0 防 NaN） |
| `uAlbedo0..3` | FS | `sampler2D` | `256×256 RGBA8` | 4 层反照率（`RGB`）+ 高度图（`A`） |
| `uNormal0..3` | FS | `sampler2D` | `256×256 RGBA8` | 原型打包切线法线（`RGB`）+ 粗糙度（`A`）（注意 Unity 压缩法线会占用 `.a`！） |
| `uFocusPos` | VS+FS | `vec3` | 主相机位置或巡游焦点 | LOD 中心（ShadowCaster 必须共享主相机焦点，严禁用 `_WorldSpaceCameraPos`！） |
| `uGridSize` | VS | `float` | `16.0` (Low `12` / High `20`，须偶数) | 单 Patch 细分格数 `M` |
| `uTerrainSize` / `uMaxHeight` | VS | `float` | `64.0` / `16.0` 米 | 地形世界尺寸与最大高度 |
| `uHeightMapRes` / `uMaxLodLevel` | VS | `float` | `256.0` / `4.0` | 半纹素对齐分辨率 / 最粗根 LOD（禁用形变） |
| `uLodFactor` | VS | `float` | `2.1` (`2.0 ~ 3.4`) | 四叉树分裂距离倍率（配合 `0.86` 形变起点须 `>= 2.0`） |
| `uEnableMorph` | VS | `float` | `1.0` (`0` / `1`) | 一键开关连续形变（关闭可观察硬跳变与裂缝） |
| `uUvScale` | FS | `float` | `0.24` (`0.10 ~ 0.55`) | 4 层细节贴图世界平铺频率 |
| `uShowGridWire` | FS | `float` | `1.0` (`0` / `1`) | 基于 `fwidth` 的抗锯齿拓扑网格线叠加 |
| `uVizMode` | FS | `int` | `1` (`0=PBR`, `1=LOD环带`, `2=Morph权重`, `3=宏法线`) | 拓扑与形变诊断视图 |
| `uLightDir` / `uCameraPos` | FS | `vec3` | 归一化主光 / 相机世界坐标 | 光照与远距高度混合带宽放松 |

## 3. 关键移植陷阱（向 Unity URP / Unreal 迁移必读）

1. **高度图与宏法线图在生产大世界必须拆分（严禁单张 `R16_UNorm` 读 `.gba`）**：
   - 原型用 `RGBA16F` 合并高度与法线，在 64m 展台上精度充裕；但 500~1000m 开放世界下 FP16 仅 1024 级尾数会出现明显的 0.5m 高度台阶！生产环境应改为 **`R16_UNorm`（16-bit 定点 65536 级高度）+ 独立 `RG8/BC5` 宏法线图**（总计仅 4 BPP，比 `RGBA16F` 还省一半带宽！）。
2. **Unity 法线贴图压缩与粗糙度通道冲突**：
   - 原型 `uNormal0..3.a` 存放粗糙度，但 Unity DXT5nm / ASTCnm 法线贴图会把法线 X 通道存进 `.a`（BC5 下 `.a = 1.0`）！移植至 Unity URP 时必须用 `UnpackNormalScale` 解包法线，并将粗糙度/光滑度改由 `MaskMap.a` 或每层 `half4 _LayerRoughness` 传入。
3. **OpenGL ES 3.0 / 3.1 顶点着色器不支持 `StructuredBuffer`（SSBO）**：
   - `StructuredBuffer<float4> _NodeBuffer` 需 `#pragma target 4.5`（DX11+/Metal/Vulkan）；若面向 Android GLES 3.0/3.1（`GL_MAX_VERTEX_SHADER_STORAGE_BLOCKS == 0`），应改用 `Graphics.RenderMeshInstanced` 搭配每实例 UBO 数组，或把节点列表写入小尺寸 `RGBAFloat` 纹理用 `LOAD_TEXTURE2D` 读取。
4. **网格绕序与 URP 多 Pass 对齐（`ShadowCaster` + `DepthOnly` + `DepthNormals`）**：
   - WebGL2 逆时针 CCW 索引搬到 Unity 左手系需保持 **CW 正面绕序**且保留 `(x,z)→(x+1,z+1)` 对角线；`ShadowCaster`、`DepthOnly` 与 `DepthNormals`（供 URP SSAO / Decal 使用）必须共用同一份 CDLOD 顶点形变与全局主相机 `_CDLODFocusPos`，并在 `RenderParams` 显式设置 `shadowCastingMode = On` 与覆盖 `[baseY, baseY + maxHeight]` 的 `worldBounds`。
