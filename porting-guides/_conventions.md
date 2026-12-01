# 跨引擎图形学底层约定对照表

> 本文件作为 TA Gallery 中所有 `core/*.glsl` 参考原型向商业引擎翻译的统一底层基线。凡是 `meta.yaml` 中标记的 `porting_hazards`，均需优先核对本表。

## 1. 坐标系与裁剪空间约定

| 维度 | Three.js / WebGL2 (本库参考实现) | Unity URP (DX11/12, Metal, Vulkan) | Unity URP (GLES / OpenGL) | Unreal Engine 5 | Godot 4 (Vulkan / Forward+) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **世界坐标系** | 右手系，Y-Up（前 `-Z`） | 左手系，Y-Up（前 `+Z`） | 左手系，Y-Up（前 `+Z`） | 左手系，Z-Up（前 `+X`） | 右手系，Y-Up（前 `-Z`） |
| **NDC Z 范围** | `[-1, 1]`（近 `-1`，远 `+1`） | `[1, 0]`（**Reversed-Z**：近 `1`，远 `0`） | `[-1, 1]`（常规深度） | `[1, 0]`（**Reversed-Z**） | `[1, 0]`（**Reversed-Z**，Compatibility 除外） |
| **纹理深度值** | `0` 最近，`1` 最远 | `1` 最近，`0` 最远（`UNITY_REVERSED_Z`） | `0` 最近，`1` 最远 | `1` 最近，`0` 最远 | `1` 最近，`0` 最远 |
| **纹理 UV 原点** | 左下 `(0, 0)` | 左上（RT 需注意 `UNITY_UV_STARTS_AT_TOP`） | 左下 `(0, 0)` | 左上 `(0, 0)` | 左上 `(0, 0)` |
| **法线贴图绿通道** | OpenGL (`+Y` 向上) | OpenGL (`+Y` 向上) | OpenGL (`+Y` 向上) | DirectX (`-Y` 向下) | OpenGL (`+Y` 向上) |
| **矩阵向量乘法** | `M * v`（列向量） | `mul(M, v)`（行主序存储，列向量习惯） | `mul(M, v)` | `mul(v, M)`（行向量习惯） | `M * v` |

---

## 2. 常见 `porting_hazards` 统一语义字典

