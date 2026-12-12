# GPU Compute 百万级粒子与深度碰撞 (GPU Compute Particles)

## 1. 为什么传统 CPU 粒子超过 5,000 个就卡顿，而 GPU 粒子能跑 100 万？

传统 CPU 粒子系统（如 Unity Shuriken CPU Mode）每帧要在 CPU 遍历所有粒子做积分、排序、拼装顶点缓冲再上传给 GPU，很快撞上主线程与内存总线瓶颈。

**GPU Compute 粒子管线（Unity VFX Graph / UE5 Niagara 底层架构，[gpu-particle-sim.compute.hlsl.txt](./core/gpu-particle-sim.compute.hlsl.txt)）** 把整个生命周期全部搬进 GPU：

```
[1. CSEmit Compute]        从 GPU DeadList 原子弹出空闲索引 -> 初始化位置/初速度 -> 压入 AliveList
            ↓
[2. CSSimulate Compute]    遍历 AliveList -> 重力 + 3D Curl Noise 湍流 + 屏幕深度碰撞弹跳
            │               ├── 已过期 -> 压回 DeadList 零 GC 复用
            │               └── 存活   -> 压入下一帧 AliveList
            ↓
[3. CopyCounterValue]      直接把 AliveList 原子计数写入 IndirectArgs[1]（零 CPU 回读！）
            ↓
[4. DrawProceduralIndirect] 顶点着色器按 SV_InstanceID 直接读 StructuredBuffer 展开公告牌渲染
```

---

## 2. 三个工业级关键设计取舍

1. **为什么 GPU 粒子最适合 Additive（加法发光）火星而非 Alpha-Blend 烟雾？**
   - 加法混合（`Blend One One`）满足交换律（$A + B = B + A$），**完全不需要按相机深度排序**！
   - 若要渲染 10 万个普通半透明烟雾粒子，必须每帧额外执行 **GPU Bitonic Sort 或 Radix Sort** 排序，耗时暴涨且烟雾叠层 Overdraw 会瞬间打爆移动 GPU 填充率。
2. **屏幕空间深度碰撞的“厚度保护（Slab Thickness）”**：
   - 判断粒子穿透深度 `partEyeZ > sceneEyeZ` 时，**必须同时限制 `(partEyeZ - sceneEyeZ) < 0.45m`**！
   - 否则当一粒火星飞到一根前景石柱**背后**时，虽然它的深度大于石柱深度，但它其实在石柱后面几米远的空地里——不加厚度保护就会被石柱深度错误“吸住”反弹！
3. **3D Curl Noise（无散旋度噪声）**：
   - 普通 Perlin 噪声直接当力场会导致粒子莫名聚集成死团（散度 $\nabla \cdot \mathbf{F} \neq 0$）；对势场取旋度 $\mathbf{v} = \nabla \times \boldsymbol{\Psi}$ 数学上保证 $\nabla \cdot \mathbf{v} \equiv 0$，粒子天然形成逼真的流体涡旋与翻滚烟圈！

---

## 3. 跨引擎移植关键陷阱（Unity 6 RenderGraph / UE5 Niagara）

1. **`vfx_gpu_particle_additive_sort_free`**：移动端使用 GPU 粒子时，优先选用小半径 Additive 发光粒子（火星/雪花/萤火虫），避免开启每帧 GPU 深度排序与大尺寸半透明烟雾。
2. **`vfx_gpu_particle_depth_collision_thickness`**：屏幕深度碰撞天然受限于屏幕可见表面（相机看不到的侧面墙壁不会写入深度图）；若角色身后需要严格不穿墙，应补充 3D 距离场（Mesh Distance Field / Signed Distance Field）或解析碰撞体。
3. **`urp_render_graph_compute_pass`**：在 Unity 6 URP RenderGraph 中通过 `AddComputePass` 调度模拟时，务必使用 `builder.UseBuffer` 声明 `RWStructuredBuffer` 读写依赖并配合 `CopyCounterValue` 更新 `GraphicsBuffer.IndirectDrawArgs`，严禁调用 `buffer.GetData()` 同步阻塞 GPU！
