# 互惠速度障碍避障 (ORCA / RVO2 Local Avoidance)

## 1. 为什么 ORCA 能解决狭道迎面“人行道左右互让”？

当两个智能体迎面相向而行时，如果采用单纯的反应式斥力或速度障碍（VO）：
- 第 $t$ 帧：双方同时向右大幅闪避；
- 第 $t+1$ 帧：双方发现前方已无碰撞风险，又同时切回直线；
- 第 $t+2$ 帧：再次迎面撞上，陷入剧烈高频震荡（Reciprocal Dance）。

**ORCA（Optimal Reciprocal Collision Avoidance / RVO2，van den Berg et al.）** 的核心洞见极其优雅：
- 计算双方在时间视界 $\tau$（`timeHorizon`，默认 `2.2 s`）内不发生碰撞的**截断速度障碍锥（Truncated Velocity Obstacle）**；
- 求出把当前相对速度 $v_A - v_B$ 推出障碍锥所需的**最小速度修正矢量 $u$**；
- **互惠平分责任（Reciprocity）**：代理 A 只承担 **$0.5 u$** 的修正量（相信对方也会对称承担另一半 $0.5 u$），以此构造一条半平面可行域约束：
  $$\text{ORCA}_{A|B}^\tau = \left\{ v \;\middle|\; \left(v - \left(v_A + \tfrac{1}{2}u\right)\right) \cdot \hat{n} \ge 0 \right\}$$
- **静态墙体特殊规则**：墙体不会为你让路，因此静态/动态障碍物约束必须由代理承担 **$1.0 u$** 的全额责任，并作为不可违背的硬约束排在半平面列表最前端！

---

## 2. 增量 2D 线性规划与稠密人群 LP3 回退（[orca-rvo2.ts](./core/orca-rvo2.ts)）

收集自身周围最近 $K$ 个邻居（通过零 GC 空间哈希 + 原地插入排序，默认 $K \le 10$）构造出全部半平面后，在最大速度圆盘 $\|v\| \le v_{\max}$ 内求解离期望速度 $v_{\text{pref}}$ 最近的合法速度 $v_{\text{new}}$：

1. **`linearProgram2` + `linearProgram1`**：逐条检查半平面约束；一旦当前最优速度违背第 $i$ 条半平面，便沿第 $i$ 条直线执行 1D 区间裁剪（`[tLeft, tRight]`），总均摊复杂度仅 $O(K)$；
2. **`linearProgram3`（稠密人群生命线）**：在 400 人挤入 5.2m 窄门时，所有半平面的交集经常变成**空集**（无严格无碰撞解）。若直接返回 `(0, 0)` 会瞬间导致整群卡死；**LP3** 将问题投影到半平面角平分线上，在严格满足静态墙体硬约束的前提下，最小化对其他邻居的最大穿透距离，从而保证极高密度下**零 NaN、零炸飞、持续柔顺挤压通行**！

---

## 3. CPU 性能与多核并行天然优势

ORCA 有一个令引擎架构师非常着迷的架构特性——**双缓冲无锁并行（Embarrassingly Parallel）**：
- 计算代理 $i$ 的所有半平面与 LP 时，**只读取上一帧全部代理的只读快照 `(posOld, velOld)`**，并只写入 `outVel[i]`；
- 因此 500 个代理的 ORCA 求解彼此之间**零数据竞争**，可直接装入 Unity `IJobParallelFor` + Burst SIMD，在 4–8 核手机处理器上轻松获得 **8×–16×** 加速！

---

## 4. 跨引擎移植关键陷阱（Unity C# Burst / C++）

1. **`nav_orca_infeasible_lp3_fallback`**：千万不要省略 `linearProgram3`！很多简版 ORCA 教程只写到 LP2，在 10 人测试时表现正常，一到真机 100 人过窄门就会出现集体原地冻结或 `NaN` 瞬移。同时若在墙体硬约束阶段即无解（尖角夹逼或深嵌），LP3 必须将 `lockedObst` 放宽为 `0` 以最小化最大墙体穿透，绝不可直接回退到原始 `prefVel` 穿墙！
2. **`nav_orca_static_wall_full_responsibility`**：静态障碍/墙体的 ORCA 半平面必须先于代理半平面插入，并把 `numObstLines` 传入 LP3；穿透推离速度必须钳制在 `< MaxSpeed`（如 `0.92 * MaxSpeed`）内防止 LP1 判别式为负，且中心嵌进 AABB 时必须沿最近边面法线弹出而非 `continue` 跳过。
3. **`nav_spatial_hash_cell_size_2r`**：空间哈希单格边长应 $\ge$ `neighborDist` 以锁定最优 $3 \times 3$ 扫描；代码中必须按 `cellRad = max(1, ceil(neighborDist / cellSize))` 动态扩展格半径，防调参后漏检高速逼近邻居。
4. **`nav_zero_gc_hot_path_typed_pool` & `nav_burst_soa_nativearray_dispose`**：每线程 24 条半平面草稿区应采用 `stackalloc`（启用 `.asmdef` `allowUnsafeCode`）或安全的 `FixedList512Bytes<OrcaLine2D>`；所有持久化 `NativeArray` 必须在 `OnDestroy` 先 `Complete()` 再 `Dispose()`；且 Burst 严禁对含 `math.isfinite` 防护的 ORCA Job 使用 `FloatMode.Fast`（`-ffast-math` 会优化掉 NaN 检查！）。
5. **`nav_fixed_timestep_determinism`**：若用于联机帧同步，注意 `linearProgram3` 中的浮点除法精度以及代理遍历顺序（`cellHead` 链表顺序依赖插入顺序），需保证所有客户端按相同代理 ID 升序构建空间哈希、使用固定步长 `dt`，并开启 Burst `FloatMode.Deterministic`（或定点数）。
