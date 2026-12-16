# Compute 局部生成与间接实例化 · 植被笔刷

拖动绘制草、金色花或紫色花，擦除后查看 RGB 密度图与可见实例数。

## 实现原理

在 256² 网格上保存 RGB 密度和稳定随机候选。只有初始化和空白切换写全图，落笔按线段包围矩形调度。候选常驻，逐帧执行视锥和距离抽稀，原子压紧编号后由间接绘制读取。

## 操作与限制

按住右键拖动转向。中间帧的指针位置合并为线段。落笔射线与起伏地表网格求交。每格最多一种植物，距离抽稀不改变已画密度。

## 性能检查

笔刷只更新局部，裁剪仍扫描 65,536 格。WebGL2 回退采用 CPU 128² 候选，简化花型和调试视图。

打开距离抽稀。计时依赖 WebGPU 时间戳，排除最终 WebGL 展示拷贝。着色器面板已展开共享定义。间接绘制的实例数以异步回读为准，可能滞后。Mali 离线编译器统计不覆盖 WGSL。

## 参考

根据 Jan Mróz 的公开文章独立实现浏览器演示。

[Procedural Pixels · Custom GPU-Driven rendering in Unity](https://www.proceduralpixels.com/blog/custom-gpu-driven-rendering-in-unity)
