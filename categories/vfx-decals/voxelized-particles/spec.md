# WebGPU 体素化粒子与三线性自阴影遮蔽

> 灵感来源：`@Acerola_t` 的 [*Brute-Force Voxelized Particles & Trilinear Occlusion*](https://x.com/Acerola_t/status/1840892424312553550)（亦收录于 [awesome-ai-art](https://s045pd.github.io/awesome-ai-art/)），在 TA Gallery 中完整重构为原生 WebGPU 5-Pass Compute + 球体替身光栅化管线，并附带 `ON vs OFF` 与 `三线性 vs 最近邻` 实机分屏诊断。

## 1. 为什么海量粒子常常显得“扁平如纸屑”？

即使你在 GPU 上跑出了 20 万颗流畅的 Curl Noise 粒子，如果每颗粒子只算自己的 `dot(N, L)`，整个粒子云依然会像一堆毫无厚度与层次的平面纸屑——内部粒子与迎光外层粒子亮度完全一致，云团内部没有深邃的沟壑阴影，也不会在地面投下真实的动态体积影子。

传统解法都有硬伤：
- **Shadow Map / Deep Shadow Map**：对 26 万颗高频移动粒子重绘阴影贴图，光栅化 Overdraw 巨大且极易产生阴影闪烁；
- **屏幕空间 SSAO**：在重叠粒子缝隙间噪声剧烈，且无法捕捉屏幕遮挡后方的真正三维密度堆积。

**暴力体素化（Brute-Force Voxelization）** 给出了一种极其简洁且 GPU 友好的答案：既然粒子已经在 Compute Shader 里更新，不如顺手把每颗粒子用一次 `atomicAdd` 扔进一块 `96³` 的三维体素网格，在体素空间里完成一次光照步进与三维 AO 烘焙，光栅化时每颗粒子只花 **1 次硬件三线性 3D 纹理采样** 就能免费拿到无闪烁的全身体积光影！

---

## 2. 5-Pass WebGPU Compute 管线拆解

1. **Pass 0 · `clearVoxelGrid`**：清零平坦化的 `array<atomic<u32>>` 三维原子缓冲（每体素 2 个 `u32`：粒子计数 + 定点余烬热量）。
   - *工程避坑*：WebGPU 的 `texture_storage_3d` 不支持原子操作，因此必须先用 Storage Buffer 做无锁 `atomicAdd`，再在 Resolve Pass 转存为硬件可过滤的 `rgba16float` 三维纹理。
2. **Pass 1 · `simAndVoxelize`**：模拟 3.2 万~26.2 万颗持久化粒子的无散 Curl Noise 湍流、形态动力学（火山涡旋柱 / 坍缩尘暴球 / 双螺旋喷泉）、地面反弹与左键交互力场；同时将粒子世界坐标映射到 `[0, 1]³` 体素索引并执行无锁 `atomicAdd`。
3. **Pass 2 · `resolveDensity`**：读取体素原子计数，按粒子总数与网格尺寸做尺度归一化（确保切换 `64³ / 96³ / 128³` 与 `32K / 96K / 262K` 时光学厚度一致），做一次轻量 6 邻域预滤波，写入 `densityVol`（`rgba16float`）。
4. **Pass 3 · `bakeVoxelLighting`**：针对每个体素并行计算三项体积光照并打包进 `lightVol`（`rgba16float`）：
   - **`R` 通道 · 方向太阳自阴影透射率**：沿太阳方向在 `densityVol` 中执行 22 步 Beer-Lambert 消光光线步进 $T = \exp(-\sigma_t \sum \rho)$；
   - **`G` 通道 · 三维体积环境遮蔽（3D AO）**：以双半径（`1.85` 与 `4.25` 体素）向 6 轴向 + 8 对角共 14 个方向采样周边密度，得到平滑无噪的 3D 缝隙暗部；
   - **`B` 通道 · 内部余烬散射光**：将新生核心粒子的高温余烬向邻域体素扩散，使冷暗烟灰从内部泛出暖色辉光。
5. **Pass 4 · `stageFS` + `particleVS/FS`**：
   - **玄武岩舞台地面**：对每个地面像素沿太阳方向穿过 `densityVol` 步进 18 步，让空中翻涌的粒子云实时在地面投下柔和的动态体积阴影；
   - **不透明球体替身粒子**：每颗粒子以面向相机的 Billboard 重建球面法线并开启硬件深度写入（彻底免除 26 万颗粒子的排序开销），随后仅用 **1 次 `textureSampleLevel(lightVol, linearClamp, uvw, 0.0)`** 读取三线性插值后的 `(sunTrans, volAO, emberBounce, density)` 完成最终着色。

---

## 3. 实验室里的两个“一眼惊艳”对比视图

- **「对比：体素自阴影开 vs 无遮蔽」**：左半屏启用完整三线性自阴影、3D AO 与地面投影；右半屏关闭遮蔽。对比之下，左侧像真实翻滚的厚重火山烟柱与雕塑云团，右侧立刻退化为扁平刺眼的普通粒子团。
- **「对比：三线性过滤 vs 最近邻体素」**：左半屏用硬件 `linear` 三线性采样 `lightVol`，右半屏强制改用 `nearest` 最近邻采样。立刻能看到右侧云团表面出现锯齿状的体素明暗断层，直观印证硬件三线性插值是消除体素块感的关键。
- **「3D 体素密度与透射切面」**：实时剖开粒子云前半部分，直接显示 `Z = 0` 平面上跳动的 `96³` 三维体素网格密度与阴影透射热图。

---

## 4. 交互与生产移植建议

- **左键交互**：按住鼠标左键在云团中拖动，可施加**引力漩涡**或**冲击排斥**力场，亲眼观察被撕开的空洞如何在一帧内同步穿透三维体素网格并改变云团内部光照与地面投影。
- **Unity / UE5 移植要点**：
  - 在 Unity Compute Shader / VFX Graph 中可直接将 `RWStructuredBuffer<uint>` 原子体素化后 `Dispatch` 到 `RenderTexture (TextureDimension.Tex3D, GraphicsFormat.R16G16B16A16_SFloat)`；
  - 若目标平台为中高端手机，将体素网格设为 `64³`、采用奇偶帧交替更新 `bakeVoxelLighting`（分摊 50% 光照烘焙算力），即可把单帧体积光照成本压在 `0.5 ms` 内。
