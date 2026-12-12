# Flipbook + 运动向量插帧

## 对比方法

与纯 Flipbook 并排播放，或在任一侧开启同步手动选帧。整数帧应一致。设为 8.50，观察火球边缘，再把右侧运动向量缩放从 0.02 调到 0，可比较运动补偿与线性混合。开启「显示运动向量」可查看 RG 方向场。

## 资产来源与自定义

主图 `Explosion Main.png` 和运动向量图 `Explosion MV.png` 来自 Rowlan 在 Unity Discussions 的 [Using Embergen in Unity](https://discussions.unity.com/t/using-embergen-in-unity/862111) 中分享的 `Explosion 01.unitypackage`。

自定义特效时，可在 EmberGen 的 Render 节点启用 Alpha 和 Motion Vectors 捕获，从同一次模拟导出 Flipbook 主图与 Motion Vector 图集。两张图的分辨率、帧范围、帧序和网格布局应一致。替换素材时，请按导出设置核对向量编码、Y 轴方向和缩放系数。

## 资源约定

复用 `../flipbook/core/flipbook.vert.glsl` 和纯版主图。两张图均为 2048×2048、8×8 格、左上起始，默认每秒播放 10 帧。主图按 sRGB 采样，`Explosion MV.png` 按线性数据读取，R 向右、G 向上。若使用向下增长的局部 V 坐标，需同时调整行序和向量的 Y 方向。

网页资源 `assets/explosion-mv.webp` 只保留 RG，原始字节向上取最近的偶数后无损编码，127 和 128 均映射为 128。解码用 `(rg * 255 - 128) / 127.5`，中性值对应零位移。原始 PNG 可直接使用 `rg * 2 - 1`。

## 相邻帧反向采样

设连续帧位置为 f，A 为其整数部分，B 为下一帧，t 为小数部分。在同一格内坐标 p 分别读取两帧的速度 vA、vB。缩放 s 使用原 VFX Graph 的 0.02，单位为单格 UV。

```glsl
vec2 pA = p - vA * s * t;
vec2 pB = p + vB * s * (1.0 - t);
vec4 color = mix(sampleCell(A, pA), sampleCell(B, pB), t);
```

两次变形后都要把格内坐标限制在半纹素边界，再换算为整张图的 UV。主图是预乘 Alpha，在线性空间直接混合 RGBA，输出到画布时转换为预乘的 sRGB。最后一帧保持到下一轮开始，避免残烟与新爆炸相互变形。

正常显示每片元读两次向量、两次颜色。两张 RGBA8 纹理共占 32 MiB，不使用离屏缓冲。向量只能描述已有内容的运动，无法恢复遮挡或突然出现的亮点。
