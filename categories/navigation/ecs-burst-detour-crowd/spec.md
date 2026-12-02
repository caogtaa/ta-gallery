# 多线程集群与 DetourCrowd / Mass 架构 (ECS Burst Crowd)

## 1. 为什么单线程 OOP `NavMeshAgent` 在百人规模就会击穿移动端 CPU？

在 Unity 或 Unreal 的传统面向对象架构中，为每个怪物挂载一个独立 `NavMeshAgent` / `CharacterMovementComponent` 会在 100~300 人规模下遭遇三重 CPU 墙：
1. **Pointer Chasing（指针追踪 L1 Cache Miss）**：每个 `MonoBehaviour` / `Actor` 散落在堆内存中，遍历 300 个对象时 CPU 超过 60% 时间在空等内存拉取；
2. **主线程串行瓶颈**：物理胶囊体检测、寻路回调、避障更新全部塞在单核主线程，其余 5~7 个手机大中核完全闲置；
3. **隐式托管堆 GC**：`NavMesh.CalculatePath`、邻居 `List<Agent>`、协程迭代频繁分配临时数组，造成真机每隔数秒掉帧卡顿。

---

## 2. 工业级万人多核导航的三层流水线

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 1: 宏观路径层（低频 / 异步分帧）                                       │
│   Recast/Detour TileCache + NavMeshQuery (Unity Job) 或 分块 Flow Field     │
│   -> 为每个单位维护本地 Corridor（走廊多边形列表），每帧 O(1) 拉取下一个拐点   │
├────────────────────────────────────────────────────────────────────────────┤
│ Layer 2: 局部避障层（每 FixedUpdate 全核并行）                               │
│   Job 1 [单线程 O(N)] : BuildSpatialHashJob（扁平 CellHeads + AgentNext）    │
│   Job 2 [全核并行]    : SolveOrcaParallelJob（SoA 只读快照 + stackalloc LP） │
├────────────────────────────────────────────────────────────────────────────┤
│ Layer 3: 表现与渲染解耦层（批处理回写）                                       │
│   Job 3 [全核并行]    : IntegrateTransformJob -> Matrix4x4 NativeArray      │
│   GPU Render          : Graphics.RenderMeshInstanced / GPU Skinning         │
└────────────────────────────────────────────────────────────────────────────┘
```

### 为什么 [burst-orca-job.cs.txt](./core/burst-orca-job.cs.txt) 能跑到单线程 Mono 的 10×–20×？
- **SoA 连续内存布局**：位置 `NativeArray<float2>`、速度 `NativeArray<float2>` 全部紧凑连续排列，单条 64 字节缓存行可一次载入 **8 个代理坐标**；
- **`stackalloc` 零堆草稿区**：每个 Worker 线程在自己的栈上直接开辟 24 条 `OrcaLine2D` 与 10 个邻居槽（总计 < 1 KB），0 字节 GC 分配，无需 `NativeArray` 跨线程加锁；
- **双缓冲无锁并行**：所有线程只读上一帧 `Positions/Velocities`，只写 `OutVelocities[index]`，零 Race Condition，直接跑满手机全部性能核；
- **Burst SIMD 编译**：`Unity.Mathematics.float2` 经 LLVM Burst 编译为原生 ARMv8 NEON / x86 AVX2 向量指令，彻底绕过 IL2CPP/Mono 边界检查。

---

## 3. 两大主流商业引擎方案选型对照

| 架构方案 | 宏观寻路核心 | 局部避障核心 | 实测移动端承载规模 (2ms AI 预算) |
| :--- | :--- | :--- | :---: |
| **Unity DOTS / Burst + `NavMeshQuery`** | `NavMeshQuery.BeginFindPath` (C++ Job) | `SolveOrcaParallelJob` (Burst) 或 Flow Field | **1,500 ~ 4,000 单位** |
| **Recast / Detour + `dtCrowd`** | `dtNavMeshQuery` + `dtTileCache` 动态切割 | `dtObstacleAvoidanceQuery` (自适应采样圆盘) | **500 ~ 1,500 单位** |
| **Unreal Engine 5 `MassCrowd`** | `ZoneGraph` 车道拓扑 / NavMesh | `UMassAvoidanceProcessor` (RVO + Standing Force) | **2,000 ~ 10,000+ (PC/主机)** |
| **帧同步 Lockstep 自研集群** | 定点数 Grid / Flow Field (`int32` Q16.16) | 确定性定点数 Context Steering / 简化 RVO | **500 ~ 2,000 单位（100% 跨端一致）** |

---

## 4. 落地自查红线（遵循零 GC 与 Job 安全准则）

1. **`nav_burst_soa_nativearray_dispose`**：所有 `Allocator.Persistent` 容器（`Positions`、`Velocities`、`CellHeads`、`AgentNext`、`Obstacles`）必须在 `OnDestroy()` 中先调用 `lastJobHandle.Complete()`，再逐一 `if (arr.IsCreated) arr.Dispose()`，杜绝原生内存泄漏与退出崩溃。
2. **`nav_unity_navmesh_offmesh_link_sync`**：使用 `NavMeshQuery` 时必须将 `JobHandle` 注册到 `NavMeshWorld.GetDefaultWorld().AddDependency(handle)`，防止主线程同时卸载/更新 `NavMeshSurface` 导致底层野指针。
3. **`nav_fixed_timestep_determinism`**：若用于联机帧同步，请将 `[BurstCompile(FloatMode.Fast)]` 改为 **`FloatMode.Deterministic`**，或对核心数学替换为 `Fix64` / Q16.16 整型定点数。
