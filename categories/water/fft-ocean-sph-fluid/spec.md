# 计算着色器 FFT 海面与 SPH/FLIP 粒子流体 (FFT Ocean & SPH Fluid)

## 1. 为什么开放大洋必须从 Gerstner 升级到 Cascaded FFT？

Gerstner 海浪通常只叠加 `4~8` 组正弦/摆线波，高空俯瞰大洋时人眼能立刻察觉规律性“华夫饼网格”重复感。**Tessendorf FFT 频谱海面**在频域直接一次性合成 **$256 \times 256 = 65,536$ 组不同方向与波长的物理海洋波**，再通过快速逆傅里叶变换（IFFT）瞬间还原为三维空间位移与法线图！

### 3 级联无平铺架构（[fft-ocean-spectrum.compute.hlsl.txt](./core/fft-ocean-spectrum.compute.hlsl.txt)）
1. **频谱初始化 $H_0(\mathbf{k})$（离线/风速改变时执行 1 次）**：采用 **JONSWAP + TMA 浅水修正谱**（比经典 Phillips 谱更具真实大洋风涌锐峰感）；
2. **每帧频谱时间演化 `CSUpdateSpectrum`**：依据深水色散关系 $\omega(\mathbf{k}) = \sqrt{g \|\mathbf{k}\|}$ 演化 $H(\mathbf{k}, t)$，并同步派生水平挤压频谱 $D_x, D_z$、解析斜率频谱 $i k_x H, i k_z H$ 以及 **Jacobian 折叠偏导**；
3. **LDS 共享内存 Stockham Radix-2 IFFT**：仅需 2 次 Compute Dispatch（横向 `256` 点 + 纵向 `256` 点，全部蝴蝶迭代留在 GPU 片上 `groupshared` 内存中完成，零中间主存读写）；
4. **3 级联互质尺度防平铺**：同时驱动 3 张尺寸互质（无公倍数！）的级联图，例如 `L0 = 250 m`（远洋涌浪）、`L1 = 47 m`（中尺度波浪）、`L2 = 11 m`（近景细波），高空俯瞰彻底消除任何周期平铺感！

---

## 2. 3D 泼溅液体：SPH / PBD 粒子 + 屏幕空间液面重构

当需求超出 2.5D 高度场（如倾倒红酒、破浪飞溅、破堤洪水）时，工业界采用 **拉格朗日粒子流体（SPH / Position-Based Fluids / FLIP）**：

```
[1. GPU 空间哈希构建 (Radix Sort / Counting Sort)]
          ↓
[2. 粒子密度 & PBF/SPH 约束迭代 (Compute Shader, 3~5 次)]
          ↓
[3. 屏幕空间粒子液面重构 (Screen-Space Fluid Rendering)]
    ├── Pass A: 将粒子光栅化为球体/各向异性椭球深度图 + 厚度图 (Additive Thickness)
    ├── Pass B: 窄带双边滤波 (Narrow-Range Bilateral Filter) 抹平粒子颗粒感但保留液滴锐利轮廓！
    └── Pass C: 从平滑深度反推液面法线 -> Beer-Lambert 厚度吸收 + 屏幕折射 + 菲涅尔高光
```

### 工程路线对照：Compute FFT 浮力与 PBD 液面重构选型

1. **GPU Compute FFT vs CPU 多线程 FFT（`Scrawk/Ceto` & `Scrawk/Phillips-Ocean` 思路）**：
   - 纯 GPU Compute FFT 吞吐极高，但船体浮力需依赖 `AsyncGPUReadback`（存在 1~3 帧延迟）；
   - `Scrawk/Ceto` 与 `Scrawk/Phillips-Ocean` 提供独立的 **C# 多线程 CPU FFT** 路径，虽单帧算力上限低于 GPU，但可实现**零延迟确定性浮力查询与无头服务器（Headless Server）同步**，在多人联机海战中极具工程价值。
2. **屏幕空间窄带双边液面重构 vs 3D 密度纹理体渲染（`Scrawk/PBD-Fluid-in-Unity` 思路）**：
   - `Scrawk/PBD-Fluid-in-Unity` 在 Unity Compute Shader 中实现了 **空间哈希 + Bitonic Sort 双调排序 + 体素化静态边界粒子**，并将粒子密度写入 **3D Texture 密度场**再通过光线步进（Raytracing）渲染液面；
   - **取舍**：3D 密度场体渲染无视角遮挡失真且厚度物理准确，但显存与带宽受限于固定小包围盒，难以扩展到大场景或移动端；大场景实时游戏仍应首选 **Screen-Space Narrow-Range Bilateral 深度/厚度重构**。

---

## 3. 跨引擎移植关键陷阱（Unity Compute / HDRP / UE5）

1. **`water_fft_cascade_non_harmonic_patch_sizes`**：3 个 FFT 级联的物理边长 `PatchSize` **严禁成整数倍关系**（如 `16m / 64m / 256m` 会在高空产生明显网格共振），务必选用互质比例（如 `11m / 47m / 250m`）。
2. **`water_fft_checkerboard_sign_flip`**：中心化频域执行 IFFT 后，必须在组装位移图时乘以棋盘格符号翻转 `((id.x + id.y) & 1) ? -1.0 : 1.0`，否则海面会变成全屏高频针刺噪点。
3. **`water_fft_async_readback_buoyancy_latency`**：船体浮力物理在 CPU 侧运行，严禁每帧 `Texture2D.ReadPixels` 同步卡死 GPU 管线！应将最低频的 1 级联（涌浪）降采样至 `64×64` 后用 **`AsyncGPUReadback`** 异步回读，或在 CPU 仅对前 8 个主频峰做解析同步评估。
4. **`water_sph_narrow_range_bilateral_depth`**：屏幕空间粒子流体若直接用普通高斯模糊深度，会把前景液滴和背景墙壁糊在一起产生拉丝；必须用 **Narrow-Range Filter（Truong & Yuksel, NVIDIA）** 动态钳制深度差阈值。
