# 屏幕空间环境光遮蔽 (SSAO / GTAO)

## 1. 技术原理与核心演进

环境光遮蔽（Ambient Occlusion）估算表面某点 $P$ 处半球范围内被周围几何体遮挡的环境光比例：

$$AO(P, \mathbf{N}) = \frac{1}{\pi} \int_{\Omega} V(P, \omega) \max(\mathbf{N} \cdot \omega, 0) \, d\omega$$

本条目在同一个 Shader (`core/ssao-gtao.frag.glsl`) 中并置实现了两代业界主流屏幕空间算法，方便对比画质与采样效率：

1. **传统半球随机采样 SSAO (Crytek / LearnOpenGL 风格)**：
   - 在视图空间以法线 $\mathbf{N}$ 构建局部 TBN，并沿球面内部随机散布采样点 $S_i = P + r_i \cdot \mathbf{k}_i$；
   - 将 $S_i$ 投影回屏幕 UV 读取深度缓冲，若深度缓冲中的几何体更靠近相机则累加遮挡；
   - 通过 `rangeCheck = smoothstep(0.0, 1.0, R / |P.z - occ.z|)` 抑制前景物体在远景背景墙上产生的黑边光晕（Halo）。
2. **地平线积分 GTAO (Jimenez et al. 2016, Ground-Truth AO)**：
   - 将半球积分分解为若干屏幕空间切片方向 $\phi_k$；沿每个切片的正/负两个方向步进，分别寻找最高仰角地平线 $h_1 \in [-\pi, 0]$ 与 $h_2 \in [0, \pi]$；
   - 将表面法线 $\mathbf{N}$ 投影到当前切片平面得到 $\mathbf{n}_p$ 及其夹角 $n = \operatorname{atan2}(\mathbf{n}_p \cdot \mathbf{T}, \mathbf{n}_p \cdot \mathbf{V})$，把地平线夹取到法线半球 $[n - \frac{\pi}{2}, n + \frac{\pi}{2}]$ 内；
   - 利用解析积分闭式解直接求得当前切片可见度（所有切片角 $\phi \in [0, \pi]$ 上的积分均值严格保证无遮挡平面在全视角下为 `1.0`；单个掠射切片可达 $\pi/2 \approx 1.57$，故应累加所有切片后再均值并夹取 `[0, 1]`）：

$$a(\phi) = \frac{\|\mathbf{n}_p\|}{4} \Big[ (-\cos(2h_1 - n) + \cos n + 2 h_1 \sin n) + (-\cos(2h_2 - n) + \cos n + 2 h_2 \sin n) \Big]$$

- **噪声与降噪**：采用无纹理的 **Interleaved Gradient Noise (IGN)** 逐像素旋转切片角/半球朝向，随后用**分离式双边滤波（Horizontal + Vertical Cross-Bilateral Blur）**按线性深度差与法线点积联合止边，抹除噪点的同时保持墙角与物体轮廓锐利。

## 2. 完整 Pass 拓扑

1. **Pass 1 (HDR Scene + Depth)**：渲染 `post-stage` 线性 HDR 颜色缓冲与 `DEPTH_COMPONENT24` 深度纹理。
2. **Pass 2 (View-Space Normal Prepass)**：输出视图空间法线 `N * 0.5 + 0.5`（在 Unity URP 中由 `ScriptableRenderPassInput.Depth | Normal` 自动触发 `DepthNormals` Pass 或直接复用 G-Buffer）。
3. **Pass 3 (SSAO / GTAO Raw Pass)**：在全分辨率或 1/2 分辨率下重建视图坐标并积分遮蔽值，输出单通道可见度 `ao ∈ [0, 1]`。
4. **Pass 4 & 5 (Separable Cross-Bilateral Blur H + V)**：水平 9-tap + 垂直 9-tap 深度/法线联合保边模糊。
5. **Pass 6 (AO Composite + AgX Tonemap)**：将 AO 乘到场景环境/漫反射响应上（保留高亮度自发光不被 AO 压暗！）并做 AgX 色调映射输出。*注意：Unity URP 生产移植时须剥离原型 `ao-composite.frag.glsl` 末尾的 `tonemapAgX` 与 `pow(1/2.2)`，保持 Linear HDR 交给下游 URP UberPost 处理。*

