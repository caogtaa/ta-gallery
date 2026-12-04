# 次世代全天候体积云与云影管线架构参考 (4×4 Checkerboard Reprojection / UE5 / HDRP)

## 1. 为什么单靠半分辨率体积云还不够上 4K/60fps？

在上一条目 `volumetric-raymarched-clouds` 中，我们将光线步进降到 `0.5×` 半分辨率（削减 75% 像素），但要在 **4K 60fps** 或 **旗舰手游 2ms 预算**下同时拥有 `64+` 步无噪 3D 云体、云对地面的动态阴影以及云与体积雾（`fog/froxel-volumetric-fog`）的物理耦合，工业界标配了四大核心扩展：

| 扩展模块 | 解决的核心瓶颈 | 典型分辨率 / 预算 | 代表引擎 |
| :--- | :--- | :--- | :--- |
| **4×4 Bayer Checkerboard 16 帧时域重投影** | 16 帧分摊全屏步进，每帧仅追踪 **1/16** 半分辨率像素（算力再砍 **93.75%**！） | Sub-res `0.125×` → History `0.5×` (`~0.6–1.2 ms`) | Horizon / RDR2 / UE5 / Unity HDRP |
| **3×3 邻域方差钳位 + 深度去遮挡校验** | 消除高速飘移云团与相机甩头时的拖尾重影，以及山峰边缘暴露新天空时的历史污染 | 与重投影合并在 1 个 Compute Pass | 详见本目录 HLSL 源码 |
| **256² 顶视动态体积云影图（Cloud Shadow Map）** | 让大地上奔跑的角色、草海与 Froxel 体积雾同步接受流动云影遮蔽，产生丁达尔穿云光束 | `256×256 R16_SFloat`（6 步向日积分，`~0.1 ms`） | UE5 `VolumetricCloud` / Unity HDRP |
| **Hillaire SkyAtmosphere 双向耦合** | 云体光照直接采样 `TransmittanceLUT` 与 `SkyViewLUT`；远景云层叠加 `Aerial Perspective` Froxel | 复用 0.3 MB 大气 LUT | UE5 / Frostbite |

---

## 2. 生产级 Compute Shader 关键设计（详见 `core/volumetric-cloud-reproject.compute.hlsl.txt`）

本目录附带的 HLSL Compute 参考源码严格遵循 Unity URP 14 / Unity 6 RenderGraph 工程红线：

1. **4×4 Bayer 离散刷新模式（`kBayer4x4[16]`）**：
   每帧在每个 `4×4` 半分辨率像素块中只更新 1 个子像素，通过 Bayer 顺序分散刷新点位，避免按行扫描产生的肉眼可见刷新波纹。
2. **基于云层加权平均距离的重投影（而非无限远）**：
   云团并非位于无限远，而是悬浮在海拔 `1.8–4.8 km` 处！因此追踪 Pass 必须额外写出当前射线的透射率加权平均命中距离 `_CurrSubResCloudDist`（单位米），重投影时用 `cloudWorldPos = _CameraWorldPos + rd * cloudDist` 乘以 `_PrevViewProjMatrix`（并乘 `_ProjectionFlipY = _ProjectionParams.x` 正确适配 DX11/Metal/Vulkan Y 翻转！），否则相机平移或高空飞行时云层会产生严重视差拖影。
3. **双缓冲 SRV → UAV Ping-Pong**：
   绝不对 `RGBA16F` 历史缓冲执行原地读写（Typed UAV Load 在部分移动端 Vulkan / DX11 易失败），改为独立绑定 `_PrevCloudHistory (SRV)` 与 `_CurrCloudHistory (UAV)` 每帧交换索引。
4. **云影图反投影至地形与体积雾（云底空间烘焙，杜绝双重偏移）**：
   `CSBakeVolumetricCloudShadowMap` 在云底平面空间（`relAlt = hFrac * layerThickness`）完成带斜路径 $ds = dh / \sin(\text{el})$ 的消光积分。地形、植被草海与 `fog/froxel-volumetric-fog` 只需把自身海拔投影到云底平面 `xz = worldPos.xz + (sunDir.xz / max(sunDir.y, 0.12)) * max(cloudBottomMeters - worldPos.y, 0.0)`，以 1 次 `SAMPLE_TEXTURE2D(_CloudShadowMap, ...)` 即可令高山、峡谷与体积雾与天空云海 100% 同步！

---

## 3. 完整全天候天空管线推荐分级

- **手游全机型 60fps**：`Hillaire 2020 大气 LUT` + `多层曲壳视差云穹`（总开销 `< 1.0 ms`）。
- **旗舰手游 / 中配 PC**：`Hillaire 2020 大气 LUT` + `0.5× 半分辨率 3D 体积云` + `4×4 Checkerboard 重投影`。
- **PC / 主机 3A**：上述全套 + `256² Cloud Shadow Map` 注入地形/植被/Froxel 体积雾 + `32³ Aerial Perspective Froxel` 空间空气透视。
