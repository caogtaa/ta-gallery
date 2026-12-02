# 屏幕空间反射 (Hi-Z SSR + Box-Projected Cubemap Fallback)

## 1. 算法直觉与核心演进：Linear Raymarch vs Hi-Z 跳步

传统烘焙 CubeMap 永远无法反射场景中**实时移动的物体**（例如 `gi-gallery` 中公转的橙色发光球与旋转的中心雕塑）。**屏幕空间反射（SSR）**直接复用当前帧已渲染好的深度缓冲与光照色彩缓冲，沿每个像素的反射向量 $\mathbf{R}$ 在屏幕空间内步进求交。

### 为什么透视屏幕空间不能线性插值 `viewPos.z`？
在透视投影下，线性视图深度 $z_{\text{view}}$ 随屏幕像素呈双曲线变化，而其倒数 $1 / z_{\text{view}}$（等价于裁剪空间 $1 / w$）在屏幕空间 $(u, v)$ 上严格线性（McGuire & Mara, JCGT 2014）：

$$z_{\text{ray}}(t) = \frac{1}{(1 - t)\,\frac{1}{z_0} + t\,\frac{1}{z_1}}$$

并且必须先将射线终点 $P_1$ 严格裁剪在相机近平面（$z \le -z_{\text{near}} - \epsilon$）之前再投影，否则射线越过相机背面后 $w \le 0$ 会导致屏幕方向翻转乱飞。

### Hi-Z（Hierarchical-Z）深度金字塔跳步加速（Uludag, GPU Pro 5）
- **均匀线性步进（Linear Raymarch）**：每次只走固定小步长 $\Delta t$，在空旷的房间空气中白白浪费大量步数；步长太大又会直接穿透细柱与雕塑。
- **Hi-Z 跳步追踪**：先将深度缓冲做保守 `min`（线性正深度下最近表面）降采样，建立 5 级 2 的幂深度金字塔（`512×256 → 32×16`）：
  1. 若当前射线在跨越整个 $2^m \times 2^m$ 粗网格区间内的最大深度仍**小于**该格 `minZ`（即射线完全位于格内所有几何体前方），安全跳过整个大格并**升级 Mip（`mip++`）**；
  2. 一旦射线可能穿入该格深度之后，立即**降级 Mip（`mip--`）**深入细网格；
  3. 降到 `mip == 0` 时与全分辨率硬件深度做厚度判定 `0.015 < rayZ - sceneZ < thickness`，命中后执行 **4 步二分精修**消除像素阶梯锯齿。
- 切换到本 Demo 的 **「步进次数热力图」** 并在「Hi-Z」与「Linear」之间来回切换，可直观观察地板空旷区从橙红（36 步满载）瞬间变为清冷的深蓝（10~18 步）。

## 2. 本实现关键防坑设计

1. **FP16 线性深度存贮**：WebGL2 标准非反转深度 `[0..1]` 在 `FP16` 下于 `0.95..1.0` 处会出现严重阶梯量化；本实现在 `hiz-downsample.frag.glsl` Level 0 直接线性化为米制正深度 `-viewPos.z`，在 `[0.5m..25m]` 保持毫米级精度且天然无平台 Z 反转歧义。
2. **粗糙度自适应淡出 + 盒投影兜底**：屏幕边界（`edgeFade`）、朝向相机的射线（`camFacingFade`）以及高粗糙墙面（`roughFade`）无缝混合回 `Box-Projected Cubemap`，杜绝生硬黑边与断层。

## 3. Unity URP 移植核心警告

- **Unity Reversed-Z 反转陷阱（必看！）**：若在 Unity DX11/Metal/Vulkan 中直接对原始硬件深度建 Hi-Z 金字塔，近处深度是 `1.0`、远处是 `0.0`，因此保守最近深度聚合必须用 **`max(d00, d10, d01, d11)`**（而非 OpenGL 的 `min`）！而在 Android GLES3（`!UNITY_REVERSED_Z`）上又是 `min`——强烈建议像本参考实现一样统一先转为正线性深度 `LinearEyeDepth`，即可跨全平台统一使用 `min`！
- **深度法线源**：URP 下可在 `ScriptableRenderFeature` 请求 `ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal | ScriptableRenderPassInput.Color`，在 `AfterRenderingOpaques`（或透明物体之前）注入半分辨率 SSR Pass。
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 J3。
