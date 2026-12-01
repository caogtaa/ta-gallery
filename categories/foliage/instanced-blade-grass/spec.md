# 几何实例化草叶与草海渲染 (Instanced Geometric Grass Blades)

## 1. 为什么现代大作都放弃 Alpha-Test 草片，转向“纯几何草叶”？

从《塞尔达传说：旷野之息》到《对马岛之魂》（GDC 2021 *Procedural Grass in 'Ghost of Tsushima'*），业界发现：**在现代 GPU（尤其是移动端 TBDR）上，多画几个不透明顶点远比忍受 `discard` 破坏 Early-Z 和 10 层透明 Overdraw 便宜得多！**

本条目用 **1 次 GPU Instanced DrawCall** 渲染 16,000~48,000 根独立不透明几何草叶，完整集成四大工业级细节：

1. **零 `discard` 7 顶点（5 三角形）二次贝塞尔草叶**：
   - 草叶沿参数 $t \in [0, 1]$ 从宽根部平滑收尖至顶端点，弯曲由二次贝塞尔曲线驱动（固定 $P_0 = \mathbf{0}$，精确解析切线 $B'(t) = 2(1-t)P_1 + 2t(P_2 - P_1)$）：
     $$B(t) = 2(1-t)t \cdot P_1 + t^2 \cdot P_2$$
   - 通过角度映射 $P_2 = (0,\; h \cos\theta,\; h \sin\theta)$ 确保草叶在强风压弯时**严格保持弧长不变**（绝不会像简单 `pos.x += wind` 那样把草拉长成怪异的橡皮条！）。
2. **视角防侧扁加宽（View-Space Edge-On Thickening）**：
   - 当单片平直草叶正好侧面对准相机时，它的屏幕投影宽度趋近于 0 像素，在运动中会剧烈闪烁或消失；
   - 计算草叶朝向与水平视线的夹角 `edgeOn = 1.0 - abs(dot(bladeFrontXZ, viewXZ))`，对侧视草叶自动加宽宽度（可关闭右侧“防侧扁加宽”开关直接观察细线锯齿反弹！）。
3. **圆柱截面法线弯曲（Rounded Blade Cross-Section Normal）**：
   - 将平面草叶左右两侧的法线各向外倾斜 ±32°（`N = normalize(baseN + right * side * 0.52)`），使单条 2D 纸带呈现饱满的立体弧面受光与柔和的镜面高光。
4. **滚动风浪高光 + 地形底色无缝衔接 + 逆光次表面透光**：
   - 宏观方向性风浪（`sin(dot(rootPos.xz, windDir) * 0.30 - t * 2.2)`）滚过整片草坡，被阵风吹伏的波峰草叶同步增强掠射高光，呈现《对马岛之魂》标志性的“银色风浪”；
   - 草根颜色与下方地表 `turfTint` 同步，配合根部 AO 压暗彻底隐藏草根插入地面的硬接缝，草尖叠加逆光太阳透射光晕（SSS）。

## 2. Shader 契约与默认参数（跨引擎移植基准）

| Uniform / Attribute | 阶段 | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `aBladeCoord` | VS | `vec2` | `x = side ∈ [-1, 1]`, `y = t ∈ [0, 1]` | 7 顶点尖叶模板的局部宽/高参数 |
| `aInstancePosYaw` | VS | `vec4` | `(worldX, worldY, worldZ, yawRad)` | 每根草叶的世界根部位置与随机偏航角 |
| `aInstanceParams` | VS | `vec4` | `(height, width, lean, tintAndPhase)` | 每根草叶的独立形态与随机相位 |
| `uWindStrength` | VS | `float` | `0.75` (`0.0 ~ 1.6`) | 宏观滚动风浪与高频微抖强度 |
| `uBladeCurvature` | VS | `float` | `0.55` (`0.1 ~ 1.1`) | 草叶自然下垂曲率 |
| `uViewThickening` | VS | `float` | `1.0` (`0` / `1`) | 侧视防纸片消失自动加宽开关 |
| `uSubsurface` | FS | `float` | `0.75` (`0.0 ~ 1.5`) | 逆光太阳半透明透光强度 |
| `uOverdrawMode` | FS | `float` | `0.0` (`0` / `1`) | Overdraw 填充热力图（与 `alpha-card-grass` 卷帘对比！） |

## 3. 工程取舍与跨引擎移植陷阱

1. **远景微三角形治理（手游必做！）**：
   - 在 20~40 米远处，密集 5 三角草叶会退化成小于 1px 的微三角形，拖垮移动 TBDR 2×2 Quad 利用率；生产管线必须：① 按距离将远草切换为 **3 顶点 1 三角形**低模草叶；② 结合密度稀释（丢弃 75% 实例并适度加宽剩余草叶）并在视距尽头平滑缩小高度至 `0` 融入地表。
2. **双面渲染 `Cull Off` 与背面法线翻转**：
   - 单面几何草叶从背侧观察同样可见，材质必须设 `Cull Off` 并在片元中按 `gl_FrontFacing` / `VFACE` 翻转 `N`（否则逆光草叶正反面明暗跳变）。
3. **Unity URP `Graphics.RenderMeshPrimitives` 零 GC 绘制**：
   - 将每株草的实例数据打包进 `StructuredBuffer<GrassBladeData>`（或 GLES 3.0 下的 `Graphics.RenderMeshInstanced` 1023/批 + `UNITY_INSTANCING_BUFFER`），严禁为每株草创建独立 GameObject！
