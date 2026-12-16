# GPU 三角形采样与间接绘制 · 模型粒子化溶解

观察环结沿燃烧带瓦解或重组，切换发射带、出生点、粒子和完整合成。

## 实现原理

顶点与索引上传一次。发射线程循环分配到三角形，用平方根变换产生面内均匀重心坐标。片元和发射共用世界坐标函数。仅在燃烧带内激活空槽，模拟更新速度、位置和寿命，将存活编号原子追加到列表，直接写入 drawIndirect 实例数。

## 操作与限制

固定阈值后比较 Billboard 与立方体。三角形被等频选取，面内均匀不保证不同面积的面之间均匀。重组让粒子飞回出生点，不能精确倒放风场。出生点视图只显示当前存活样本。

## 性能检查

每个槽 48 B，另有 4 B 存活编号。用分阶段时间区分发射、模拟和小三角形成本。WebGL2 回退从顶点生成解析点精灵。

降低粒子容量和粒径。计时依赖 WebGPU 时间戳，排除最终 WebGL 展示拷贝。着色器面板已展开共享定义。间接绘制的实例数以异步回读为准，可能滞后。Mali 离线编译器统计不覆盖 WGSL。

## 参考

根据 Jan Mróz 的公开文章独立实现浏览器演示。

[Procedural Pixels · Implementing mesh dissolve effect from scratch](https://www.proceduralpixels.com/blog/implementing-mesh-dissolve-effect-from-scratch)

[Procedural Pixels · Optimizing GPU-driven particle system to run 4x faster](https://www.proceduralpixels.com/blog/optimizing-gpu-driven-particle-system-to-run-4x-faster)
