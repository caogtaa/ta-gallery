# 传统 4 通道线性混叠地形 (Linear 4-Layer Splatmap)

## 1. 技术原理与基线定位

传统 Splatmap 地形通过一张低分辨率的 **RGBA 控制图（Control / Weight Map）** 驱动 4 层可平铺地表材质（本测试场固定为：`R = 高山草地`、`G = 鹅卵石泥路`、`B = 层理悬崖岩`、`A = 高山积雪`），并在片元阶段按世界平面坐标 `uv = worldPos.xz * uUvScale` 做线性加权平均：

$$C_{\text{final}} = \sum_{i=0}^{3} w_i \cdot C_i(\mathbf{p}_{xz} \cdot s), \qquad \mathbf{N}_{\text{ts}} = \operatorname{normalize}\!\left(\sum_{i=0}^{3} w_i \cdot \mathbf{N}_i(\mathbf{p}_{xz} \cdot s)\right)$$

本条目作为整个地形技术面的 **Control Baseline（对照基线）**，与后续增强方案共用同一套 `terrain-ridge` 高度场与 4 套程序化 PBR 贴图，方便在卷帘对比中一秒验证每项进阶技巧究竟“解决了什么痛点、付出了什么代价”：

1. **草地与鹅卵石路过渡带**：线性混合会把草地半透明糊在整块石头顶面，形成缺乏真实层次的“塑料雾化过渡”（对比 `terrain/height-blend-terrain`）；
2. **右侧 75°~80° 垂直悬崖岩壁**：纯平面 XZ 投影在几乎垂直的岩面上 $\Delta x, \Delta z \approx 0$，纹理被剧烈拉成难看的竖向橡皮条纹（对比 `terrain/triplanar-cliff-terrain`）；
3. **远方开阔草坡与高原**：单一频率周期平铺在广角俯瞰下产生肉眼可见的棋盘格重复感（对比 `terrain/stochastic-antitiling`）。

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uSplatMap` | `sampler2D` | `256×256 RGBA8` | 4 通道权重控制图 (`R=Grass, G=Cobble, B=Rock, A=Snow`) |
| `uAlbedo0..3` | `sampler2D` | `256×256 RGBA8` | 4 层地表反照率（Alpha 通道预存高度图供进阶方案复用） |
| `uNormal0..3` | `sampler2D` | `256×256 RGBA8` | 4 层切线空间法线（RGB）+ 粗糙度（A） |
| `uUvScale` | `float` | `0.24` (`0.10 ~ 0.55`) | 世界米 → 纹理平铺频率（`0.24` 约每 4.2 米平铺一次） |
| `uNormalStrength` | `float` | `1.0` (`0.0 ~ 1.8`) | 切线空间微表面法线起伏强度 |
| `uDebugMode` | `int` | `0` (`0=正常`, `1=Splat权重`, `2=陡坡拉伸热力图`) | 诊断视图（红色标示纯平面 UV 严重拉伸的陡崖区） |

## 3. 工程取舍与跨引擎移植陷阱

1. **Unity Terrain 超过 4 层的 `AddPass` 灾难**：
   - Unity URP 默认地形 Shader 每个 Pass 最多处理 4 层（1 张 Control Map）。一旦美术在同一个 Terrain Tile 上刷了第 5~8 层，引擎会触发 `Hidden/Universal Render Pipeline/Terrain/Lit (Add Pass)` 以 `Blend One One` **整块重绘地形几何**，直接翻倍顶点/片元与阴影采样开销！移动端务必通过 `Texture2DArray` + Top-3 权重排序或严格约束单块 ≤ 4 层避免 `AddPass`。
2. **权重归一化与 Zero-Weight 采样跳过**：
   - 移动端实际项目中，单像素往往仅有 1~2 层权重大于 0，对 `w_i > 0.004` 做 `if` 分支保护（或离线烘焙每 Tile 激活层索引）可在大面积单材质区域直接省掉 50%~70% 的无效纹理采样（但注意分支内用 `ddx/ddy` 或提前算好 `uv` 导数配合 `SAMPLE_TEXTURE2D_GRAD` 防止边缘 Mip 接缝！）。
3. **Linear 色彩空间对齐**：
   - 本库 WebGL2 原型显式执行 `pow(albedo, 2.2)` 与末尾色调映射 + `pow(1/2.2)`；移植至 Unity URP（Linear 管线）时，Albedo 纹理勾选 `sRGB` 由硬件自动解码，片元直接输出 Linear 颜色并删除手动 Gamma 编码。
