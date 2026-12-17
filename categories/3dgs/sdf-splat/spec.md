# WebGPU SDF 烘焙与 EWA 高斯泼溅 · 像素泵房

参考[《无垢之渊》开发视频](https://www.bilibili.com/video/BV1AHUPzsEmu/?t=184)及 [Godot 开源工程](https://github.com/Raiden-MeixElysia/the-immaculate-sump)。这里独立设计了一个静态泵房，专门展示场景表示和着色。没有使用游戏资产、关卡缓存、相机路线或游戏逻辑。

## 从距离场到高斯

CPU 只打包圆角盒、封口圆柱、圆环的尺寸、位置、颜色与近似表面积累计分布。Compute 按面积选择形体，先在基本形状上采样，再沿距离场梯度两次投影到圆角表面。六个主要遮挡体参与近似环境遮蔽，两盏暖灯的影响烘焙到每个点，主光方向可实时调整。保留重叠几何的内部样本。整个过程无需照片训练。

每帧提交最多 16,384 点。进度取 GPU 队列确认完成的批次，烘焙用时包含帧间调度与渐进显示。更改点数或种子重新开始，其他控件即时生效。每点 32 字节，保存位置、切向半径、打包法线和颜色、物体编号及暖光强度。法向方差取切向的 3%。只在当前会话使用，不保存烘焙文件。

## 屏幕重建

1. 对位置做透视投影，使用投影雅可比将三维协方差变成屏幕椭圆，增加最小像素方差。每轴最多覆盖中心两侧各 24 个子像素。
2. 首遍用逆深度高 12 位和点索引低 20 位做原子最大值，深度步长 1 厘米。第二遍按椭圆距离和深度差衰减，累加定点 RGB 与权重。适用于不透明表面，远端截到 40.94 米。
3. 每个逻辑像素合并 2×2 子样本。在近似 OKLab 空间对亮度加入 Bayer 抖动后匹配 32 色。最后用深度、法线与形体编号差压暗轮廓。逻辑画面最大 320×180，随窗口保持比例。

## 调试与成本

对照点中心与 EWA 视图，降低密度、缩小核半径或靠近阀门观察孔洞。权重显示的是通过深度筛选的核权重和。通用 Overdraw 只记录全屏展示绘制，无法代表 Compute 的原子写入次数。

点池按百万点预分配 32 MB。十万、三十万、五十万、百万档的有效数据分别为 3.2、9.6、16、32 MB。固定深度、累积和输出缓冲共 5,529,600 字节，另计展示目标和平台开销。需 WebGPU。

## 原工程管线对照

- [表面烘焙](https://github.com/Raiden-MeixElysia/the-immaculate-sump/blob/58321db6ce1f14111c4fdbc25a2e2690170b3c2a/shaders/splat_bake.comp)
- [深度加权累积](https://github.com/Raiden-MeixElysia/the-immaculate-sump/blob/58321db6ce1f14111c4fdbc25a2e2690170b3c2a/shaders/splat_raster_accum.comp)
- [降采样与色板](https://github.com/Raiden-MeixElysia/the-immaculate-sump/blob/58321db6ce1f14111c4fdbc25a2e2690170b3c2a/shaders/collapse_quantize.comp)
