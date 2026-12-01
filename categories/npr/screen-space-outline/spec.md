# 屏幕空间深度/法线描边 (Screen-Space Outline)

## 1. 核心原理与定位

背面外扩法（Inverted Hull）最大的局限是**无法勾勒建筑内部折痕、台阶缝隙与衣服褶皱**，且每加一个描边物体顶点数就翻倍。屏幕空间边缘检测描边（《无主之地》《Hi-Fi Rush》《Sable》）将勾线搬到全屏后处理阶段：

1. **几何缓冲捕获**：收集场景的线性深度（`Depth`）与视空间法线（`ViewNormal` + `MaterialID`）。
2. **Roberts Cross 对角梯度算子**：仅用 **4 个对角采样点**（比 3×3 Sobel 的 8~9 次采样省一半纹理带宽！）分别求深度交叉差与法线向量交叉差。
3. **掠射角深度阈值动态校正（核心防脏技巧！）**：当视角斜看平坦地面时，相邻两像素的线性深度差本来就很大；若使用固定深度阈值，整片地面会被涂成一大片黑！必须按 `1 + scale * pow(1 - N·V, p)` 在掠射角动态抬高深度阈值，彻底消除地面假边。

> 强烈推荐在对比实验室里把 **`Inverted Hull Outline (A)` vs `Screen-Space Outline (B)`** 拉开卷帘对比：左侧建筑木箱内部和 Soldier 制服折痕干干净净没有内线，右侧立刻浮现出全部硬折痕与台阶线条！

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `StylizedColorDepthPass` | `SceneColor + SceneDepth (D24)` | `LEqual / Write On` | 渲染卡通基础场景与深度 |
| 2 | `ViewNormalMatIdPass` | `ViewNormalRT (RGBA8)` | `LEqual / Write On` | 输出编码后的视空间法线 `rgb = N*0.5+0.5` 与 `a = matId`（URP 可直接开启 `DepthNormals` Pass） |
| 3 | `RobertsCrossOutlinePass` | `MainColor` | `Depth Off / Opaque` | 全屏 4-tap Roberts Cross 深度+法线边缘检测与墨线合成 |

---

## 3. 关键数学与伪代码

```glsl
// 1. 4-tap Roberts Cross 对角坐标偏移（比 Sobel 省 50% 纹理采样！）
vec2 uv0 = vUv + vec2(-halfFloor, -halfFloor) * texelSize;
vec2 uv1 = vUv + vec2( halfCeil,   halfCeil)  * texelSize;
vec2 uv2 = vUv + vec2( halfCeil,  -halfFloor) * texelSize;
vec2 uv3 = vUv + vec2(-halfFloor,  halfCeil)  * texelSize;

// 2. 掠射角深度阈值校正：防止斜看平坦地面/墙面误触发大面积黑边
float ndotv = clamp(dot(n0, -viewDir), 0.0, 1.0);
float grazingFactor = smoothstep(0.55, 1.0, 1.0 - ndotv);
float depthThreshold = uDepthThreshold * d0 * (1.0 + grazingFactor * uGrazingScale);

float edgeDepth  = sqrt(dot(d1 - d0, d1 - d0) + dot(d3 - d2, d3 - d2));
float depthMask  = smoothstep(depthThreshold * 0.8, depthThreshold * 1.25, edgeDepth);

// 3. 视空间法线梯度（精准捕捉 90° 建筑折痕、台阶棱线与硬表面装甲接缝）
vec3 dn0 = n1 - n0;
vec3 dn1 = n3 - n2;
float edgeNormal = sqrt(dot(dn0, dn0) + dot(dn1, dn1));
float normalMask = smoothstep(uNormalThreshold * 0.8, uNormalThreshold * 1.25, edgeNormal);

float outline = max(depthMask, normalMask);
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uOutlineThickness` | 线宽跨度（物理像素） | `1.5` | `1.0 ~ 4.0` |
| `uDepthThreshold` | 相对深度边缘灵敏度 | `0.045` | `0.01 ~ 0.15` |
| `uNormalThreshold` | 法线折痕夹角灵敏度 | `0.42` | `0.15 ~ 0.9` |
| `uGrazingScale` | 掠射角防地面误检系数 | `7.5` | `0.0 ~ 14.0` |
| `uDebugView` | `0=完整合成, 1=仅白底线稿, 2=仅深度线, 3=仅法线折痕` | `0` | `0..3` |

---

## 4. 移动端与后端边界

- **为什么移动端评级为 `conditional`**：如果项目原本是前向渲染且未开启 `DepthNormals` Prepass，为了画描边而强制多跑一遍全场景法线+深度几何 Pass + 全屏 9-tap 后处理，在低中端手机上带宽代价不小；但在本身就开启了 `DepthNormals`（如 SSAO / Decal）的旗舰机或延迟管线中，增量成本非常可控。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`urp_depth_normals_prepass_input`**：在 Unity URP 中**无需手写第二遍法线 Pass**！在自定义 `ScriptableRenderPass` 构造函数声明 `ConfigureInput(ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal)`，URP 会自动生成 `_CameraDepthNormalsTexture`（Unity 6 RenderGraph 读取 `resourceData.cameraNormalsTexture` + `resourceData.cameraDepthTexture`）。
2. **`normal_encoding_range_01_vs_signed`**：Unity URP `_CameraNormalsTexture` 使用八面体编码或 signed float 格式，必须调用 `SampleSceneNormals(uv)`（返回**世界空间**单位法线，再与世界视线 `viewDirWS` 做点积），切勿直接 `raw * 2.0 - 1.0`！
3. **`reversed_z_depth_linearization`**：必须用 `LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams)` 线性化深度后再做 Roberts Cross 差值（切忌对非线性原始深度直接求导，否则近处线条极细、远处全糊黑）。
4. **`grazing_angle_depth_threshold_modulation`**：没有掠射角阈值放大的深度描边，只要相机压低角度地面就会大片变黑；可把实验室里 `uGrazingScale` 拉到 `0` 立刻复现该经典 Bug！

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 地面或斜墙大面积被涂成脏黑色 | 掠射角相邻像素深度差大，触发了误检 | 调大 `uGrazingScale`（`6~10`）或适度提高 `uDepthThreshold` |
| 建筑棱角与衣服褶皱勾不出来 | `uNormalThreshold` 过大 | 调小 `uNormalThreshold`（`0.3~0.45`） |
| 远景角色脸部线条变黑糊成一团 | 屏幕空间固定 1~2px 线宽不随距离变细 | 在后处理中按 `smoothstep(farFadeStart, farFadeEnd, linearDepth)` 随距离淡化远景线条 |
