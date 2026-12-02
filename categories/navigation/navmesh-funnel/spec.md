# 导航网格 A* 与漏斗拉直 (NavMesh Poly A* & Simple Stupid Funnel)

## 1. 为什么 3D 商业引擎几乎全部采用 NavMesh 而非网格？

在相同的 $40\text{ m} \times 40\text{ m}$ 战术庭院中：
- **64×64 网格**：包含 **4,096** 个节点，跨场单次 A\* 通常需展开 **400–900** 个格子，且受限于 8 方向离散步长，路径呈阶梯状；
- **凸多边形 NavMesh**：沿着障碍物净空边界精确剖分并合并极大凸多边形后，整张场地仅需 **15 个合并凸多边形**，单次跨场 A\* 仅展开 **6–12 个节点**，速度提升 **30×–50×**，且原生支持 3D 桥梁、室内多层楼板与任意角度行走。

> **原型范围说明**：本条目 `core/navmesh-funnel.ts` 使用轴对齐合并矩形（`minX/maxX/minZ/maxZ`）演示紧凑多边形拓扑与精确 SSFA 漏斗算法；移植到 Recast/Detour 任意三角形/凸 N 边形时，将 `locatePolygon` 替换为边法线 `triArea2 >= 0` 包含判定 + BVH/空间网格加速、将端点钳制替换为最近多边形边投影，A\* 与 Funnel 漏斗拉直内核完全通用。

---

## 2. 两阶段核心算法（[navmesh-funnel.ts](./core/navmesh-funnel.ts)）

### 阶段 A：凸多边形走廊搜索（Corridor A\*）
在多边形邻接图上运行标准零 GC 时间戳 A\*：
- 每条共享边称为 **Portal（传送门线段）**，存储定向端点 `(left, right)` 与中点 `(midX, midZ)`；
- 穿过泥潭多边形时乘以区域权重 `costMultiplier = 4`，因此路径规划会自动权衡“绕北路 / 走中门 / 硬穿南侧泥潭”。

### 阶段 B：Simple Stupid Funnel 漏斗拉直（SSFA）
如果直接连接走廊多边形中心点，角色会在宽阔房间里走出剧烈的“之字形摆动”（可在实验室面板关闭“启用漏斗拉直”直观对比！）。

**SSFA 漏斗算法**仅需一次 $O(L_{\text{corridor}})$ 线性扫描即可拉出走廊内数学上最短的折线：
1. 维护当前漏斗顶点 `Apex`、左边界射线 `Left`、右边界射线 `Right`；
2. 沿走廊依次读取下一条 Portal 的 `(pLeft, pRight)`，用 2D 有向面积判定收窄：
   $$\text{triArea2}(A, B, C) = (B_x - A_x)(C_z - A_z) - (B_z - A_z)(C_x - A_x)$$
3. **收窄右侧**：若 $\text{triArea2}(\text{Apex}, \text{Right}, p_{\text{Right}}) \le 0$，右射线向内收缩；
   - 若未越过左射线（$\text{triArea2}(\text{Apex}, \text{Left}, p_{\text{Right}}) > 0$），更新 `Right = pRight`；
   - **若越过左射线**：说明路径必须紧贴 `Left` 拐弯！输出 `Left` 为拐点，将 `Apex` 重置到 `Left` 并从 `leftIdx` 重新张开漏斗；
4. **收窄左侧**：对称判定并处理越界拐点。

---

## 3. CPU 性能账本与工程组合

| 维度 | 表现 |
| :--- | :--- |
| 搜索图规模 | 15 个合并凸多边形（vs 4,096 网格，缩小 **~273×**） |
| 单次寻路展开节点 | 平均仅 **6–12** 个多边形 |
| 内存占用（500 单位 + 网格） | 约 **145 KB**（含零 GC 路径缓存） |
| 最佳实践组合 | **NavMesh + Funnel（宏观路径） + ORCA / Context Steering（微观避障）** |

---

## 4. 跨引擎移植关键陷阱（Unity / UE5）

1. **`nav_funnel_winding_handedness_flip`（最高频致命坑）**：本库为右手 Y-Up 坐标系（面向 `+X` 时左侧为 `-Z`），`triArea2(Apex, Left, Right) > 0`。移植到 **Unity 左手 Y-Up** 或按不同顶点绕序读取 Recast/Detour Portal 时，若未对齐左右端点顺序或反转 `triArea2` 符号，漏斗会瞬间翻转并穿墙！必须在单元测试中用单拐角 L 形走廊验证拐点输出。
2. **`nav_zero_gc_hot_path_typed_pool`**：将 `NavMeshQueryResult` 移植为 C# `struct`（值类型）并预分配全部走廊/Portal 扁平数组，保证热路径 `GC.Alloc == 0 B`；若道路多边形权重 `< 1.0`，A\* 启发式需乘以 `minCostMultiplier` 维持可采纳性。
3. **`nav_navmesh_clearance_bake_radius`**：Funnel 会让路径紧贴多边形边缘拐点；烘焙 NavMesh 时**必须将静态障碍外扩 `agentRadius`**，否则角色胶囊体会有一半身体嵌进墙角；遇到不可达孤岛目标时须把终点投影到 `bestPoly` 而非直接连向不可达 `(gx, gz)`。
4. **`nav_corridor_agent_offmesh_clamp`**：当角色被局部避障或技能击退推出多边形边缘时，`locatePolygon` 必须带**最近多边形投影回退（Nearest Poly Projection）**，防止返回 `-1` 导致 AI 原地卡死。
5. **`nav_unity_navmesh_offmesh_link_sync`**：在 Unity 中使用原生 `NavMeshQuery`（`UnityEngine.Experimental.AI`）时，由于 `NavMeshQuery` 是带内部状态池的原生容器，**不可在单个 `IJobParallelFor` 中共享或嵌套进 `NativeArray<NavMeshQuery>`**——正确做法是分批调度 $K$ 个独立 `IJob`（每个 `IJob` 持有 1 个 `NavMeshQuery`），用 `JobHandle.CombineDependencies` 合并后统一调用 `NavMeshWorld.GetDefaultWorld().AddDependency(handle)`，防止 NavMesh 卸载或 Carving 时发生野指针崩溃。
