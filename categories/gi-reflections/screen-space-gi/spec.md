# 屏幕空间全局光照 (Half-Res SSGI + Contact AO)

## 1. 算法直觉：屏幕空间的动态局部溢色与统一 Contact AO

静态烘焙贴图和稀疏 L2 SH 探针都有两大局限：无法响应**实时移动的发光体/物体**，且探针间距太大导致物体与地面接触处缺乏局部暗角（Contact Occlusion）。

**SSGI（Screen-Space Global Illumination）**将屏幕空间深度缓冲与直接光照缓冲视作场景的微型辐射场，在半分辨率下从每个像素沿**余弦加权半球（Cosine-Weighted Hemisphere）**发射 $R$ 条射线：

$$E_{\text{indirect}}(\mathbf{p}, \mathbf{n}) \approx \frac{1}{R} \sum_{i=1}^{R} L_{\text{direct}}(\mathbf{h}_i) \cdot \text{frontFace}(\mathbf{n}_h, -\mathbf{d}_i) \cdot w_{\text{edge}}(\mathbf{u}_i) \cdot w_{\text{dist}}(t_i)$$

由于采样方向本身遵循 $p(\omega) = \frac{\cos\theta}{\pi}$ 分布，积分中的 $\cos\theta / \pi$ 因子与 PDF 精准抵消，每个命中样本只需直接累加直接光照辐射度并求平均即可（注：代码中的 $w_{\text{dist}}(t_i) = 1/(1 + 0.1 t_i^2)$ 为刻意引入的艺术化局部衰减权重，用以强调近场色溢与柔和过渡屏幕外回退，在物理严格路径追踪中可移除）。

同时，每条射线的近场命中率天然给出了物理一致的 **Contact Ambient Occlusion（接触环境光遮蔽）**——在白色底座与地板接缝、雕塑孔洞以及球体底部形成干净沉稳的接触暗影，免去了单独跑一遍 SSAO Pass 的额外开销。

## 2. 本实现 4 趟管线拆解

1. **Direct-Only MRT G-Buffer（`core/gbuffer.frag.glsl`）**：
   - **严禁将上一帧 GI 或 SH 预烘进 `gDirectLit`！** 若 SSGI 输入缓冲已包含环境光，二次叠加会引发指数级能量爆炸与画面发灰泛白（`gi_ssgi_double_bounce_energy_explosion`）。
2. **Half-Res Multi-Ray Trace（`core/ssgi-trace.frag.glsl`）**：
   - 使用 Jimenez Interleaved Gradient Noise (IGN) 对每像素做方位角与步长抖动；
   - 步长按 $r \cdot f^{1.65}$ 指数递增：近处密步抓取毫米级 Contact AO，远处大步横扫红蓝墙面与公转发光橙球；
   - 对命中辐射度做 `min(hitRad, 7.5)` 萤火虫钳位，防止单个高爆自发光像素污染整块降噪窗口。
3. **Separable Depth+Normal Cross-Bilateral Denoiser（`core/ssgi-denoise.frag.glsl`）**：
   - 水平 + 垂直两趟 7-tap 联合双边滤波，按线性深度差与法线点积 14 次幂严格止步于几何边缘，将 IGN 颗粒抹平为丝滑的柔和漫反射溢色。
4. **Joint-Bilateral Upsample + L2 SH Offscreen Fallback（`core/ssgi-composite.frag.glsl`）**：
   - 4-tap 深度/法线引导上采样消除半分辨率轮廓光晕；
   - 混合经 Contact AO 调制的 L2 SH 探针作为屏幕外兜底，解决强视角依赖（`gi_ssgi_view_dependent_offscreen_fallback`）。

## 3. 工程选型与 Unity URP 移植要点

- **时域复用（生产级升级）**：本 WebGL2 Demo 为保持独立清晰仅做空间双边降噪（单帧即收敛）；在 Unity URP / HDRP 商业项目中，引入 `MotionVectors` 做 90% 时域指数滑动平均（EMA）+ 3×3 邻域 Variance Clipping，可用仅 **2 rays × 6 steps** 获得媲美路径追踪的稳定画质。
- **URP 注入时机**：必须在 `AfterRenderingOpaques` 且抓取**仅含直接光（或通过上一帧 Color + 抑制系数）**的色彩缓冲；注意 `SampleSceneNormals` 在 URP 中来自 `DepthNormals` Pass。
- **详见**：[threejs-to-unity-urp.md](../../../porting-guides/threejs-to-unity-urp.md) 模式 J4。