| Hazard 标识符 | 核心风险 | 必查修正点 |
| :--- | :--- | :--- |
| `reversed_z_depth_comparison` | Reversed-Z 平台把近远深度完全颠倒 | 用 `#if defined(UNITY_REVERSED_Z)` 分支翻转 `<` / `>` 与 Bias 加减号 |
| `shadow_depth_raw_vs_compare_sampler` | 硬件 PCF 比较采样器只返回 `0/1` 而非原始深度 | PCSS Blocker Search 必须声明普通 `SAMPLER(sampler_PointClamp)` 采样原始深度 |
| `shadow_bias_handedness` | 法线偏移方向或深度偏移符号写反 | 法线偏移始终沿世界空间外法线 (`+N`)；深度 Bias 需区分阶段：在 Reversed-Z 下（1 近 0 远），**接收端**推向更近光源为 `receiverDepth + bias`，**投射端（ShadowCaster Pass）**推向远离光源为 `clipPos.z - bias` |
| `urp_main_light_shadow_cascade_api` | 未复用 URP 主光阴影级联或误把 Screen-Space Shadow UV 当 ShadowMap 采样 | 用 `#if defined(_MAIN_LIGHT_SHADOWS_SCREEN)` 分支保底；从 `_MainLightWorldToShadow[cascadeIndex]` 推导每级联世界-纹素比例并防范 CSM 2×2 Atlas 跨象限采越界 |
| `half_precision_depth_acne` | 移动端将深度/阴影坐标错写成 `half` (FP16) | 世界坐标、阴影坐标、深度差与 Blocker 累加强制 `float` |
| `stencil_op_mapping` | 全局 Stencil 冲突导致 UI/描边/阴影互相破坏 | 使用 `ReadMask` / `WriteMask` 隔离单个独立 bit |
| `flattened_mesh_winding_cull_off` | 平面压扁投影会翻转部分三角面绕序 | 平面阴影 Pass 必须设置 `Cull Off` |
| `ground_plane_z_fighting_offset` | 贴地网格与地面共享深度导致闪烁 | 加世界 Y 微抬升并按平台验证 `Offset`（Polygon Offset）符号 |
| `srp_batcher_cbuffer` | Unity URP 未把材质参数包进 `UnityPerMaterial` | 将全部材质 Uniform 写入 `CBUFFER_START(UnityPerMaterial)` |
| `screen_space_dither_banding` | 多阶段采样复用同一旋转相位产生条纹共振 | Blocker Search 与 PCF 阶段旋转角错开相位（如 `+ 1.5707963`）或改用蓝噪声不同通道 |
| `height_fog_horizon_singularity_nan` | 解析高度雾水平视线 `deltaY ≈ 0` 触发 `(1 - exp(-x)) / x` 的 `0/0 = NaN` | 在 `abs(x) <= 1e-4` 时退回二阶泰勒展开 `1.0 - 0.5 * x + x * x / 6.0` |
| `exp_overflow_clamping` | 高空/深谷下 `exp()` 指数参数过大在移动端 FP16 溢出为 `Inf` | 保持 `highp`/`float` 并对 `exp()` 入参做 `clamp(..., -40.0, 20.0)` |
| `reversed_z_depth_reconstruction` | 从屏幕深度重建世界坐标或判断天空像素时照搬 OpenGL 深度 `[0,1]` | 使用引擎宏 `ComputeWorldSpacePosition(uv, rawDepth, UNITY_MATRIX_I_VP)`；天空判定在 `UNITY_REVERSED_Z` 下为 `rawDepth <= 1e-5` |
| `reversed_z_depth_linearization` | 手写 OpenGL 透视深度线性化公式在 DX/Metal/Vulkan Reversed-Z 下完全失效 | Unity URP 强制改用 `LinearEyeDepth(rawDepth, _ZBufferParams)` |
| `froxel_exponential_slice_mapping` | Froxel Inject 与 Apply 切片深度映射或 `-0.5` 中心对齐不一致导致阴影偏移 | 两端共用同一对 `(uFogNear, uFogFar)` 对数/指数切片函数并对齐体素中心 |
| `froxel_thin_wall_light_leaking` | 低分辨率 3D 体素三线性插值跨过薄墙/细柱产生漏光光晕 | 加密近景网格、缩短远端覆盖深度，或叠加时域重投影与微弱深度偏置 |
| `linear_vs_srgb_fog_blend` | 在 Gamma 空间混合雾色或向 Unity Linear 项目保留原型 `pow(1/2.2)` | 雾色混合必须在 Linear 空间完成，移植进 Unity URP 时删除原型末尾的手动 sRGB 编码 |
| `forward_shader_injection_consistency` | 前向雾未覆盖所有自定义/半透明材质导致物体突兀“浮在雾外” | 将雾函数抽为统一 `.hlsl` Include，确保 Opaque/Transparent/Particle 同步调用 |
| `urp_render_graph_depth_copy` | 全屏雾效读取正在写入的主深度 RT 触发同步报错或未声明输入依赖 | Unity 6 RenderGraph 需声明 `builder.UseTexture(resourceData.cameraDepthTexture, AccessFlags.Read)` 或 `ConfigureInput(ScriptableRenderPassInput.Depth)` |
| `urp_render_graph_compute_pass` | Froxel Compute 注入与积分之间缺少 UAV 资源依赖屏障导致随机撕裂 | 通过 `renderGraph.AddComputePass` 显式声明 `FroxelInject` Write → Read 与 `FroxelAccum` Write → Read |
| `smooth_normal_tangent_space_encoding` | 蒙皮角色直接用对象空间顶点色存平滑法线导致动画形变错乱 | 离线将平滑法线转入原始 TBN 切线空间存入 `VertexColor`/`UV7`，蒙皮后用蒙皮 TBN 还原 |
| `skinned_mesh_scale_extrusion_space` | 在对象空间外扩描边遇到 `0.01` 导入尺度的 Mixamo/FBX 模型线宽缩没 | 先变换至世界/视空间并对法线归一化后再执行外扩 |
| `screen_space_rim_viewport_uv_flip` | DX/Metal 离屏渲染 UV 原点左上，导致屏幕深度偏移边缘光上下错位 | 沿视空间法线偏移屏幕 UV 时对 `offsetDir.y` 乘以 `_ProjectionParams.x` |
| `urp_depth_normals_prepass_input` | 屏幕空间描边重复手写全场景法线 Pass 或误用 `0..1` 解码 | 声明 `ConfigureInput(ScriptableRenderPassInput.Depth \| Normal)` 并使用 `SampleSceneNormals(uv)`（返回世界法线） |
| `grazing_angle_depth_threshold_modulation` | 固定深度阈值描边在掠射角把平坦地面/斜墙全部刷黑 | 随 `(1 - N·V)` 放大深度阈值，或结合法线夹角过滤平坦地面 |
| `screen_space_shower_door_artifact` | 屏幕空间排线/网点在相机或角色运动时产生“贴屏纱窗效应” | 静态建筑走世界三平面、蒙皮角色走绑定局部 UV，或按物体屏幕锚点偏移 |
| `kuwahara_register_spilling_mobile` | 8 扇区 Kuwahara 累加数组触发移动 GPU 寄存器溢出（Stack Spilling） | HLSL 严禁 `[unroll]` 嵌套大半径循环；移动端降半分辨率或退回 4 扇区/排线方案 |