## 3. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uAoMode` | `int` | `0` (`0=GTAO`, `1=SSAO`) | 算法模式切换 |
| `uRadius` | `float` | `0.85` (`0.25 ~ 1.8`) | 视图/世界空间探测半径（米） |
| `uIntensity` | `float` | `1.55` (`0.5 ~ 3.0`) | 遮蔽对比度幂次 `pow(ao, uIntensity)` |
| `uBias` | `float` | `0.025` (`0.005 ~ 0.08`) | 防自遮挡法线/深度偏移 |
| `uSliceCount` | `int` | `3` (Low `2` / Med `3` / High `4`) | GTAO 切片数（SSAO 等效 `4×` 采样数） |
| `uStepCount` | `int` | `3` (Low `2` / Med `3` / High `4`) | GTAO 每侧步进次数 |
| `uProjScale` | `vec2` | `(abs(P[0][0])*0.5, abs(P[1][1])*0.5)` | 视图半径到 UV 半径的透视缩放因子（近景须等比标量夹取至 ≤12% 屏宽，禁止分量单独 `min`） |
| `uProjection` / `uInvProjection` | `mat4` | `P` / `inverse(P)` | Classic SSAO 投影与从 NDC 深度重建视图空间坐标 |
| `uInvResolution` | `vec2` | `(1/aoW, 1/aoH)` | AO RT 纹素尺寸，用于步进 1-texel 下限保护与远景早退 |
| `uBlurDir` | `vec2` | `(1/aoW, 0)` / `(0, 1/aoH)` | 分离双边滤波步进方向（基于 AO 缓冲分辨率） |
| `uDepthSigma` | `float` | `0.35` (`0.1 ~ 1.0`) | 双边滤波线性深度止边阈值（米） |
| `uDirectProtect` | `float` | `1.0` (`0.0 ~ 1.0`) | 高亮度 HDR 自发光/高光防 AO 压暗保护强度（须夹取 `[0, 1]`） |
| `uDebugAoOnly` | `float` | `0.0` (`0` / `1`) | 开启灰度 AO 遮蔽通道调试视图 |

## 4. 关键移植陷阱（向 Unity URP / Unreal 迁移必读）

1. **Reversed-Z、`ComputeViewSpacePosition` Z 翻转与 Android GLES3 重映射（头号大坑）**：
   - WebGL2 深度为标准 `[0, 1]`（近 0 远 1）且视图空间面向 `-Z`（`viewZ = -P.z`）。
   - Unity SRP Core 的 `ComputeViewSpacePosition()` 内部会自动执行 `positionVS.z = -positionVS.z` 转成 **左手 `+Z` 朝前**！但 `mul((float3x3)UNITY_MATRIX_V, normalWS)` 仍是右手 `-Z` 朝前——若不把 `posVS.z` 再取反一次，会导致 `viewZ < 0` 与 `dot(N, V) < 0` 全屏崩溃！
   - 同时在 Android GLES3（`!UNITY_REVERSED_Z`）下，`_CameraDepthTexture` 存的是 `[0, 1]` 而 `ComputeClipSpacePosition` 期望 `[-1, 1]`，必须先做 `deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)`。
2. **URP 中尽量避免强制全场景重绘 Normal**：
   - Forward 管线下开启 `ConfigureInput(ScriptableRenderPassInput.Normal)` 会触发整个不透明场景的 `DepthNormals` Pass，翻倍 DrawCall；移动端若需极低开销，可在 AO Pass 内直接用邻域最小深度差分从深度图重建法线（虽会损失法线贴图微细节，但零额外几何 Pass）。
3. **AO 不应直接无脑乘在 HDR 自发光/高光上，且 URP 中须剥离原型 AgX/Gamma**：
   - 物理上 AO 只遮挡间接漫反射环境光（Ambient Diffuse）。如果像纯后处理一样在全屏合成阶段乘 AO，应对高亮度 HDR 像素（`luma > 1.2`）平滑衰减 AO 权重，避免把霓虹灯管和金属高光压脏；在 Unity URP 中务必删除原型 `ao-composite.frag.glsl` 里的 `tonemapAgX` 与 `pow(1/2.2)`，保持 Linear HDR 交给 URP UberPost。
4. **半分辨率 AO 必须搭配全分辨率 2×2 深度双边升采样**：
   - 演示原型 `ao-composite.frag.glsl` 仅作单次双线性采样展示；生产移动端使用 1/2 分辨率 `R8_UNorm` AO 时，必须在合成阶段执行 4-tap 2×2 深度引导双边升采样（参考 `porting-guides/threejs-to-unity-urp.md` 模式 E3），否则前景硬边缘会出现 2px 灰白锯齿带。
