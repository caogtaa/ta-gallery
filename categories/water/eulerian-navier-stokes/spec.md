# GPU 欧拉流体模拟 (2D Eulerian Navier-Stokes / Stable Fluids)

## 1. 为什么浅水波 PDE 不能产生“漩涡”，而 Navier-Stokes 可以？

浅水波方程只记录一个标量高度 $h(x, z)$，波动只能径向扩散与反弹，无法表现液体**绕过桥墩旋转打涡（卡门涡街）**或**染料随水流拉丝缠绕**。要模拟真实不可压缩液体运动，必须直接求解二维 **Navier-Stokes 方程组**：
$$\frac{\partial \mathbf{u}}{\partial t} + (\mathbf{u} \cdot \nabla)\mathbf{u} = -\frac{1}{\rho}\nabla p + \nu \nabla^2 \mathbf{u} + \mathbf{f}, \qquad \nabla \cdot \mathbf{u} = 0$$

本条目严格实现 **Jos Stam "Stable Fluids"（GPU Gems Ch. 38）** 经典的 **5 阶段算子分裂流水线**（无条件稳定，永不发散）：

| Pass | 着色器源码 | 物理算子与边界条件 |
| :---: | :--- | :--- |
| **1** | [fluid-advect.frag.glsl](./core/fluid-advect.frag.glsl) | **半拉格朗日平流 + 涡度增强 + 外力/双色染料注入**：沿 `-vel * dt` 回溯采样速度与泡沫/琥珀染料，避免显式平流炸飞；注入西侧背景水流与浮球推力 |
| **2** | [fluid-divergence.frag.glsl](./core/fluid-divergence.frag.glsl) | **散度与旋度场**：在障碍物边界施加 **No-Slip 无滑移条件（$\mathbf{u}_{\text{wall}} = 0$）**，单 Pass 同时算出散度 $\nabla \cdot \mathbf{u}$ 与旋度 $\omega = \frac{\partial v}{\partial x} - \frac{\partial u}{\partial z}$ |
| **3×N** | [fluid-jacobi.frag.glsl](./core/fluid-jacobi.frag.glsl) | **Jacobi 压力泊松迭代（默认 16 次）**：求解 $\nabla^2 p = \nabla \cdot \mathbf{u}$；在石柱与岸边施加 **Neumann 压力边界（$\partial p / \partial n = 0$）** |
| **4** | [fluid-project.frag.glsl](./core/fluid-project.frag.glsl) | **Helmholtz-Hodge 不可压缩投影**：执行 $\mathbf{u} \leftarrow \mathbf{u} - \nabla p$，强行消除一切压缩散度，逼迫水流绕柱分叉打旋 |
| **5** | [fluid-surface.frag.glsl](./core/fluid-surface.frag.glsl) | **3D 水面呈现**：用实时流场驱动双相位微法线平流、压力梯度法线、双色泡沫染料与旋度诊断视图 |

---

## 2. 涡度增强（Vorticity Confinement）与 Jacobi 迭代数取舍

- **涡度增强（`uVorticity`）**：半拉格朗日回溯本质上带双线性插值耗散，会迅速把精致的小漩涡抹成温吞水。计算旋度梯度 $\mathbf{N} = \nabla |\omega| / \|\nabla |\omega|\|$ 并叠加纠偏力 $\mathbf{f}_{\text{conf}} = \varepsilon (\mathbf{N} \times \omega)$，即可让石柱后方的卡门涡街鲜活旋转！
- **Jacobi 迭代数（8 vs 16 vs 28）**：本求解器最大成本即来自多轮串行 Jacobi Pass。在实验室把 `Jacobi 压力迭代次数` 拉低到 `6~8` 会看到水流略带“可压缩塌陷感”但 Pass 减半；生产中常用 **上一帧压力热启动（Warm-Start）**（本实现已启用！直接复用上一帧 `pressRT` 作为初始猜测，可将所需迭代数减少 **50%**！）。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`water_ns_jacobi_pass_count_tbdr_budget`**：切勿在移动端用 `512² × 32 次 Jacobi` 跑实时全屏！在移动 TBDR 上 32 次 FBO 切换会直接打爆带宽与驱动提交时间；移动端应锁定 `<= 128²`、热启动 `8~12` 次 Jacobi、30 Hz 隔帧步进，或改用 Compute Shader 共享内存（LDS / `groupshared`）在单次 Dispatch 内完成多步 Red-Black Gauss-Seidel / Multigrid 求解！
2. **`water_ns_vorticity_confinement_overshoot`**：涡度增强系数 `uVorticity` 过高会注入虚假能量导致网格级锯齿高频抖动，务必结合 `length(vel)` 上限钳制。
3. **`water_ns_boundary_no_slip_and_pressure_neumann`**：速度场在固体障碍内必须为 `0`（No-Slip），而压力场在固体邻格必须镜像自身中心压力 `pC`（Neumann）；二者写混会导致流体直接穿透石柱或在墙边无限吸干。
4. **`water_wave_pde_rgba16f_required`**：速度与压力可正可负且对梯度极敏感，必须使用 `GraphicsFormat.R16G16B16A16_SFloat`（压力场可用单通道 `R16_SFloat` 省 75% Jacobi 带宽！）。
