# GPU 驱动实例化裁剪与微多边形植被 (GPU-Driven & Nanite Foliage)

## 1. 从“数万根草”迈向“百万级无缝开放世界”的架构分水岭

在 `foliage/instanced-blade-grass` 中，单次 DrawCall 绘制 3~5 万根草已绰绰有余；但当开放世界地图扩展到 $4\text{ km} \times 4\text{ km}$、草木总数突破 **100 万~1000 万实例** 时，CPU 逐实例裁切与全量提交必然崩盘。现代 3A 与旗舰开放世界手游统一演进为 **GPU-Driven Compute Culling + Multi-LOD Indirect Draw** 管线：

1. **Pass 1：构建 Hi-Z 深度金字塔（上一帧深度）**
   - 将上一帧硬件深度缓冲逐级降采样（Reversed-Z 取 2×2 **最小深度 `min`** = 最远深度，常规 Z 取 `max`）生成 `1/2 → 1/64` Hi-Z 纹理。
2. **Pass 2：Compute Shader 百万级实例并行裁切（`core/gpu-foliage-cull.compute.hlsl.txt`）**
   - 每线程处理 1 棵树或 1 簇草（`[numthreads(64, 1, 1)]`），零 CPU 介入依次执行 4 级漏斗过滤：
     1. **最大视距裁切**（超出草海渲染半径直接丢弃）；
     2. **6 平面视锥包围球剔除**（立刻过滤掉相机背后与视野外 ~70% 实例）；
     3. **Hi-Z 深度金字塔遮挡剔除**（将包围球投影至上一帧屏幕空间，查对应覆盖 2×2 纹素的 Mip 深度，若完全被近处山丘/城墙挡住则直接剔除）；
     4. **距离 LOD 分流与面积守恒稀释（Stochastic Density Thinning）**：近景写入 `LOD0`（7 顶点弯曲草叶），中远景按确定性哈希丢弃 60%~75% 实例，同时将存活实例的 `widthScale` 放大 $\sqrt{1 / p_{\text{keep}}}$ 保持远景草海视觉覆盖面积恒定，写入 `LOD1`（3 顶点单三角草叶）！
   - 存活实例通过 `InterlockedAdd(_IndirectArgs[lodOffset + 1], 1, dstIdx)` 紧凑写入可见缓冲并累加 `instanceCount`。
3. **Pass 3：零回读 `Graphics.RenderMeshIndirect` 渲染**
   - CPU 全程无需知道本帧实际存活了多少根草！直接发起 2 次固定 `RenderMeshIndirect`（LOD0 + LOD1），GPU 按 Compute 填好的 `IndirectArgs` 精准绘制。

## 2. 为何次世代树冠走向“不透明微多边形（Nanite Foliage）”？

传统高密树木包含数百张互相穿插的 Alpha-Test 叶片，即使有 Hi-Z 遮挡，单棵树内部的 **Alpha-Test Overdraw 依然高达 10~20 层**。UE5 Nanite Foliage 改为对每一片真实立体叶子建模为纯不透明微三角形集群：
- **彻底消灭 `discard` 与透明像素 Overdraw**，远景自动简化为体素/点簇集群；
- **关键红线（WPO 禁用距离）**：如果整座森林的每一棵 Nanite 树都全程开启顶点风动（WPO），会强制虚拟阴影贴图（VSM）每帧重绘全部缓存页导致帧率腰斩！生产中必须设置 **WPO Disable Distance**（通常 25~45 米外冻结树冠顶点动画）。

## 3. 核心生产参考代码 (`core/gpu-foliage-cull.compute.hlsl.txt`)

提供可直接嵌入 Unity 6 URP `renderGraph.AddComputePass` 的完整 HLSL Compute Shader，涵盖：
- 6 平面视锥包围球剔除；
- Reversed-Z 兼容的上一帧 Hi-Z 金字塔 4-Tap 保守遮挡查询；
- 确定性哈希距离密度稀释 + 面积守恒宽度补偿；
- LOD0 / LOD1 双通道 `InterlockedAdd` 紧凑输出与 `IndirectDrawIndexedArgs` 生成。

## 4. 关键移植陷阱

1. **每帧 Dispatch 之前必须先清零 `IndirectArgs[1]`（`instanceCount = 0`）**：
   - 若忘记在 Compute 裁剪前清零上一帧的 `instanceCount`，可见计数会跨帧无限累加直至显存越界崩驱动！Unity 6 RenderGraph 中须通过独立 Reset Compute Kernel（或 `cmd.SetBufferData`）清零并由 RenderGraph 自动插入 UAV 屏障。
2. **上一帧 Hi-Z 在镜头快速甩头时的解遮挡闪现（1-Frame Pop）**：
   - 玩家快速绕过墙角时，原本被墙遮挡的草在上一帧 Hi-Z 中仍被判为不可见，会延迟 1 帧闪现！工业界解法：① 对包围球加保守膨胀并采用 Two-Phase Occlusion Culling（先画上一帧可见物更新本帧深度，再补裁上一帧被剔除物），或 ② 在近景 10 米内关闭 Hi-Z 剔除仅用视锥剔除。
3. **草海阴影与主视图裁剪分离**：
   - 主相机视锥外的树仍可能把影子投进视野内！阴影 Pass 严禁复用主相机的视锥裁剪结果，必须针对主光阴影级联单独执行简化视锥裁剪或放宽范围。
