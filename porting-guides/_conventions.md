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
| `receiver_plane_depth_bias` | 静态 Bias 只能覆盖固定数量的阴影纹素，滤波半径一旦超出该范围（PCF 大核、PCSS 数十纹素的 Blocker Search / 变半径 PCF），斜坡接收面会把自身上坡侧误判为遮挡物，产生自阴影黑斑与噪点 | 用 `dFdx/dFdy(shadowCoord)` 解出接收平面 `dz/duv`，每个采样点用 `receiverDepth + dot(offsetUv, dzduv)` 比较；导数必须在任何 Early-Out 分支**之前**求值（非均匀控制流内导数未定义），并对梯度做物理上限钳制防轮廓像素爆炸 |
| `urp_main_light_shadow_cascade_api` | 未复用 URP 主光阴影级联或误把 Screen-Space Shadow UV 当 ShadowMap 采样 | 用 `#if defined(_MAIN_LIGHT_SHADOWS_SCREEN)` 分支保底；从 `_MainLightWorldToShadow[cascadeIndex]` 推导每级联世界-纹素比例并防范 CSM 2×2 Atlas 跨象限采越界 |
| `half_precision_depth_acne` | 移动端将深度/阴影坐标错写成 `half` (FP16) | 世界坐标、阴影坐标、深度差与 Blocker 累加强制 `float` |
| `stencil_op_mapping` | 全局 Stencil 冲突导致 UI/描边/阴影互相破坏 | 使用 `ReadMask` / `WriteMask` 隔离单个独立 bit |
| `flattened_mesh_winding_cull_off` | 平面压扁投影会翻转部分三角面绕序 | 平面阴影 Pass 必须设置 `Cull Off` |
| `ground_plane_z_fighting_offset` | 贴地网格与地面共享深度导致闪烁 | 加世界 Y 微抬升并按平台验证 `Offset`（Polygon Offset）符号 |
| `srp_batcher_cbuffer` | Unity URP 未把材质参数包进 `UnityPerMaterial` | 将全部材质 Uniform 写入 `CBUFFER_START(UnityPerMaterial)` |
| `screen_space_dither_banding` | 多阶段采样复用同一旋转相位产生条纹共振 | Blocker Search 与 PCF 阶段旋转角错开相位（如 `+ 1.5707963`）或改用蓝噪声不同通道 |
| `height_fog_horizon_singularity_nan` | 解析高度雾水平视线 `deltaY ≈ 0` 触发 `(1 - exp(-x)) / x` 的 `0/0 = NaN` | 在 `abs(x) <= 1e-4` 时退回二阶泰勒展开 `1.0 - 0.5 * x + x * x / 6.0` |
| `exp_overflow_clamping` | 高空/深谷下 `exp()` 指数参数过大在移动端 FP16 溢出为 `Inf` | 保持 `highp`/`float` 并对 `exp()` 入参做 `clamp(..., -40.0, 20.0)` |
| `reversed_z_depth_reconstruction` | 从屏幕深度重建世界坐标或判断天空像素时照搬 OpenGL 深度 `[0,1]`，或在 GLES3 (`!UNITY_REVERSED_Z`) 漏掉 `[0,1]→[-1,1]` 重映射 | 先在 `!UNITY_REVERSED_Z` 下用 `lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)` 再喂给 `ComputeWorldSpacePosition`；天空判定在 `UNITY_REVERSED_Z` 下为 `rawDepth <= 1e-5` |
| `reversed_z_depth_linearization` | 手写 OpenGL 透视深度线性化公式在 DX/Metal/Vulkan Reversed-Z 下完全失效 | Unity URP 强制改用 `LinearEyeDepth(rawDepth, _ZBufferParams)` |
| `froxel_exponential_slice_mapping` | Froxel Inject 与 Apply 切片深度映射或 `-0.5` 中心对齐不一致导致阴影偏移 | 两端共用同一对 `(uFogNear, uFogFar)` 对数/指数切片函数并对齐体素中心 |
| `froxel_thin_wall_light_leaking` | 低分辨率 3D 体素三线性插值跨过薄墙/细柱产生漏光光晕 | 加密近景网格、缩短远端覆盖深度，或叠加时域重投影与微弱深度偏置 |
| `linear_vs_srgb_fog_blend` | 在 Gamma 空间混合雾色或向 Unity Linear 项目保留原型 `pow(1/2.2)` | 雾色混合必须在 Linear 空间完成，移植进 Unity URP 时删除原型末尾的手动 sRGB 编码 |
| `forward_shader_injection_consistency` | 前向雾未覆盖所有自定义/半透明材质导致物体突兀“浮在雾外” | 将雾函数抽为统一 `.hlsl` Include，确保 Opaque/Transparent/Particle 同步调用 |
| `urp_render_graph_depth_copy` | 全屏雾效读取正在写入的主深度 RT 触发同步报错或未声明输入依赖 | Unity 6 RenderGraph 需声明 `builder.UseTexture(resourceData.cameraDepthTexture, AccessFlags.Read)` 或 `ConfigureInput(ScriptableRenderPassInput.Depth)` |
| `urp_render_graph_compute_pass` | Froxel Compute 注入与积分之间缺少 UAV 资源依赖屏障导致随机撕裂 | 通过 `renderGraph.AddComputePass` 显式声明 `FroxelInject` Write → Read 与 `FroxelAccum` Write → Read |
| `smooth_normal_tangent_space_encoding` | 蒙皮角色直接用对象空间顶点色存平滑法线导致动画形变错乱 | 离线将平滑法线转入原始 TBN 切线空间存入 `VertexColor`/`UV7`，蒙皮后用蒙皮 TBN 还原 |
| `skinned_mesh_scale_extrusion_space` | 在对象空间外扩描边遇到 `0.01` 导入尺度的 Mixamo/FBX 模型线宽缩没 | 先变换至世界/视空间并对法线归一化后再执行外扩 |
| `screen_space_rim_viewport_uv_flip` | DX/Metal 离屏 UV 翻转处理不当（在 `GetNormalizedScreenSpaceUV` 后误再乘 `_ProjectionParams.x` 会引发二次反转！） | 若用 `GetNormalizedScreenSpaceUV(positionCS)`（已统一为 Y-Up）则直接加 `normalVS.xy` 且除以 `_ScaledScreenParams.xy`；仅当在 Clip Space 偏移后走 `ComputeScreenPos` 时才乘 `_ProjectionParams.x` |
| `depth_rim_perspective_scale_clamp` | 固定屏幕像素宽度边缘光在远距吞噬角色五官，或 `half2` 下 `1e-5` 被移动 GPU FTZ 归零产生 NaN | 乘以 `clamp(6.0 / max(selfEyeZ, 1.0), 0.45, 1.15)` 随距离收细，且 `offsetDir` 保持 `float2` |
| `urp_depth_normals_prepass_input` | 屏幕空间描边重复手写全场景法线 Pass 或误用 `0..1` 解码 | 声明 `ConfigureInput(ScriptableRenderPassInput.Depth \| Normal)` 并使用 `SampleSceneNormals(uv)`（返回世界法线） |
| `grazing_angle_depth_threshold_modulation` | 固定深度阈值描边在掠射角把平坦地面/斜墙全部刷黑 | 随 `(1 - N·V)` 放大深度阈值，或结合法线夹角过滤平坦地面 |
| `screen_space_shower_door_artifact` | 屏幕空间排线/网点在相机或角色运动时产生“贴屏纱窗效应” | 静态建筑走世界三平面、蒙皮角色走绑定局部 UV，或按物体屏幕锚点偏移 |
| `kuwahara_register_spilling_mobile` | 8 扇区 Kuwahara 累加数组触发移动 GPU 寄存器溢出（Stack Spilling） | HLSL 严禁 `[unroll]` 嵌套大半径循环；移动端降半分辨率或退回 4 扇区/排线方案 |
| `hdr_vs_ldr_lut_domain_order` | 把 LDR 3D LUT 错误地接在 Tonemapping 之前，直接截断超过 1.0 的 HDR 高光 | LDR 3D LUT 必须在 Tonemapping 之后采样；若需 Tonemapping 前调色，必须采用 Log-C / ACEScct 编码的 HDR LUT |
| `lut_half_texel_clamp_bleeding` | 2D Strip 3D LUT 查表未做半纹素内缩，导致相邻蓝色切片跨界渗色出现红/青杂边 | U/V 均按 `0.5 / N + color * (N - 1) / N` 内缩，并分片读取 `slice0/slice1` 手动插值 |
| `aces_vs_agx_orange_hue_skew` | ACES Filmic 在极端高亮度橙红火焰/霓虹上向亮黄漂移且高饱和蓝偏紫 | 对火焰、赛博霓虹或高饱和风格化项目优先评估 AgX 或 Khronos PBR Neutral |
| `double_gamma_encoding_in_urp` | 移植 WebGL2 原型时忘记删掉末尾 `pow(ldr, 1/2.2)`，在 Unity Linear 管线下造成双重 Gamma 提亮泛白 | Unity URP 输出至 sRGB Backbuffer/Swapchain 时由硬件自动编码，严禁在 Shader 内手写 `pow(1/2.2)`（除非特意输出给非 sRGB 的 LDR+Luma 中间纹理供 FXAA 使用） |
| `urp_baked_internal_lut_pipeline` | 在 URP 里重复堆叠独立 Tonemap + LUT Pass 导致 TBDR 带宽暴涨 | 优先复用 URP 内置 `ColorGradingLut`（将白平衡/曝光/Tonemap/外部 LUT 预烘焙至单张 Log LUT）并在 `UberPost` 合并执行 |
| `karis_average_firefly_suppression` | 未在 Bloom 首级降采样使用 Karis 逆亮度加权，导致单个极亮高光像素在相机微动时闪烁成巨大亮斑 | Prefilter 首级 1/2 降采样必须对子块按 `1 / (1 + max3(rgb))` 加权（仅限首级，勿在后续 Mip 重复使用以免压塌整体能量） |
| `hdr_r11g11b10f_nan_clamping` | 极亮高光或除零产生 `NaN`/`Inf` 或负值在无符号 `R11G11B10F` RT 上扩散成全屏黑块 | Prefilter/Resolve 入口先执行 `clamp(rgb, 0.0, 65000.0)` 并用 `isnan`/安全最大值兜底 |
| `bloom_energy_conserving_scatter` | 上采样阶段简单 `low + high` 叠加导致多层金字塔能量爆炸发白 | 使用 `lerp(highMip, upsampledLowMip, scatter)` 保持能量守恒 |
| `urp_render_graph_mip_chain_management` | 在 Unity 6 RenderGraph 中漏掉金字塔各级临时纹理依赖或读写同一张 RT 产生反馈死循环 | 按 Mip 分别创建 `down[0..M-1]` 与 `up[0..M-2]`（或严格乒乓），每个 Pass 显式声明 `UseTexture(Read)` 与 `SetRenderAttachment(Write)` |
| `ssao_view_space_reconstruction_reversed_z` | 误用 `ComputeViewSpacePosition` 的左手 `+Z` 约定与 `UNITY_MATRIX_V` 右手 `-Z` 法线混算，或 Android GLES3 漏做 `[0,1]→[-1,1]` 重映射 | 在 `!UNITY_REVERSED_Z` 先做 `deviceDepth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)`；调完 `ComputeViewSpacePosition(uv, deviceDepth, _InvGPUProj)` 后立即 `posVS.z = -posVS.z` 对齐右手 `-Z` 视图空间；C# 显式传 `GL.GetGPUProjectionMatrix(proj, true).inverse` |
| `ssao_gtao_horizon_angle_clamping` | GTAO 地平线角未夹取至表面法线半球 `[n - pi/2, n + pi/2]` 或 `acos` 入参越界产生 NaN | 强制 `acos(clamp(cosH, -1.0, 1.0))` 并将 `h1/h2` 夹取在 `[n - HALF_PI, n + HALF_PI]`，再乘 `projNLen` 保证斜视角积分为 1 |
| `ssao_thin_object_range_check_halo` | 前景物体边缘采样到远方背景深度，在背景墙上形成一圈虚假黑晕（Halo） | 按采样点三维距离做二次衰减（GTAO）或 `smoothstep(0, 1, R / abs(P.z - occ.z))`（SSAO） |
| `urp_ssao_depth_normals_prepass_cost` | Forward 移动端为 SSAO 开启全场景 `DepthNormals` Pass 导致不透明 DrawCall 翻倍 | 移动端若 DrawCall 吃紧，优先在 AO Shader 内由深度差分重建近似法线，或评估是否改用离线烘焙 AO |
| `bilateral_blur_depth_normal_edge_stop` | 对 AO 用普通高斯模糊导致墙角黑影溢到白色前景物体上 | 必须使用分离式 H+V 跨边双边滤波，同时以线性深度差与视图法线点积止边 |
| `dof_foreground_bleed_coc_sign` | DoF 未区分近/远景 CoC 正负号，导致远景高亮背景渗色污染合焦主体边缘 | 使用带符号 CoC（负=近景、正=远景），对 `sCoc > 0 && sCoc > centerCoc` 的远景样本截断半径至 `min(sRad, centerRad)` |
| `dof_coc_half_res_packing_bandwidth` | 全分辨率下对 Color 与 CoC 分开两次采样导致 Bokeh Gather 带宽翻倍爆帧 | 预打包 `RGBA16F(hdrRGB, coc*0.5+0.5)` 且移动端降至 1/2 分辨率运行 Gather |
| `fxaa_srgb_luma_in_alpha` | 在 FXAA 内重复做 9 次 RGB→Luma 点积，或在 Linear 空间算 Luma 导致暗部锯齿漏检 | 在前序 Tonemap Pass 末尾顺手将感知亮度 `dot(srgb, vec3(0.299, 0.587, 0.114))` 写入 RGBA8 的 Alpha 通道 |
| `fxaa_must_run_after_tonemapping` | 把 FXAA 错排在 HDR Tonemapping 之前，高亮度霓虹与暗部梯度失真 | FXAA 必须运行在 Tonemapping 之后的 LDR sRGB 缓冲上 |
| `fxaa_requires_bilinear_sampler` | FXAA 采样器误配 `Point / Nearest`，亚像素 UV 偏移退化为硬阶梯跳变 | 输入 LDR+Luma 纹理必须绑定 `LinearClamp` 双线性采样器 |
| `fxaa_ui_text_blur_order` | 把 FXAA 挂在叠完 UI 之后的帧缓冲上导致小号 UI 文字模糊发虚 | FXAA 仅处理 3D 场景后处理链末尾，UI/HUD 必须在 FXAA 之后绘制 |
| `taa_halton_jitter_unjittered_mv` | 用带 Jitter 的矩阵算 Motion Vector 导致静态画面每帧 1px 抖动发糊 | 相机渲染用 Jittered 投影矩阵，但 Motion Vector Pass 严格使用 Unjittered `prevVP / currVP` |
| `taa_ycocg_variance_clipping_ghosting` | 简单 RGB Min/Max Clamp 抑不住运动拖影或产生色彩过冲 | 转入 Reinhard 亮度压缩 + YCoCg 空间，按 3×3 均值与标准差做 Ray-AABB Variance Clipping |
| `taa_catmull_rom_history_sharpness` | 历史帧直接用双线性采样经过多帧递归反馈把画面糊成马赛克 | 使用 5-Tap 近似 Catmull-Rom 采样历史帧，并按需在后处理末尾叠加 RCAS 锐化 |
| `taa_mip_bias_and_reactive_mask` | 时域超分未调负 Mip Bias 导致贴图糊化，且粒子/UV 动画无 Reactive Mask 产生严重残影 | 按 `-log2(displayW / renderW)` 设置全局纹理 Mip Bias，并对无速度矢量特效写入 R8 Reactive Mask 降历史权重 |
| `terrain_splatmap_addpass_overdraw` | Unity Terrain 单块超过 4 层自动触发 `AddPass` (`Blend One One`) 整块重绘，导致移动端 Overdraw 与阴影采样翻倍 | 移动端严格限制单块 ≤ 4 层，或改用 `Texture2DArray` + 每像素 Top-3 权重索引单 Pass 渲染 |
| `terrain_planar_uv_cliff_stretching` | 70°+ 陡峭峡谷岩壁仅用世界 XZ 平面 UV 产生严重纵向拉丝条纹 | 仅对陡崖岩层启用坡度自适应三平面（`N.y <= threshold`）或 IQ Biplanar 双轴侧向投影 |
| `terrain_linear_blend_muddy_seams` | 纯线性权重混叠让草地半透明浮在石块顶面呈“糊泥感” | 把各层高度图打包进 `Albedo.a` 或 Unity `MaskMap.b` 执行高度竞争混合 |
| `linear_vs_srgb_terrain_albedo` | 移植 WebGL2 地形原型时保留 `pow(albedo, 2.2)` 与末尾手动 `pow(1/2.2)`，在 Unity Linear 管线下双重 Gamma 失真 | Unity Albedo 贴图保持 `sRGB` 采样由硬件自动解码为 Linear，Shader 内删除原型手动 `pow(2.2)` 与末尾 `tonemapAndSrgb` |
| `terrain_height_blend_zero_weight_leak` | 高度混合直接写 `h + w` 导致 `w == 0` 的高凸材质层在纯草地上意外露头渗漏 | 使用 `w + h * smoothstep(0, 0.12, w)` 门控并乘以 `step(0.001, w)` 保险 |
| `terrain_height_blend_distance_aliasing` | 极窄 `blendDepth`（如 `0.03`）在远景产生子像素高度跳变闪烁 | 随相机距离平滑放宽有效 `blendDepth` 并适度衰减远景法线强度 |
| `terrain_triplanar_negative_axis_normal_sign` | 三平面法线未乘对应轴的带符号几何法线分量（`geomN.x/y/z`），导致 `-X / -Z` 背向悬崖光照反转 | 严格按 Whiteout 公式：`nX = (tX.z * N.x, tX.y + N.y, tX.x + N.z)` 等保持平坦法线恒等于 `N` 且正负壁面光照一致 |
| `terrain_biplanar_explicit_grad_mip_seam` | 在坡度自适应分支或 Biplanar 动态选轴内直接用普通 `SAMPLE_TEXTURE2D` 引发轴交界 1px Mipmap 亮线 | 在分支外先算 `ddx(pScaled)` / `ddy(pScaled)`，分支内统一使用 `SAMPLE_TEXTURE2D_GRAD` |
| `terrain_triplanar_branch_divergence_mobile` | 对全部 4 层地表无脑跑全屏 3 轴三平面导致纹理带宽直接 ×3 崩溃 | 只对悬崖岩层（Layer 2）执行 Triplanar，且平缓地面走 `N.y > threshold` 快速 1× 平面通道 |
| `terrain_stochastic_missing_texture_grad_seam` | Hex/Simplex 随机反平铺忘记传旋转后的解析导数，在每个三角形晶格边界出现 1px 模糊 Mip 裂纹 | 对连续原 `uv` 求 `ddx/ddy` 后乘各顶点旋转矩阵 `mul(rotMat, duvdx)` 再喂给 `SAMPLE_TEXTURE2D_GRAD` |
| `terrain_stochastic_rotated_normal_counter_rotate` | 随机旋转法线贴图后未把解包切线法线 `n.xy` 反向旋转 `-θ`，导致相邻晶格受光方向错乱 | 采样切线法线后立即执行 `n.xy = mul(transpose(rotMat), n.xy)` 旋回世界切线基 |
| `terrain_stochastic_contrast_gray_mush` | 用线性重心权重直接平均 3 次随机采样导致三角形中心对比度坍缩糊成灰泥 | 对重心权重做对比度锐化 `pow(rawW, contrast)`（`contrast ≈ 4~7`）后重归一化 |
| `terrain_triplanar_x_stochastic_9x_explosion` | 对同一材质层同时实时叠加 `Triplanar(3×) × Hex-Tiling(3×) = 9×` 采样击穿移动端带宽 | 平缓主地表用 Hex-Tiling，陡峭悬崖层用 Triplanar；若需兼得请通过 RVT 烘焙缓存 |
| `terrain_cdlod_morph_range_2lod_jump` | CDLOD 形变起点过早（如 `0.65`）或 `lodFactor` 过小导致粗邻节点沿共享边提前形变撕开 T-Junction 裂缝，或 CPU 3D 距离与 VS 2D 距离不一致 | 严格满足 `(2*alpha - 1) * lodFactor >= sqrt(2)`（推荐 `alpha = 0.86`, `lodFactor >= 2.0`），最粗根 LOD 禁用形变，且 CPU 四叉树与 VS 统一使用 2D XZ 距离 |
| `terrain_cdlod_vtf_half_float_linear_filter` | WebGL2 误用 `RGBA32F`+`LinearFilter` 黑屏；或 Unity 误把 `R16_UNorm` 当 `RGBA16F` 读取 `.gba` 宏法线导致全图法线损坏 | WebGL2 用 `RGBA16F`+`textureLod(...,0)`；Unity 生产大世界拆为 `R16_UNorm` 高度图（消除 FP16 台阶）+ 独立 `RG8/BC5` 宏法线图，UV 按 `(normUv*(N-1)+0.5)/N` 半纹素居中 |
| `terrain_cdlod_quad_diagonal_winding_flip` | 单元 Quad 对角线朝向与奇数顶点收缩方向不匹配引发退化翻转；或 `mod(grid, 2.0)` 浮点误差导致偶数顶点被错滑 2 格 | Quad 对角线连 `(x,z)→(x+1,z+1)`（Unity 保持 CW 正面），奇偶判定先 `floor(g+0.5)` 再用 `frac(gridInt*0.5)*2.0` |
| `terrain_cdlod_sample_height_after_morph` | 先采样高度再做 XZ Morph 导致过渡边缘高度与粗糙父层不重合产生缝隙与跳变 | 必须先执行 `morphedXZ` 再按 `morphedXZ` 采样高度图，且片元宏法线直接读取高精度法线图解耦 LOD |
| `terrain_rvt_physical_tile_border_padding` | RVT 物理图集瓦片紧挨无边框填充，双线性/各向异性采样吸进相邻无关瓦片出现亮格线 | 物理瓦片四周预留 `4~8px` Border Padding，采样时内缩 `localUv` 并按 `innerPx / atlasPx` 缩放 `ddx/ddy` |
| `terrain_rvt_feedback_readback_latency` | `AsyncGPUReadback` 2~3 帧延迟期间缺页未指向祖先低清页导致镜头快转闪黑块 | Top Mip 常驻物理池永不驱逐，Indirection Table 缺页默认指向最近已驻留的祖先低清 Mip |
| `terrain_gpu_tessellation_cracks_and_mobile_ban` | 在移动端强开 DX11 式硬件 Hull/Domain 曲面细分导致 TBDR 性能崩塌或驱动崩溃 | 移动端禁用硬件 Tessellation，改用 CDLOD 或 Compute 驱动四叉树 + SSE 误差细分 |
| `foliage_alpha_test_early_z_late_zs` | 植被片元 `discard`/`clip` 禁用移动 TBDR 硬件 Early-Z（Mali 触发 `has_late_zs_update: true`）且造成透明区严重 Overdraw | 大面积草海优先改用零 `discard` 几何实例化草叶；必须用 Alpha-Test 叶片时采用 Tight 紧贴多边形 + 树冠实心内胆降低 Overdraw |
| `foliage_alpha_mipmap_coverage_fade` | 细草/树叶贴图在低级 Mipmap 与周围 `alpha=0` 平均后迅速跌破 0.5，导致远处植被凭空蒸发秃顶 | Unity Texture Importer 勾选 `Mip Maps Preserve Coverage`，或结合 MSAA 开启 `AlphaToMask On` |
| `foliage_alpha_edge_black_fringe_dilation` | Alpha-Test 贴图透明区 RGB 保持黑色 `(0,0,0)`，双线性滤波在叶缘混出脏黑描边 | 资产导出管线必须对 Alpha 贴图执行 RGB 边缘颜色外扩（Dilation / Solidify） |
| `foliage_double_sided_normal_flip` | 双面植被（`Cull Off`）片元未按正反面翻转法线导致背光面明暗反转跳变 | 片元使用 `gl_FrontFacing`（HLSL `FRONT_FACE_TYPE face : FRONT_FACE_SEMANTIC` / `IS_FRONT_VFACE`）翻转背面法线 |
| `foliage_view_space_edge_on_thickening` | 单片细长几何草叶侧对相机时投影宽度趋近 0px 引发剧烈细线闪烁 | 在顶点着色器按 `1 - abs(dot(bladeFwdXZ, viewDirXZ))` 自动加宽草叶防止侧扁塌陷 |
| `foliage_bezier_arc_length_preservation` | 用简单 `pos.xz += wind * t` 吹草或压草导致草叶被拉长变形像橡皮条 | 必须通过俯仰角 `(sinA, cosA)` 同步降低草尖 `Y` 并推进 `XZ` 保持弧长严格守恒 |
| `foliage_root_terrain_color_matching` | 草根与下方地表颜色脱节导致每根草叶底部露出扎眼的硬插接缝 | 草根着色同步采样/匹配下方地表宏观色调（或 RVT 底色）并叠加根部 AO 压暗 |
| `foliage_far_subpixel_blade_thinning` | 远景密集 5 三角几何草叶退化为亚像素微三角形拖垮移动 TBDR 2×2 Quad 利用率 | 远景降级为 3 顶点单三角 LOD + 随机丢弃 60%~75% 实例并按 `rsqrt(keepProb)` 补偿加宽 + 尽头高度渐隐至 0 |
| `foliage_trail_rt_sliding_window_snap` | 大世界压草 Trail RT 窗口偏移符号写反（拖尾随主角 2× 漂移）、边界 clamp 拖出全屏条纹，或未整格吸附反复糊化 | 窗口中心按 `floor(pos/texelSize)*texelSize` 吸附，`prevUv = uv + (currCenter - prevCenter)/W` + `PointClamp` 采样，VS 加 `smoothstep(0, 0.06, edgeDist)` 边缘淡出 |
| `foliage_trample_bend_arc_length_stretch` | 压草仅做水平平移拉长草叶，或逆风脚印边缘 `normalize(mix(a,-a,0.5))` 引发 `NaN` 尖刺 | 用俯仰角 `(sinA, cosA)` 同步压低草尖保持弧长守恒，方向混合改用最短弧 `atan2` 旋转插值 |
| `foliage_trail_rt_neutral_clear_05` | `RGBA8` 压痕 RT 在 60/120 FPS 指数衰减触发量化停滞（尾迹永久卡在 31%~62%！）、`0.5` 编码有 `+0.00392` 偏置，或清屏为 `(0,0,0)` 把草压歪 | 优先使用 `RGBA16F`（精确 `0.0` 中性值且指数衰减零停滞）；若回退 `RGBA8`，须用 C# 累积线性衰减 `>= 1.5/255`、中性清屏 `(0.5,0.5,0,1)` 并按 `crush > 0.005` 门控解码 |
| `foliage_normal_transfer_offline_vs_runtime` | 在运行时每帧额外携带 `aCanopyCenter` 顶点流增加顶点带宽 | 生产环境应在 Blender/Maya 用低模球离线执行法线传递烘焙进顶点 `NORMAL`，运行时零额外开销 |
| `foliage_trunk_canopy_wind_detachment` | 树干与树叶使用不同的风动相位或高度函数导致树冠随风脱离树枝漂浮 | 树干与树叶必须严格共用同一套 Tier-1 整树主摆动公式与每棵树 `uTreePhase`；`ShadowCaster` 同步施加风动 |
| `foliage_impostor_hemi_octahedron_mapping` | 烘焙正交相机的天顶 `up` 向量或八面体映射公式与运行时公告牌基向量不一致导致俯视旋转 90° | 烘焙器与运行时顶点着色器共用同一 `hemiOctToDir / dirToHemiOct` 与天顶 `up=(0,0,-1)` 约定 |
| `foliage_impostor_atlas_cell_bleed_clamp` | 采样八面体图集单个视角格时未做半纹素内缩，双线性滤波吸进相邻视角树梢杂边 | 单元格局部 UV 先 `clamp(cellUv, 0.5/cellRes, 1 - 0.5/cellRes)` 再映射进 `8×8` 图集 |
| `foliage_impostor_local_normal_relighting` | 把受光颜色烤死在 Impostor 图集里导致换时间段或旋转太阳时远景森林光照穿帮 | 烘焙纯无光照 Albedo + 树局部空间法线/AO，运行时把法线按实例 `yaw` 旋回世界空间实时打光 |
| `foliage_dither_crossfade_shadow_consistency` | 远景树跨 LOD 抖动溶解未同步到 `ShadowCaster` 或用透明混合导致深度排序闪烁 | 在不透明通道用屏幕空间 Bayer 4×4 `clip` 做 LOD 溶解，并同步应用到 `ShadowCaster`（Unity 原生 `LOD_FADE_CROSSFADE`） |
| `foliage_hiz_prev_frame_disocclusion_pop` | 上一帧 Hi-Z 遮挡剔除在相机快速转过障碍物边缘时引发 1 帧植被闪现 | 近景 8~12 米内跳过 Hi-Z 仅做视锥剔除，或采用 Two-Phase Occlusion Culling |
| `foliage_compute_indirect_args_reset_barrier` | Compute 裁剪前未清零 `IndirectArgs[1]` (`instanceCount`) 导致跨帧无限累加崩驱动 | 每帧 Dispatch 前通过 Reset Pass 清零 `instanceCount` 并显式插入 RenderGraph UAV 依赖屏障 |
| `foliage_nanite_wpo_disable_distance` | 对整片远景 Nanite 森林全程开启顶点风动导致虚拟阴影贴图每帧全量失效掉帧 | 必须配置 `WPO Disable Distance`（25~45m 外冻结顶点风动）保住 VSM 阴影页缓存命中率 |
| `nav_zero_gc_hot_path_typed_pool` | 在寻路/避障热路径中 `new List/Dictionary/PriorityQueue` 或 Lambda 闭包导致手机端每帧 GC 抖动卡顿 | 全部寻路草稿区与空间哈希必须预分配扁平数组（Unity `NativeArray` / `stackalloc`），保证热路径 `GC.Alloc == 0 B/帧` |
| `nav_astar_stamp_reset_overflow` | 每次 A* 搜索都 `Array.Clear(W*H)` 刷洗 L1 缓存，或用 `ushort` 时间戳跑几分钟溢出撞号导致寻路损坏 | 采用 `uint` 递增时间戳 `searchStamp++` 实现 O(1) 清零，并在接近 `uint.MaxValue - 1` 时执行安全全表清零回绕 |
| `nav_grid_diagonal_corner_cutting` | 网格 8 邻域斜向移动或 LOS 视线拉直未检查两侧正交墙格，导致实体斜穿墙角卡死 | 斜向步进 `(dx, dz)` 强制校验 `(x+dx, z)` 与 `(x, z+dz)` 均可通行，障碍栅格按 `0.7~1.0 * agentRadius` 预膨胀 |
| `nav_jps_uniform_cost_limitation` | 对包含泥潭/公路/危险区等多级权重的地图强套标准 JPS 导致绕路错误或彻底失去最优性 | JPS 仅适用于均匀二值通行图；带权重地形改用加权 A*、NavMesh 多边形区域权重或 Flow Field |
| `nav_time_sliced_replan_budget` | 百人以上单位在同一帧同步触发 A* 重规划造成 10~30 ms 单帧 CPU 尖峰掉帧 | 使用固定容量环形请求队列执行分帧限流（Time-Slicing，每帧限 4~12 次），或切换至 Flow Field / NavMesh |
| `nav_funnel_winding_handedness_flip` | Three.js 右手 Y-Up 与 Unity 左手 Y-Up 坐标系切换导致 Simple Stupid Funnel 左右 Portal 颠倒、路径穿墙乱折 | 移植到 Unity 左手系时必须验证 `triArea2(Apex, Left, Right)` 符号并与 Portal `(left, right)` 绕序严格对齐（单 L 型拐角单测验证） |
| `nav_navmesh_clearance_bake_radius` | Funnel 拉直路径紧贴多边形顶点拐弯，若烘焙 NavMesh 未外扩 `agentRadius` 会导致角色半身嵌墙 | 离线/运行时烘焙 NavMesh 时务必设置 `agentRadius` 障碍膨胀净空 |
| `nav_corridor_agent_offmesh_clamp` | 实体被技能击退或局部避障挤出 NavMesh 边界后 `locatePolygon` 返回 `-1` 导致 AI 永久卡死 | 定位失败时必须执行最近多边形边缘投影回退（Nearest Polygon Clamp）并拉回可行走区 |
| `nav_unity_navmesh_offmesh_link_sync` | 在 Burst Job 中使用 `NavMeshQuery` 却未注册依赖，主线程动态更新/卸载 `NavMeshSurface` 引发原生野指针崩溃 | 所有 `NavMeshQuery` Job 必须通过 `NavMeshWorld.GetDefaultWorld().AddDependency(jobHandle)` 注册同步屏障 |
| `nav_flowfield_diagonal_wall_leak` | Flow Field 积分场用 8 邻域扩散或双线性采样未清零墙体权重，导致单位被吸进薄墙角卡死 | 积分场严格使用 4 邻域泛洪，向量提取采用墙面感知中心差分，双线性采样时墙体格权重强制置 0 |
| `nav_flowfield_unique_goal_explosion` | 为 500 个各自拥有不同终点的单位各自生成一张流场导致内存与 CPU 爆炸 | 流场仅用于少数共享目标并配 LRU 缓存（上限 8~16 张）；大世界须拆为 Sector/Portal 分块流场，高独立目标场景改用 NavMesh |
| `nav_spatial_hash_cell_size_2r` | 空间哈希单格边长小于最大感知半径 `avoidRadius/neighborDist` 却只查 `3×3` 九宫格，漏检高速逼近邻居 | 强制满足 `cellSize >= max(2 * agentRadius, queryRadius)`，或按 `ceil(queryRadius / cellSize)` 动态扩展搜索格半径 |
| `nav_steering_force_cancellation_deadlock` | 传统 Boids 将迎面排斥力与前向寻路力矢量直接相加产生零合力，角色在柱子/来人正前方原地抽搐 | 改用 16 槽位 Context Steering 标量危险掩码（`max(0, interest[s] - danger[s])`），保留 `0.10~0.15` 动量偏置打破对称僵局 |
| `nav_orca_infeasible_lp3_fallback` | 简版 ORCA 省略 `linearProgram3` 投影回退，或在墙体硬约束无解时未释放 `lockedObst` 导致回退到原始 `prefVel` 穿墙或输出 `NaN` | 必须完整实现 `linearProgram3`，当 `beginLine < numObstLines` 时设 `lockedObst = 0` 最小化最大墙体穿透，并做 `isfinite` 兜底 |
| `nav_orca_static_wall_full_responsibility` | 将静态墙体按 `0.5 * u` 构造、穿透推离速度超过 `MaxSpeed` 击穿 LP1 判别式，或中心入墙时 `dSq < 1e-8` 直接 `continue` 忽略墙体 | 静态障碍按 `1.0 * u` 排在最前端，推离速度严格钳制 `< 0.92 * MaxSpeed`，中心入墙按最近边面法线弹出，`wallSenseDist >= timeHorizonObst * maxSpeed + r` |
| `nav_fixed_timestep_determinism` | 在变长 `Update(Time.deltaTime)` 中推进避障与位置积分导致帧率波动时轨迹发散、联机帧同步失步 | 核心仿真必须在 `FixedUpdate` 固定 `dt` 中推进，空间哈希按代理 ID 升序构建；强帧同步需开启 Burst `FloatMode.Deterministic` 或定点数 |
| `nav_burst_soa_nativearray_dispose` | 持久化 `NativeArray` 忘记释放、`stackalloc` 缺 `.asmdef` `allowUnsafeCode`，或对含 `math.isfinite` 的 Job 误用 `FloatMode.Fast` 剥离 NaN 防护 | 在 `OnDestroy` 先 `Complete()` 再 `Dispose()`；含 `isfinite` 的 Job 使用 `FloatMode.Default`/`Deterministic`（严禁 `FloatMode.Fast`）；`stackalloc` 配 `.asmdef` 或用 `FixedList512Bytes` |
| `water_flowmap_dual_phase_pulsing` | 流向图单周期流速过快或未加相位偏移导致水面周期性“心跳脉动” | 降低流向周期频率，两相位差 `0.5` 并对第二相位叠加非零随机 UV 偏移（如 `vec2(0.37, 0.61)`）与三角波权重混合 |
| `water_tangent_normal_y_up_swizzle` | 切线空间法线（`+Z` 朝上）直接当世界空间 `Y-Up` 法线使用导致水面高光与折射方向偏转 90° | 在水平 `XZ` 水面上重排为 `vec3(nTS.x, max(0.15, nTS.z), nTS.y)` 或通过标准 TBN 矩阵变换 |
| `water_transparent_zwrite_sorting` | 半透明前向水体误开 `ZWrite On` 遮挡水下/水面后续粒子，或误放 `Opaque` 队列导致背景不可见 | 前向透明水体用 `Queue="Transparent"` + `ZWrite Off` + `Blend SrcAlpha OneMinusSrcAlpha`；抓屏折射水体用 `Queue="Transparent"` 且不写深度或单独控制排序 |
| `water_refraction_foreground_depth_leak` | 朴素屏幕折射直接用偏移后 `refrUv` 采样 `OpaqueTexture`，将伸出水面的前景石柱/角色腿部像素拉进周围水面形成脏光晕 | 偏移后先二次采样 `SampleSceneDepth(refrUv)`；若 `refrWaterDepth < 0`（样本在水面之前），立即回退至未偏移 `screenUv` |
| `water_reversed_z_depth_linearization` | 直接照抄 WebGL2 `[0..1]` 深度反推公式导致 Reversed-Z 平台水深全黑，或在 Android GLES3 (`!UNITY_REVERSED_Z`) 直接把 `[0..1]` 传给 `ComputeWorldSpacePosition` 导致焦散错位/天空 `NaN` | 深度差用 `LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams)`；重建世界坐标前在 `!UNITY_REVERSED_Z` 用 `lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth)` 重映射并跳过天空像素 |
| `water_caustics_world_pos_reconstruct_uv_flip` | 在 `UNITY_UV_STARTS_AT_TOP` 平台传入未翻转 screenUv 重建水底世界坐标导致水下焦散上下倒挂，或硬编码水面 `Y=0` 导致高海拔湖面焦散漂移 | 使用 URP `GetNormalizedScreenSpaceUV(IN.positionHCS)` + `ComputeWorldSpacePosition`，且投影高度差用 `(bedWorldPos.y - vWorldPos.y)` |
| `water_urp_copy_color_downsampling` | 移动端开启全分辨率 `Opaque Texture` 抓屏导致 TBDR 每帧多耗 15~25 MB 外部内存带宽 | 在 URP Asset 将 `Opaque Downsampling` 设为 **`2x Bilinear`**（省 75% 带宽；配合 `refrWaterDepth < 0.05` 防半分辨率柱体边缘渗透） |
| `water_gerstner_steepness_sum_loop` | 多组 Gerstner 波陡度系数之和 $\sum Q_i > 1.0$（或再乘 `uWaveScale > 1`）导致波峰水平挤压过头自穿打结出现黑面 | 将组合缩放 `uSteepness * ampScale` 全局归一化封顶使 $\sum Q_i \le 0.85$，且在浅水岸线按水深平滑衰减振幅 |
| `water_oblique_clip_reversed_z_matrix` | 手抄 OpenGL 版 Lengyel 斜近平面矩阵覆盖 Unity 反射相机投影矩阵导致 Reversed-Z 平台倒影全被裁黑，或漏设 `GL.invertCulling` 导致倒影法线/背面全反 | 调用 `reflectCam.CalculateObliqueMatrix(clipPlaneCameraSpace)`、镜像矩阵渲染前后成对设 `GL.invertCulling = true/false`，并用 `ComputeScreenPos` 采样反射 UV |
| `water_planar_reflection_skybox_near_clip` | 斜近平面修改投影第 3 行后导致远裁剪面倾斜与反射 Pass 内 `_ZBufferParams` 失效，波谷出现岸线漏缝或天空误裁 | 允许极小负向 `clipPlaneOffset ≈ -0.05` 消波谷漏缝，保证天空盒处于 `UNITY_REVERSED_Z` 远平面深度 `0.0`，并在反射 Pass 内不依赖深度重建 |
| `water_planar_reflection_layer_culling_budget` | 平面反射误调 Unity 6 已移除的 `RenderSingleCamera`、误改全局 `shadowDistance` 破坏主相机阴影，或全分辨率渲染草海导致 DrawCall 翻倍 | 在 `beginCameraRendering` 用 `UniversalRenderPipeline.SubmitRenderRequest`（加防重入守卫）、仅设每相机 `renderShadows = false`、`0.5×` 分辨率并剔除水体/草海层 |
| `water_wave_pde_cfl_explosion_fixed_dt` | 浅水波方程直接乘变长 `Time.deltaTime` 或令 $c^2 \ge 0.5$，导致 10 帧内棋盘格数值爆炸成 `NaN` 全白 | 严格钳制 `c2 <= 0.42` 并用 60 Hz 固定子步累加器（每帧最多 3 步）驱动 Ping-Pong 更新 |
| `water_wave_pde_rgba16f_required` | 为省显存将波动方程或欧拉速度/压力场降级为 `RGBA8`，导致微小涟漪量化卡死、产生网格噪点或截断负速度 | 必须使用 `GraphicsFormat.R16G16B16A16_SFloat`（或 `R16G16_SFloat` / `R16_SFloat`）半浮点格式 |
| `water_wave_pde_neumann_wall_reflection` | Ping-Pong 全屏 Pass 未用 `GetFullScreenTriangleTexCoord` 触发 60 Hz 上下频闪，或障碍边界未用 Neumann 镜像导致波浪在柱边吸干或炸飞 | 全屏 Pass 用 `GetFullScreenTriangleTexCoord`；固体邻格高度取中心值 `hCurr` 实现零通量全反射，外缘加海绵阻尼层 |
| `water_ns_jacobi_pass_count_tbdr_budget` | 在移动端用高分辨率跑 20~40 轮串行 Jacobi 压力迭代打爆 TBDR Tile Resolve 带宽 | 移动端限 `<= 128²`、热启动上一帧压力（8~12 轮）、30 Hz 降频步进，或用 Compute `groupshared` LDS 合并迭代 / 离线烘焙 Flow Map |
| `water_ns_vorticity_confinement_overshoot` | 涡度增强系数过高向流场持续注入正反馈能量导致网格级高频发散锯齿 | 限制 `uVorticity` 范围并在平流末尾对 `length(vel)` 做硬上限钳制 |
| `water_ns_boundary_no_slip_and_pressure_neumann` | 欧拉流体固体边界速度与压力条件写反导致穿柱，或全边界纯 Neumann 热启动压力缺乏 Dirichlet 锚点导致长时运行后 `RGBA16F` 压力直流漂移锁死 | 固体内速度用 Ghost `-vC`（或 `0`）No-Slip，固体邻格压力镜像 `pC`（Neumann），**开放外边界必须钉死 Dirichlet `p = 0.0`** 消除泊松零空间 |
| `water_fft_cascade_non_harmonic_patch_sizes` | 多级联 FFT 海洋的物理边长成整数倍（如 16/64/256m）导致高空出现规律共振平铺 | 3 级联物理边长取互质比例（如 `11m / 47m / 250m`） |
| `water_fft_checkerboard_sign_flip` | 中心化海洋频谱做完 2D IFFT 未执行 `(-1)^(x+y)` 符号还原导致海面全是高频针刺 | 在位移组装核中乘以 `((id.x + id.y) & 1) ? -1.0 : 1.0` |
| `water_fft_async_readback_buoyancy_latency` | 船体浮力用 `Texture2D.ReadPixels` 同步拉取 GPU 位移图造成主线程阻塞卡死 | 降采样主涌浪级联至 `64²` 走 `AsyncGPUReadback`，或在 CPU 评估低频主波峰 |
| `water_sph_narrow_range_bilateral_depth` | 屏幕空间粒子液体用普通高斯模糊平滑深度导致前景液滴与背景墙壁拉丝粘连 | 使用窄带双边深度滤波（Narrow-Range Filter）钳制深度跳跃 |
| `gi_box_projection_zero_div_nan` | 盒投影反射射线与坐标轴严格平行（如垂直地板 `R.x == 0`）时 `(boxMax - P) / R` 触发除以 0 产生黑斑 `NaN` | 对 `R` 分量施加带符号防零保护（`abs(R.i) < 1e-4 ? ±1e-4 : R.i`）或调用 URP `BoxProjectedCubemapDirection` |
| `gi_cubemap_roughness_mip_curve` | 粗糙度线性直映 Mip 级数导致中等粗糙度反射过糊或与 GGX 直接光高光不匹配 | 使用感性曲线 `rough * (1.7 - 0.7 * rough) * maxMip`（URP `PerceptualRoughnessToMipmapLevel`） |
| `gi_cubemap_hdr_decode_rgbm_vs_fp16` | 直接读取 `unity_SpecCube0.rgb` 而未解包 HDR 编码，导致移动端 RGBM/dLDR 压缩探针高光过暗或色偏 | 始终调用 `DecodeHDREnvironment(encoded, unity_SpecCube0_HDR)` |
| `gi_sh_ringing_negative_clamp` | L2 球谐在单侧强光下产生振铃负值（Ringing），导致暗部漫反射为负甚至出现黑斑 | 球谐展开末尾必须执行 `max(shIrradiance, 0.0)` 钳制非负 |
| `gi_sh_unity_unity_sha_packing_convention` | 手动按 Raw GLSL `uSH[9]` 传入 Unity 导致与内置探针系统断联，或开启 Unity 6 APV 后仅调 `SampleSH(normalWS)` 导致 APV/Lightmap 失效 | 传统探针用 `SampleSH(normalWS)`；Unity 6 APV/Lightmap 必须声明 `PROBE_VOLUMES_L1/L2` 并走 `OUTPUT_SH4` + `SAMPLE_GI` / `EvaluateAdaptiveProbeVolume` |
| `gi_sh_thin_wall_light_leaking` | 稀疏 L2 球谐探针跨越薄墙插值，把室外日光或隔壁红墙色溢泄漏到暗室背面 | 启用 Unity 6 APV 虚拟偏移（Virtual Offset）/ Rendering Layers，或升级至带切比雪夫可见性的 DDGI |
| `gi_ibl_single_scatter_energy_loss` | 传统 Karis 单散射 Split-Sum 丢失粗糙微表面多次弹射能量，使拉丝金/粗糙金属（`r >= 0.4`）发黑失能 | 叠加 Fdez-Agüera (2019) 多散射能量补偿（复用同张 BRDF LUT，仅 +6 ALU，零额外采样） |
| `gi_ibl_brdf_lut_clamp_edge` | 采样 Karis BRDF LUT 时 `NoV → 0` 或 `rough → 0/1` 越界渗色导致模型边缘出现黑环或亮边 | 贴图设 `ClampToEdge` + `sRGB=false` + `MipMap=false`，并将采样 UV 钳位至 `[0.005, 0.995]` |
| `gi_ssr_reversed_z_hiz_max_vs_min` | 在 Unity DX11/Metal/Vulkan (`UNITY_REVERSED_Z`) 直接对原始硬件深度用 `min` 建 Hi-Z 导致跳过前景全穿帮，或用 FP16 存原始 NDC 深度产生量化条纹 | Level 0 统一先转为正线性视图深度 `min(LinearEyeDepth(...), 65000.0)` 再全平台统一用 `min`（若存原始硬件深度则 Reversed-Z 用 `max`、GLES3 用 `min`） |
| `gi_ssr_unity_viewpos_z_and_proj_y_flip` | Unity `ComputeViewSpacePosition` 返回 `+Z` 朝前而 `TransformWorldToViewDir` 返回 `-Z` 朝前导致反射方向全反，且 `UNITY_MATRIX_P` 在 DX11/Metal/Vulkan 带 Y 翻转导致屏幕追踪上下倒挂 | `ComputeViewSpacePosition` 后立即取反 `viewPos.z = -viewPos.z`；射线投影必须调用 `ComputeScreenPos(mul(UNITY_MATRIX_P, float4(P, 1.0)))`（`sp.xy / sp.w`） |
| `gi_ssr_thickness_and_edge_fade` | SSR 厚度阈值过大导致背景反射拉丝（Stretching），无屏幕边界淡出导致画幅边缘反射突兀截断 | 厚度按步距自适应调优，并叠加 `edgeFade × roughFade × camFacingFade` 平滑回退至盒投影 CubeMap |
| `gi_ssr_random_tex_cache_thrash` | 移动端全分辨率执行发散射线追踪导致纹理缓存命中率暴跌与 TBDR 严重掉帧 | 移动端降至 `0.5×` 半分辨率追踪、限制步数 `<= 24`、用 Hi-Z 跳步加速并在高粗糙材质早退 |
| `gi_ssgi_double_bounce_energy_explosion` | 将已包含高强度环境光/上一帧 GI 的颜色缓冲直接喂给 SSGI，造成反复叠加能量爆炸与画面发灰 | SSGI 射线采样源必须是仅含直接光 + 自发光的缓冲（或对反馈色乘严格衰减并钳制峰值防萤火虫） |
| `gi_ssgi_view_dependent_offscreen_fallback` | 屏幕空间彩色墙面或发光球移出相机视野后，SSGI 间接光瞬间消失造成明显闪烁跳跃 | 用 Contact AO 调制 `SAMPLE_GI` / Unity APV 探针作为屏幕外盲区的平滑兜底基底 |
| `gi_ddgi_chebyshev_variance_bias` | DDGI 切比雪夫方差用 `abs()` 放大负舍入误差引发漏光，或在三线性权重之后应用 `crushThreshold` 导致单元中心有效探针全被压碎 | 方差用 `max(m2 - m1*m1, 1e-4)`（严禁 `abs`），`crushThreshold` 必须在乘以三线性权重**之前**仅作用于可见性权重 |
| `gi_ddgi_octahedral_border_texel_copy` | 更新完 DDGI 八面体图集后未执行 1px 镜像边框拷贝，导致硬件双线性采样串色读取隔壁探针 | 每帧更新完辐照度（`8×8→10×10`）与距离（`16×16→18×18`）后必须调度 Border Copy Compute Kernel |
| `gi_ddgi_normal_view_bias_self_shadow` | 仅沿法线偏置 DDGI 采样点在掠射角下仍会因低分辨率距离图触发错误自遮挡黑斑 | 采用法线 + 视线方向联合偏置 `worldPos + N * normalBias + V * viewBias` |
| `sky_early_z_render_after_opaque` | 在 Opaque 地形前绘制天空导致被山体遮挡的像素白白跑完整套大气散射或云层着色 | 将天空盒/云穹放在 Opaque 之后渲染，设 `ZTest LEqual`、`ZWrite Off` 吃满硬件 Early-Z |
| `sky_reversed_z_far_plane_depth` | 移植 WebGL2 `gl_Position.z = 0.99999` 到 Unity Reversed-Z 平台导致天空画在相机最近平面全屏盖住所有场景物体 | 使用 `#if defined(UNITY_REVERSED_Z) posCS.z = 0.0; #else posCS.z = posCS.w; #endif`（或 `UNITY_RAW_FAR_CLIP_VALUE * posCS.w`） |
| `sky_planet_radius_fp16_overflow` | 在移动端把星球半径 `R_EARTH = 6360 km` 及球面求交平方项 `R_EARTH² ≈ 4×10⁷` 放进 `half` (`FP16`, 上限 65504) 导致瞬间溢出 `Inf/NaN` 全黑 | 星球半径、射线-球壳求交、海拔与光学深度累加必须全程保持 `float` (`highp`) |
| `sky_single_scatter_dark_horizon_twilight` | 仅计算单次大气散射导致日落与蓝调时刻背阳面地平线陷入死黑，远山缺乏环境漫反射通透感 | 升级至 Hillaire (2020) `32×32` 无限阶多散射 LUT（`Psi_ms = L2 / (1 - f_ms)`）补全高阶散射与地表反弹 |
| `sky_hillaire_nonlinear_horizon_lat_mapping` | 在 `192×108` 低分辨率 Sky-View LUT 中采用线性纬度映射导致日落地平线晚霞出现严重阶梯色带 | 严格使用 Hillaire 非线性加密映射 `v = 0.5 + 0.5 * sign(lat) * sqrt(|lat| / (PI/2))` 且设 `WrapS = Repeat` 消经度接缝 |
| `sky_hillaire_sun_disk_separate_from_lut` | 把仅 0.53° 视角的太阳圆盘直接烘焙进 192×108 低分辨率 Sky-View LUT 导致太阳变成锯齿糊块 | Sky-View LUT 仅存柔和散射背景；全分辨率天空 Pass 再用解析太阳圆盘乘 `TransmittanceLUT` 独立叠加 |
| `sky_cloud_flat_plane_horizon_aliasing` | 将 2D 云层直接投影到无限水平平面（`rd.xz / rd.y`）导致地平线处 UV 无限压缩闪烁与纹理缓存崩溃 | 使用同心地球云壳射线-球面求交（`R_EARTH + altKm`）并叠加地平线大气距离淡出 |
| `sky_cloud_3d_sampler_precision_and_wrap` | GLSL ES 3.00 未显式声明 `precision highp sampler3D` 导致编译失败，或 Unity `Texture3D` 误设 `Clamp` / `sRGB` 导致云层接缝撕裂 | GLSL 顶部显式声明 `precision highp sampler3D;`；Unity `Texture3D` 设 `TextureWrapMode.Repeat` 且 `sRGB = false` |
| `sky_cloud_single_scatter_dark_underside` | 体积云仅用单次 Beer's Law `exp(-tau)` 导致厚重积云底部漆黑生硬，缺乏真实水滴多次散射柔和感 | 使用 Wrenninge/Oz 4-八度衰减多散射近似并叠加 Schneider Beer-Powder 糖霜效应 |
| `sky_cloud_halfres_silhouette_halo` | 半分辨率体积云直接双线性上采样叠加到全分辨率屏幕，在山峰与建筑剪影边缘出现半像素发光白边或锯齿 | 半分辨率追踪用保守 2×2 深度早退，全分辨率合成用对齐纹素中心的 4-tap 天空感知双边上采样 |
| `sky_cloud_ign_temporal_flicker` | 低步数体积云静态 IGN 抖动在镜头移动时呈现屏幕锁死网格，或无 TAA 时逐帧旋转噪点引发颗粒闪烁 | 商业项目结合 4×4 Checkerboard 时域重投影或 TAA 随帧偏移蓝噪声相位，无 TAA 时保持屏幕稳定抖动+适度步数 |
| `sky_cloud_reproject_ghosting_and_disocclusion` | 4×4 Checkerboard 云层按无限远重投影或缺乏邻域钳位，导致平移视差重影与高速风速拖尾 | 用透射率加权平均云距构造真实世界点再乘 `_PrevViewProj`（注意 `_ProjectionParams.x` Y 翻转），配合 3×3 方差钳位、上一帧深度去遮挡检测与首帧清零 |
| `npr_dither3d_svd_jacobian_highp` | 在移动端将 2×2 UV 雅可比 SVD 判别式 `Q² - 4R²`、`log2(spacing)` 与径向透视补偿降为 `half`/`mediump`（或在正交相机下未禁用径向补偿），导致掠射角 `Q - disc` 抵消、`NaN` 噪点或分形层级崩坏 | UV 导数 `ddx/ddy`、免抵消 SVD（`freqMin = |R| / freqMax`，外提至 RGB/CMYK 通道外仅算 1 次）、`log2(spacing)` 全程保持 `float`（`highp`），正交相机按 `unity_OrthoParams.w` 禁用径向补偿，`contrast` 钳位 `<= 256.0` |
| `npr_dither3d_uv_seam_alt_deriv` | 球体经线、角色 UV 岛 `1.0 → 0.0` 回绕接缝处 `ddx/ddy` 暴涨触发整条黑线，或球面经度 `lon/(2π) ∈ [-0.5, 0.5]` 误写 `frac(lon/(2π) + 0.5)` 导致两套导数在同一经线同时跳变 | 普通 `[0,1]` UV 用 `altUv = frac(uv + 0.5)`；球面 `[-0.5, 0.5]` 经度用互补 `frac(lon/(2π))`（勿加 `+0.5`），按平方长度择小零分支消缝 |
| `npr_dither3d_texture_z_slice_order` | 使用 Unity 2D Flipbook 导入器将 2D 条带切成 `Texture3D` 导致 Z 切片自底向上翻转、破坏分形裂变方向，或启用 MipMap 导致分形层级切换边出现黑线 | 用 C# `Texture3D.SetPixels32` 按 `z = 0 (1点) → z = 15 (16点)` 顺序生成 `.asset`（`GraphicsFormat.R8_UNorm`, `wrapU/V=Repeat`, `wrapW=Clamp`, `sRGB=false`, `mipChain=false`, `FilterMode.Bilinear`），并用 `SAMPLE_TEXTURE3D_LOD(..., 0)` 采样 |
| `npr_dither3d_srgb_perceptual_ramp` | 在 Unity URP 线性 HDR 管线下直接对线性亮度做 1-bit 抖动导致中灰严重发黑，或对已是 Linear 空间的 Material `Color` 属性再做 `SRGBToLinear` 触发双重 Gamma 压暗 | `Dither3D_Ramp` 设 `sRGB=false, Clamp, R8_UNorm`；抖动前先 `LinearToSRGB`，单色直接混合已为 Linear 的 `_InkColor/_PaperColor`（勿再 `SRGBToLinear`），仅 RGB/CMYK 或天空盒 sRGB 输出再经 `SRGBToLinear` 写回 HDR 缓冲 |
