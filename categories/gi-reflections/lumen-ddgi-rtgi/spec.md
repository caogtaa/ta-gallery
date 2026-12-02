# 硬件光追与体素/探针动态 GI 架构参考 (DDGI / UE5 Lumen / Unity APV)

## 1. 为什么单靠屏幕空间（SSR/SSGI）与静态 SH 不够？

在前面 5 个 WebGL2 实战案例中，我们已经完整体验了传统与屏幕空间方案的天花板：
- **Box-Projected Cubemap / Split-Sum IBL / L2 SH Probes**：零额外 Pass、移动端极速，但无法响应动态移动物体、可破坏墙体与大范围昼夜光源，且普通 SH 探针在薄墙两侧必然**严重漏光**；
- **Hi-Z SSR / Half-Res SSGI**：完全动态且带精确近场接触细节，但**强依赖相机视野**——只要红色侧墙或光源滑出屏幕边界，反射和间接漫反射立刻消失。

次世代实时 GI 的终极答案是**混合多层世界空间缓存（World-Space Radiance Caching）**，目前工业界收敛出三大核心路线：

| 架构路线 | 代表引擎 | 核心场景表达 | 抗漏光机制 | 动态多反弹 | 移动端可行性 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DDGI (动态探针网格)** | NVIDIA RTXGI / Frostbite / 开源引擎 | 3D 级联探针网格 + 八面体图集（Irradiance `8×8` + Distance `16×16`） | **切比雪夫不等式深度方差检验** + 探针自动重定位 | 支持（光线命中点直接采样上一帧 DDGI） | 旗舰机稀疏低频 SDF-DDGI 可行；中低端不可 |
| **Lumen (多层混合光追)** | Unreal Engine 5 | Screen Trace → Mesh/Global SDF 或 HWRT → Surface Cache Mesh Cards + Screen/World Radiance Cache | Surface Cache 逐面辐射度 + 近场屏幕追踪 | 支持（多帧 Surface Cache 反馈） | 仅 PC/主机及少量旗舰设备（30fps 软件 SDF 模式） |
| **APV + SSGI (自适应探针体积)** | Unity 6 URP / HDRP | 稀疏八叉树砖块（Bricks）存储 L2 SH + 虚拟采样偏移（Virtual Offset） | **虚拟偏移烘焙 + 采样法线/视角偏置 + Rendering Layers 墙体分组** | 预计算多反弹 + 运行期场景混合（Lighting Scenarios） | **推荐！Unity 6 URP 移动端生产可用** |

---

## 2. NVIDIA DDGI 核心数学与三大避坑铁律（详见 `core/ddgi-probe-update.compute.hlsl.txt`）

本目录附带了可直接移植至 Unity Compute Shader / DX12 / Vulkan / WebGPU 的生产级 HLSL 参考源码 `core/ddgi-probe-update.compute.hlsl.txt`，完整实现了 DDGI 最核心的 4 个 Compute Kernel 与片元采样函数：

### 2.1 八面体图集（Octahedral Atlas）与强制 1px 边界拷贝
- 每颗探针将整个球面的辐照度编码为一张 `8×8` 八面体小图块，把深度矩编码为 `16×16` 小图块；
- **致命坑点（`gi_ddgi_octahedral_border_texel_copy`）**：硬件双线性采样落在图块边缘时会跨界读到隔壁探针！因此必须在每个图块外围多留 **1 像素镜像边框**（实际占 `10×10` 与 `18×18`），并在每帧更新完探针后专门跑一遍 `CSCopyIrradianceBorders` / `CSCopyDistanceBorders` 按八面体折叠规则镜像拷贝四条边与四个对角像素。

### 2.2 切比雪夫方差可见性检验（Chebyshev's Inequality Anti-Leak）
传统 SH 探针穿透薄墙时，墙后像素也会错误插值到墙前明亮房间的探针。DDGI 为每颗探针额外记录沿各方向的**平均距离 $E[r]$ 与距离平方均值 $E[r^2]$**（`R16G16_SFloat`），运行时对距离探针为 $d$ 的着色点执行一次极廉价的切比雪夫上界估计：

$$\sigma^2 = \max\left(E[r^2] - (E[r])^2,\ \epsilon\right), \qquad P(r \ge d) \le \frac{\sigma^2}{\sigma^2 + (d - E[r])^2}$$

若着色点距离 $d > E[r]$（说明探针与着色点之间存在墙体遮挡），权重立即按 $P^3$ 指数级衰减并在 `< 0.2` 时平滑碾压至零，彻底封死薄墙漏光！

### 2.3 法线 + 视角联合偏置（Normal + View Self-Shadow Bias）
仅沿表面法线偏移采样点在掠射角下仍会因为八面体低分辨率距离图而触发误遮挡黑斑。Majercik (2021) 标准公式采用**法线 + 视线方向联合偏置**：
```hlsl
float3 biasedPos = worldPos + (worldNormal * _NormalBias + viewDir * _ViewBias);
```

### 2.4 感知伽马编码（Perceptual Gamma Encoding）
直接在线性 HDR 空间对新旧帧做 `lerp(new, prev, 0.97)` 时，高亮闪光会造成严重的拖尾残影，且三线性插值容易在强光边界产生不自然亮斑。生产级 DDGI 在写入图集前先做 `pow(rad, 1/5)` 压缩，运行时在三线性融合阶段做半伽马解码后再平方还原，兼顾响应速度与极佳的平滑度。

---

## 3. 架构演进与 Unity 落地路线建议

1. **手游主力（全机型 60fps）**：`Unity 6 URP APV (Adaptive Probe Volumes)` + `Box-Projected Reflection Probes` + `Split-Sum PBR Multi-Scatter` + 轻量 `SSAO/GTAO`。
2. **PC / 主机中高端（Unity URP/HDRP）**：在 APV 基础上叠加半分辨率 `Hi-Z SSR`（模式 J3）与时域降噪 `SSGI`（模式 J4），由 APV 完美兜底屏幕外盲区。
3. **次世代全动态可破坏场景**：采用 `DDGI`（直接参考本目录 `ddgi-probe-update.compute.hlsl.txt`，接入 DXR/Vulkan Ray Query 或全局 Mesh Distance Field 光线步进）或直接使用 UE5 Lumen。
