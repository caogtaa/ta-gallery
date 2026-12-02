# 网格 A* 与 JPS 跳点寻路 (Grid A* & Jump Point Search)

## 1. 算法架构与核心思想

网格 A\* 是游戏开发中最经典的空间寻路基线：将 40m × 40m 场地离散为 $64 \times 64$（共 $4096$ 格，每格 $0.625\text{ m}$）的扁平字节数组 `costGrid[z * W + x]`（`255` 不可通行、`1` 普通地面、`4` 南侧泥潭减速区）。

本条目在同一份零分配工作区中实现了三种可直接横向切换的变体：

1. **8 邻域加权 A\*（Octile Heuristic）**：使用精确八方向启发式：
   $$h(\Delta x, \Delta z) = \max(\Delta x, \Delta z) + (\sqrt{2} - 1)\min(\Delta x, \Delta z)$$
   单步代价为 `DIR_STEP * costGrid[next]`，可天然避开南侧 `4x` 泥潭代价区。
2. **JPS（Jump Point Search，跳点搜索）**：利用均匀网格的对称性剪枝规则，在水平/垂直/对角方向一路直线“跳跃”直到遇见**强迫邻居（Forced Neighbor）**或终点才入堆。在开阔区域可将 Open 堆入队与弹出次数削减 **60%–85%**，但**原生仅适用于均匀权重的二值通行图**（遇到可变权重泥潭会退化或失去最优性）。
3. **A\* + Supercover LOS 视线拉直**：在 A\* 回溯路径后执行贪心超级覆盖视线检测（Supercover Line-of-Sight），跳过共线和可直视的中间格点，大幅消除 8 方向阶梯折线（锯齿走位）。

---

## 2. 移动端零 GC 与 O(1) 清零工程设计

传统教程写法会在每次 `findPath()` 中 `new PriorityQueue()`、`new HashSet()`、`new Node()`，在手机端每帧 10 次寻路即可制造数十 KB GC 垃圾并触发频繁卡顿。

[grid-astar.ts](./core/grid-astar.ts) 采用严格的 **Data-Oriented 零堆分配结构**：
- **全部工作数组预分配**：`gScore (Float32Array)`、`parent (Int32Array)`、`openStamp / closedStamp (Uint32Array)`、索引化二叉小顶堆 `heapCell + heapF + heapPos`（支持 $O(\log V)$ 原地 `Decrease-Key`，避免重复节点堆积）。
- **O(1) 时间戳清零（Stamp Trick）**：每次搜索仅将整数 `searchStamp++`，判断 `closedStamp[i] === stamp` 即知是否访问过，彻底消除每次寻路前 `Array.Clear(4096)` 的缓存刷洗开销；当 `searchStamp` 逼近 `0xfffffffe` 时执行一次全表回绕清零。
- **防斜向切角（Corner-Cutting Guard）**：斜向移动 `(dx, dz)` 时强制校验 `(cx + dx, cz)` 与 `(cx, cz + dz)` 均可行走，杜绝实体贴着障碍直角卡进墙缝。

---

## 3. CPU 性能特征与移动端落地预算

| 指标 | A* (8-dir 加权) | JPS (跳点剪枝) | A* + LOS 平滑 |
| :--- | :---: | :---: | :---: |
| 搜索图规模 (40×40m) | 4,096 格 | 4,096 格 | 4,096 格 |
| 单次长路径展开节点 | ~450–950 格 | ~45–160 跳点 | ~450–950 格 + LOS |
| 地形加权代价支持 | 完整支持（绕开泥潭） | **不支持**（假定均匀代价） | 支持（受代价阈值保护） |
| 动态障碍更新成本 | **O(1)** 改写格字节 | **O(1)** 改写格字节 | **O(1)** 改写格字节 |
| 分帧预算建议（手游） | 每帧最多 4–8 次寻路 | 每帧最多 12–20 次寻路 | 每帧最多 4–8 次寻路 |

---

## 4. 跨引擎移植关键陷阱（Unity C# Burst / C++）

1. **`nav_zero_gc_hot_path_typed_pool`**：多线程并行寻路（`IJobParallelFor`）时，**每个工作线程必须独享一份草稿区（Per-Worker Scratchpad）**，严禁多个 Job 并发读写同一份 `gScore` / `openStamp`。
2. **`nav_astar_stamp_reset_overflow`**：时间戳计数器若使用 `ushort`（65535），在百人高频重规划场景下几分钟就会溢出撞号，建议使用 `uint` 并保留回绕清零保护。
3. **`nav_grid_diagonal_corner_cutting`**：若障碍物在格子中按实体半径膨胀不足半格，即使加了防切角，平滑后的斜线仍可能擦碰墙角，因此 `buildArenaCostGrid` 需按 `0.72 * agentRadius` 预膨胀障碍。
4. **`nav_jps_uniform_cost_limitation`**：若游戏有泥潭/道路/草丛等加权地形，切勿强套标准 JPS，应改用加权 A\* 或 NavMesh 多边形区域权重。
5. **`nav_time_sliced_replan_budget`**：当同屏有 200+ 单位时，绝不能在单帧为全部单位同步重算 A\*，必须通过环形请求队列做**分帧限流（Time-Slicing）**，或直接升级到 [Flow Field 流场](../flow-field-crowd/spec.md)。
