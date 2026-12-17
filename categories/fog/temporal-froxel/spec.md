# WebGPU Compute 与三维时域重投影 · Froxel 体积雾

> 林间遗迹提供远、中、近三个机位。中景默认沿小径看向石拱，远景观察松林层次，近景检查柱边雾光。切换机位后可继续右键飞行，再次点击机位可归位。有雾／无雾仅改变雾的贡献，保留相同的机位与光照，切换时仍会执行雾效管线。

## 对照实验

与 WebGL2 分层版共享林间遗迹、相机和太阳。先将层内采样设为 1，关闭时域重投影，观察林间石柱间的分层。开启重投影，静止几帧后再移动相机。将历史权重调高可以让静态噪声更快被压低，但运动遮挡物后方可能留下拖影。切片视图显示时间滤波后的相位计算前散射系数，深度按对数分布。

## 五个阶段

1. 从正交光源方向绘制峡谷阴影深度。
2. 渲染线性场景色和深度。浏览器使用 Three.js 的 GL 投影矩阵，写入 WebGPU 时将 NDC 深度转换到 0 至 1。
3. 注入和时间滤波在同一次 Compute 调度完成。沿整列共享 Halton 2、3、5 序列的 XYZ 偏移。每层默认分四段，在同一位置求密度和阴影。用当前体素未抖动的对数中心重建世界坐标，投到上一帧视锥，按旧 clip.w 计算历史切片。越界丢弃，散射突变降低历史权重。切镜、光照和介质变化、网格及尺寸变化清空历史权重。两份 RGBA16F 轮换存储散射源项和消光系数。
4. 每列一个线程，按本帧视角应用 HG 相函数，从近到远以 Beer–Lambert 定律积分，复杂度 O(W×H×D)。三维结果存在各层远端边界。
5. 重建场景视深，在对数坐标减半个切片后做硬件三线性采样。首层从零散射、单位透射率插值，最后合成和色调映射。

## 性能与限制

| 网格        | 三份体积纹理 |
| ----------- | -----------: |
| 80×45×48    |     3.96 MiB |
| 120×68×64   |    11.95 MiB |
| 160×90×96   |    31.64 MiB |
| 240×135×128 |    94.92 MiB |

每体素 24 字节，按选中档位分配。另有场景色、深度、阴影与展示开销。RT 带宽为读写规模估算，不含缓存与过滤开销。GPU 时间戳覆盖原生通道，不含跨画布展示。仅核心模式在机位稳定时冻结场景与阴影输入，移动相机时重新捕获。通用 Overdraw 只重放全屏合成，不统计 Compute。缺少 WebGPU 时切换到 WebGL2 分层版。没有动态物体运动矢量，快速遮挡变化可降低历史权重。

## 公开参考

- [Frostbite SIGGRAPH 2015，第 20–23 页](https://www.slideshare.net/slideshow/physically-based-and-unified-volumetric-rendering-in-frostbite/51840934) 讨论列内一致抖动和历史散射重投影。
- [Unreal Engine 体积雾](https://dev.epicgames.com/documentation/unreal-engine/volumetric-fog?application_version=4.27&lang=en-US) 介绍切片密度、时域过滤及拖影。
- [OpenGL Compute 示例](https://github.com/diharaw/volumetric-fog) 与 [Small World Machine WebGPU 管线](https://rottensteiner-stefan.github.io/small-world-machine/guides/volumetric-fog.html) 用于对照不同实现的通道划分。
