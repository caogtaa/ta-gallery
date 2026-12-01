# 虚拟阴影贴图 (Virtual Shadow Maps / VSM)

> **运行模式说明 (`external-only`)**：VSM 依赖 GPU 原子操作标记可见虚拟页、Compute 页表分配、物理页池 LRU 缓存及 GPU-Driven 页级剔除，属于重管线引擎级特性。为了保持主库轻量，本条目不提供浏览器 WebGL2 Demo，而是提供完整的架构契约、横向选型权衡与核心页表查询 HLSL 参考，确保跨梯度选型与 AI Agent 决策信息完整。

## 1. 核心原理与定位

传统 CSM（Cascaded Shadow Maps）受限于整张纹理分配，往往要在覆盖距离与近处纹素精度之间痛苦折中。VSM 将虚拟纹理（Virtual Texturing）思想引入阴影：

1. 为方向光建立多层嵌套的 **Clipmap**，每层拥有 `16384 × 16384` 的虚拟分辨率（划分为 `128 × 128` 个 `128×128 texels` 的虚拟页）。
2. 每帧通过主相机深度缓冲（G-Buffer / Depth Prepass）在屏幕上反推每个像素真正需要的虚拟页，用 Compute Atomic 标记为“请求页”。
3. 页表管理器只为被标记的页分配物理显存块（Physical Page Pool），并利用**跨帧静态页缓存**跳过未变化的静物重绘。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 类型 | 核心职责 |
| :--- | :--- | :--- | :--- |
| 1 | `DepthPrepass / Visibility` | Graphics | 获取屏幕每像素深度与屏幕衍生率（确定目标 Clipmap 层级） |
| 2 | `MarkVirtualPagesCS` | Compute | 按屏幕像素投影到方向光 Clipmap，原子置位可见虚拟页请求掩码 |
| 3 | `AllocatePhysicalPagesCS` | Compute | 对比上一帧缓存，复用静态有效页，从 LRU 池中分配脏页并构建 Page Table |
| 4 | `RenderDirtyShadowPages` | GPU-Driven | 仅对标记为 Dirty 的物理页执行簇/网格剔除与深度光栅化（或软光栅） |
| 5 | `SampleVsmShadow` | Graphics/Compute | 屏幕着色时先查 Page Table 获取物理页坐标，再采样物理页深度执行过滤 |

---

## 3. 关键数学与伪代码

参见同目录 `core/vsm-page-lookup.hlsl.txt`，核心寻址流程为：

```hlsl
// 1. 根据像素到相机的距离选择对应 Clipmap 层级，确保约 1 阴影纹素 ≈ 1 屏幕像素
int clipLevel = ComputeClipmapLevel(worldPos, cameraPos);

// 2. 变换到虚拟 UV [0, 1] -> 虚拟页坐标 (0..127) 与页内偏移 (0..127)
uint2 virtualTexel = uint2(virtualUV * 16384.0);
uint2 vPageCoord   = virtualTexel >> 7;        // / 128
uint2 inPageTexel  = virtualTexel & 127u;      // % 128

// 3. 查 Page Table 得到物理页索引；若当前层未驻留可回退至更粗糙 Clipmap
uint pageEntry = LoadPageTable(clipLevel, vPageCoord);
if (IsPageValid(pageEntry)) {
    uint2 physOrigin = DecodePhysicalPageOrigin(pageEntry);
    float shadowDepth = PhysicalPagePool.Load(int3(physOrigin + inPageTexel, 0));
    ...
}
```

---

## 4. 移动端与后端边界

- **为什么在移动端直接排除**：
  1. 物理页池（通常 64MB~256MB）本身就会挤爆中端手机显存预算；
  2. 多阶段 Compute + Atomics + Indirect Draw 管线在移动驱动上开销大、收益远低于传统 2-Cascade PCF；
  3. 没有类似 Nanite 的微多边形簇剔除，大三角面跨越多个虚拟页会导致严重重复绘制。
- **何时值得投入**：PC / 主机 3A 或中大型写实项目，且管线本身已经具备 GPU-Driven 剔除与现代 DX12 / Vulkan / Metal 后端。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`virtual_page_table_indirection`**：物理页之间**不连续**，跨页边界做 PCF / PCSS 滤波时不能直接偏移物理池 UV，必须对每个偏移后的虚拟坐标重新查 Page Table！
2. **`static_vs_dynamic_page_invalidation`**：静态与动态物体最好分双物理页缓存（Static Cache + Dynamic Overlay），否则一个走动的 NPC 会让整张 128×128 页内所有静态树叶每帧被迫重绘。
3. **`compute_atomic_page_marking`**：屏幕像素密集映射到同一虚拟页时会引发严重原子写入竞争，实战必须先在 Wave/Threadgroup 级去重或先按 8×8 Tile 聚合后再执行全局 `InterlockedOr`。
4. **`gpu_driven_cluster_culling_required`**：若用传统 CPU DrawCall 逐页提交，CPU 开销会彻底崩溃；必须使用 GPU-Driven 多视口裁剪与 `ExecuteIndirect`。

---

## 6. 选型替代建议

- 需要跑在 **Unity URP 跨端/移动端**？请退回 `shadows/pcf-shadow`（配合 2~4 级 CSM + 静态烘焙 Shadowmask）。
- 仅在 **PC 端追求软阴影质感**但不想自研整套虚拟分页管线？请使用 `shadows/pcss-shadow` 配合 CSM。
