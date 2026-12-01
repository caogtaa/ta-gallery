# 异质多散射体积雾 (Heterogeneous Multi-Scatter Volumes)

> **运行模式说明 (`external-only`)**：异质体积雾（如 UE5 Heterogeneous Volumes / OpenVDB 局部浓烟与云雾耦合）依赖数十 MB 级稀疏 3D 流体资产、每帧自阴影透射率体积缓存与多阶段 Compute 管线。为保证主库轻量化，本条目不托管二进制 VDB 与浏览器 Demo，而是提供完整工程权衡、Pass 拓扑与核心多重散射 HLSL 参考。

## 1. 核心原理与定位

常规全局 Froxel 雾假设介质较稀薄、只需计算**单次散射（Single Scattering）**。但面对浓烟、沙尘暴、厚重云团或局部爆炸火焰时，单次散射会让厚雾内部迅速变成死黑团块。异质多散射体积管线引入三项关键升级：

1. **稀疏 3D 体素表达（Sparse Volume Texture / Brick Pool）**：仅为空白以外的有效区域分配 `8×8×8` 体素砖块，存储高分辨率密度、速度与自发光温度场。
2. **体积自阴影（Self-Shadowing Transmittance）**：沿主光方向向光源做二级步进或预计算 `Transmittance Volume`，让浓雾团块内部也能互相投射立体暗部。
3. **多重散射近似（Multi-Scattering Octaves，Wrenninge / Frostbite 方案）**：用 2~4 个衰减八度叠加更宽泛的各向异性相位函数（$a^n$ 能量衰减、$b^n$ 消光衰减、$c^n$ 相位各向异性衰减），以极小额外代价模拟光线在厚介质内多次弹射的柔和透亮质感。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 类型 | 核心职责 |
| :--- | :--- | :--- | :--- |
| 1 | `StreamSparseVolumeBricks` | Async / Upload | 按相机距离流送 OpenVDB / SVT 稀疏密度砖块 |
| 2 | `BuildSelfShadowTransmittanceCS` | Compute | 沿主光源方向为活跃局部体积构建透射率自阴影 3D 缓冲 |
| 3 | `HeterogeneousRaymarchCS` | Compute | 按 AABB 边界步进，结合自阴影与多散射八度积分辐射率 |
| 4 | `TemporalReprojectVolumeCS` | Compute | 用上一帧 ViewProj 重投影并做 Neighborhood Clamping 抑制拖影 |
| 5 | `CompositeWithGlobalFroxel` | Raster/Compute | 与场景深度及全局 `fog/froxel-volumetric-fog` 正确按前后次序合成 |

---

## 3. 关键数学与伪代码

参见同目录 `core/heterogeneous-multiscatter.hlsl.txt`（Wrenninge 多重散射八度近似）：

$$L_{\text{multi}} = \sum_{n=0}^{N-1} a^n \cdot \Phi(g \cdot c^n, \cos\theta) \cdot e^{-\tau_{\text{sun}} \cdot b^n}$$

其中典型经验系数为：$a = 0.5$（亮度衰减）、$b = 0.5$（消光减弱，模拟多次散射穿透更深）、$c = 0.5$（各向异性趋近各向同性）。

---

## 4. 移动端与后端边界

- **为什么移动端不适用**：稀疏体素页表随机访存 + 视线/光照双步进 + 动辄上百 MB 的 VDB 帧序列会迅速耗尽移动端显存与热功耗预算。
- **工程替代方案**：
  - 移动端/跨端常规全局雾与光柱：退回 `fog/froxel-volumetric-fog`（旗舰机）或 `fog/analytical-height-fog`（主流机）；
  - 移动端局部浓烟/爆炸体积感：优先采用 **6-Way Lightmap（六向光照贴图）Flipbook 粒子 + 软粒子深度淡出**，以不到 1/20 的开销获得 80% 的视觉立体感！

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`sparse_voxel_tree_indirection`**：稀疏体素跨越空砖块（Empty Brick）时必须做大步长空域跳过（Empty Space Skipping），否则绝大多数采样都浪费在密度为 0 的空气上。
2. **`multi_scattering_octave_energy_balance`**：多散射八度叠加若未配合材质反照率 `albedo < 1.0` 与能量归一化，极易在强太阳光下爆亮发白。
3. **`temporal_froxel_reprojection_ghosting`**：快速挥动镜头或高速移动烟雾时，固定 `0.9` 历史权重会拖出明显残影，需结合运动矢量重投影与方差裁剪（Variance Clamping）。
4. **`compute_shader_3d_uav_barriers`**：自阴影体积写入与主步进读取之间必须显式插入 UAV Barrier。
