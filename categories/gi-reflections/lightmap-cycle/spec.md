# 双 Lightmap 线性混合 · 地面昼夜过渡

在同一间展厅混合日照和月光地面贴图，对比动态物体与地面的受光差异。

## 实现原理

初始化时在地面 UV 空间生成两张 256² 线性照度图，分别写入天窗条纹、灯带和近似接触暗部。原文采用 Unity 烘焙贴图，这里用解析场生成演示数据，墙面与移动物体使用简化环境光。

## 观察与限制

把时钟调至日出或黄昏，查看仅间接光和 UV 分区。先插值照度，再乘材质底色，最后做显示映射。仅核心隐藏运动雕塑和光球，保留承载贴图的表面。离开静态 UV 的物体不会继承贴图细节。

## 性能检查

两张无 mip 的 RGBA8 贴图共占 512 KiB。地面每片元采样两次，时钟变化只更新混合权重，不重新生成或上传整张图。切换到探针版时保持相同时间和镜头，观察运动物体表面。

## 参考

[Sumzap Engineering Blog · Dual Lightmap Blend · Day and Night](https://tech.sumzap.co.jp/entry/technology-regarding-weather-changes-in-jujutsuphanpara-mugenkairo)。本例按技术原理在浏览器独立实现。
