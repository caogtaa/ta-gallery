# 深度软粒子与防硬切穿帮 (Soft Particles & Depth Fade)

## 1. 为什么贴地烟雾会出现难看的“几何硬切黑线”？

粒子公告牌本质上是 2 个朝向相机的平直三角形。当一大团烟雾靠近台阶、石柱或地面时，公告牌直接斜插入不透明模型，硬件深度测试在交线处一刀截断，留下一条笔直锐利的穿帮交界线——瞬间暴露“纸片贴图”的本质。

**软粒子（Soft Particles）**（[soft-particles.frag.glsl](./core/soft-particles.frag.glsl)）在渲染半透明粒子前先持有不透明场景深度图 `uSceneDepth`，在片元中计算背景实体到当前粒子的视线深度差：
$$\Delta z = z_{\text{scene}} - z_{\text{particle}}, \quad x = \text{clamp}\!\left(\frac{\Delta z}{D_{\text{soft}}},\; 0,\; 1\right)$$

- **传统硬切（`fadeMode = hard`，0-RT）**：不采深度，交线处直接阶跃截断；
- **线性淡出（`Linear`）**：$\alpha \leftarrow \alpha \cdot x$，能消除硬切，但在 $x=1$ 处一阶导不连续，高浓度烟雾仍隐约可见一圈淡痕；
- **NVIDIA Contrast S-Curve（GPU Gems 3 / Tristan Lorach）**：
  $$f(x) = \begin{cases} 0.5\,(2x)^p & x < 0.5 \\ 1 - 0.5\,(2 - 2x)^p & x \ge 0.5 \end{cases}$$
  两端切线平滑归零，使烟雾宛如真实气体般温柔包裹住台阶与石柱！

---

## 2. 移动端真正要命的陷阱：Overdraw（而非深度采样本身！）

在实验室勾选 **「Overdraw 叠加层数热力图」**，能立刻看到 54 片大烟雾在祭坛中心叠加出刺眼的橙白高亮——**每个屏幕像素被重复着色了 8~16 次**！
- **实操优化三板斧**：
  1. **Tight Mesh Cutout（紧致多边形裁切）**：在 Unity ParticleSystem Renderer 开启 `Masking / Tight Mesh`（用 6~8 边形贴合烟雾轮廓），直接切掉 40%+ 空白透明四角像素；
  2. **按需开启软粒子**：仅对**贴地大烟雾、冲击波雾环**开启深度采样，小火星/碎屑粒子坚决关闭；
  3. **半分辨率离屏粒子（Offscreen Half-Res Particles）**：在重度爆炸关卡把大面积烟雾粒子渲染到 1/2 分辨率 RT 再双边上采样回主屏，直接砍掉 **75% 透明填充率与带宽**！

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`vfx_soft_particle_reversed_z_depth_delta`**：WebGL2 为 `[0, 1]` 非反转深度；移植到 Unity URP（DX12/Metal/Vulkan 默认 Reversed-Z）必须用 `float sceneEyeZ = LinearEyeDepth(SampleSceneDepth(screenUv), _ZBufferParams)`，并与粒子自身的线性观察深度 `IN.positionCS.w`（或 `-TransformWorldToView(worldPos).z`）做差，切勿直接对非线性 `rawDepth` 相减！
2. **`vfx_particle_overdraw_cutout_mesh`**：在 Shader 中用 `if (r > 1.0) discard;` 只是减少透明混合写回，但片元已执行完毕且在半透明队列中仍有 ALU 成本；生产中优先用 6~8 边形紧致粒子网格从光栅化源头剔除空白角。
3. **无须开启 `Opaque Texture`**：软粒子只需要 `Depth Texture`（URP Asset 勾选即可），千万不要为了软粒子多开 `Opaque Texture (CopyColor)` 浪费整屏颜色带宽。

---

## 参考资料

- **NVIDIA 软粒子经典白皮书**：[Soft Particles — Tristan Lorach (NVIDIA SDK 10)](https://developer.download.nvidia.com/whitepapers/2007/SDK10/SoftParticles_hi.pdf)
