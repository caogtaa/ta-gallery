# 纯 Flipbook 序列帧

## 观察方法

在特效对比中选择「纯 Flipbook vs 运动向量插帧」。两侧使用相同的相机、面片和时钟。两侧的播放帧率和手动帧位置同步。开启手动选帧，在 8.00 到 8.95 之间拖动。纯版一直显示第 8 帧，直到 9.00 才换帧。帧号从 0 开始。

## 资产来源与自定义

主图 `Explosion Main.png` 来自 Rowlan 在 Unity Discussions 的 [Using Embergen in Unity](https://discussions.unity.com/t/using-embergen-in-unity/862111) 中分享的 `Explosion 01.unitypackage`。

自定义特效时，可在 EmberGen 中导出带 Alpha 的 Flipbook 主图。纯版只需要这张图。若还要对比插帧效果，请从同一次模拟导出帧序和网格布局一致的 Motion Vector 图集。

## 资源与寻址

- 网页使用共享的 `shared/assets/explosion/explosion-main.webp`，2048×2048，WebP 质量 93，Alpha 无损。
- 按 `Explosion.vfx` 的 8×8 布局，每格 256×256 像素。默认每秒 10 帧，一轮 6.4 秒。自动帧号为 `floor(elapsed * fps) % 64`。
- 从左上角向右、向下排列。Three.js 默认翻转纹理 Y，格坐标为 `(frame % 8, 7 - floor(frame / 8))`。第 7 帧在首行末尾，第 8 帧在次行开头。
- 先把格内 UV 限制在半个纹素以内，再加格坐标并除以 8。关闭 mipmap，避免双线性采样和低分辨率层把邻帧带入画面。

## 渲染与成本

顶点着色器在观察空间展开朝向相机的面片。主图按 sRGB 采样，颜色已在线性空间预乘 Alpha。写入画布前对直通颜色做 sRGB 编码，再预乘，混合因子为 One 和 OneMinusSrcAlpha。开启深度测试，关闭深度写入。

每片元采样一次，主图按 RGBA8 上传占 16 MiB。序列帧不需要运动向量，也不需要离屏缓冲。
