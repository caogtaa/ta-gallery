# Gerstner 物理海浪与平面镜反射 (Gerstner Waves & Planar Reflection)

## 1. 为什么正弦波看起来像“果冻”，而真实海浪是 Gerstner 摆线？

简单 `y += sin(kx - wt)` 产生的波峰和波谷一样圆钝，毫无海洋张力。真实水面质点做的是**圆周/椭圆轨道运动（Trochoidal / Gerstner Wave）**——波峰处质点水平向峰顶挤压收尖，波谷处水平拉开变宽：
$$\mathbf{P}(x, z, t) = \begin{pmatrix} x + \sum D_{i,x} \frac{Q_i}{k_i} \cos\theta_i \\ \sum \frac{Q_i}{k_i} \sin\theta_i \\ z + \sum D_{i,z} \frac{Q_i}{k_i} \cos\theta_i \end{pmatrix}, \quad \theta_i = k_i (\mathbf{D}_i \cdot \mathbf{P}_{xz} - c_i t)$$
- **防自穿打结红线**：所有波的陡度系数之和必须满足 $\sum Q_i \le 0.85$（本实现 6 组波基线之和为 `0.78`），一旦超过 `1.0` 波峰会翻转打结出现黑面！
- **解析法线与浪峰白沫**：在 [gerstner-ocean.vert.glsl](./core/gerstner-ocean.vert.glsl) 中直接对 $\mathbf{P}$ 关于 $(x, z)$ 求偏导得精确切向量 $\mathbf{T}$、副切向量 $\mathbf{B}$ 与法线 $\mathbf{N} = \text{normalize}(\mathbf{B} \times \mathbf{T})$，并用水平挤压量 $\sum Q_i \max(0, \sin\theta_i)$ 直接驱动浪峰白沫与逆光翡翠色 **次表面散射（SSS）**！

---

## 2. 平面镜反射 + 斜近平面裁剪（Lengyel Oblique Near-Plane Clipping）

为了在水面呈现古石拱门、黄金灯塔与天空的清晰倒影，我们在水面 $Y=0$ 下方放置一台镜像相机渲染半分辨率反射图 `uReflectTex`：
- **为什么必须做斜近平面裁剪？** 若不裁剪，位于水面**下方**的石柱根部与海底沙坡会挡在镜像相机镜头前面，遮住水面以上的石拱门！
- **Lengyel 投影矩阵修改**：将世界空间水面裁剪平面 $(0, +1, 0, 0)$ 变换到镜像相机观察空间后，直接改写投影矩阵第 3 行（`M[2], M[6], M[10], M[14]`），使近裁剪面与水平面精准重合——**无需额外的 `clip()` 丢弃或硬件 Clip Plane 扩展，零额外片元开销**！
- 在 [gerstner-ocean.frag.glsl](./core/gerstner-ocean.frag.glsl) 中通过 `uReflectViewProj * vec4(vWorldPos.x, 0.0, vWorldPos.z, 1.0)` 投影获取精确反射 UV（自动适配单视口、卷帘与并排双视口），叠加法线畸变 `N.xz * uReflDistort` 呈现随波摇曳的倒影。

---

## 3. 跨引擎移植关键陷阱（Unity URP / RenderGraph）

1. **`water_gerstner_steepness_sum_loop`**：策划调参时极易把单波或多波陡度拉爆使 $\sum Q_i > 1$；务必在材质 C# 面板或顶点着色器中按总陡度归一化封顶至 `<= 0.85`。
2. **`water_oblique_clip_reversed_z_matrix`（Unity 最高频坑）**：Unity 的 `Camera.CalculateObliqueMatrix(clipPlaneCameraSpace)` 内部已自动处理 DX12/Vulkan/Metal 的 **Reversed-Z** 矩阵第 3 行变换——**切勿直接手抄 OpenGL/Three.js 版 `applyObliqueNearPlaneClip` 覆盖 Unity 投影矩阵**，否则全屏倒影会彻底裁黑！
3. **`water_planar_reflection_skybox_near_clip`**：改写斜近平面后，远裁剪面会产生倾斜（并使反射 Pass 内的 `_ZBufferParams` 失效），可使用微小负偏移 `clipPlaneOffset ≈ -0.05` 防波谷漏缝，并确保天空盒使用 `UNITY_REVERSED_Z` 远平面深度 `0.0`。
4. **`water_planar_reflection_layer_culling_budget`**：在 Unity URP / Unity 6 中必须在 `RenderPipelineManager.beginCameraRendering`（加防重入与 `cameraType != Reflection` 守卫）通过 `UniversalRenderPipeline.SubmitRenderRequest` 触发镜像相机（切勿调用 Unity 6 已移除的 `RenderSingleCamera` 或在 `RecordRenderGraph` 内套娃渲染相机！）；关闭阴影必须改**每相机属性 `reflectCam.GetUniversalAdditionalCameraData().renderShadows = false`**（严禁改全局 `QualitySettings.shadows` 或 `urpAsset.shadowDistance` 破坏主相机阴影！）；使用镜像视图矩阵时务必成对切换 `GL.invertCulling = true / false`，投影采样反射 UV 时使用 `ComputeScreenPos` 兼容 `UNITY_UV_STARTS_AT_TOP`。
