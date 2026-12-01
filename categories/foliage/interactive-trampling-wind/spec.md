# 动态风场与角色交互压草 (Interactive Trampling & Wind Field)

## 1. 两种工业级交互压草方案的横向对比

游戏中实现“人过留痕、风吹草低”主要有两种技术路线，本条目在同一个草海场景中完整内置两者供实时切换对比：

1. **模式 0：持久化压痕 Trail RT（256×256 Ping-Pong 向量场，默认）**
   - **Pass 1 (`core/trail-update.frag.glsl`)**：每帧读取上一帧压痕纹理，先对压扁度 `B` 做弹性衰减，再将当前帧所有碰撞体（角色、滚动石球、技能冲击波）的径向推开方向按权重混合写入目标 RT，随后交换 Ping-Pong 缓冲。
   - **关键格式选择（避坑 RGBA8 指数衰减停滞！）**：在 60/120 FPS 下，若对 `RGBA8` (`UNORM8`) 缓冲直接乘 `exp(-0.38 * dt)`，当 `crush <= 31%~62%` 时单帧衰减量小于 `0.5/255`，会被 8-bit 舍入**永久卡死永不回弹**！生产与本库均默认使用 **`RGBA16F`**（有符号 `RG ∈ [-1, 1]`、精确 `0.0` 中性值、指数衰减零停滞）；仅在缺乏浮点 RT 扩展的旧设备上退回 `RGBA8`，且必须由 CPU/C# 累积线性衰减量直至 `>= 1.5/255` 才扣减。
   - **顶点采样 (`core/trampling-grass.vert.glsl`)**：每根草叶用世界坐标映射到 Trail RT 的 UV（带窗口边缘 `smoothstep(0, 0.06, edgeDist)` 防边界拖影），执行 `textureLod(uTrailMap, trailUv, 0.0)` 解码倾倒方向与压扁度 `crush ∈ [0, 1]`。
2. **模式 1：纯解析球体碰撞（零 RT 手游极简路线）**
   - 跳过离屏 RT，直接向草叶顶点着色器传入 `uColliderA/B = vec4(worldX, worldZ, radius, active)`；零额外 Pass 与零 VTF 采样，但物体离开瞬间草叶立即弹起（无脚印尾迹）。

## 2. 严格弧长守恒压草与零 `NaN` 方向融合

- **弧长守恒**：将风动俯仰角与交互压弯俯仰角取 `bendAngle = clamp(max(windAngle, 1.42 * smoothstep(0.0, 0.92, crush)), 0.05, 1.44)`（最大贴地 ~82°），再按单位高度二次贝塞尔端点 `p2u = (sinA, max(cosA, 0.06))` 缩放 `bladeH`，**绝不水平拉伸草叶长度**，且在单位高度空间算切线避免 `bladeH == 0` 触发 `normalize(0) = NaN`。
- **最短弧 2D 方向插值（`blendDir2DSafe`）**：当角色逆风踩踏草地（`trampleDir == -windBendDir`）时，直接写 `normalize(mix(a, b, 0.5))` 会在脚印迎风边缘产生 `normalize(0) = NaN` 顶点尖刺！必须改用 `atan2` 角度旋转插值。

## 3. Shader 契约与默认参数（跨引擎移植基准）

| Uniform / Attribute | 阶段 | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `aBladeCoord` | VS | `vec2` | `x = side ∈ [-1,1]`, `y = t ∈ [0,1]` | 7 顶点尖叶模板（WebGL2 右手系用 `right=(-dir.y, dir.x)`；**Unity 左手系 CW 网格须翻为 `(dir.y, -dir.x)`**！） |
| `aInstancePosYaw` / `aInstanceParams` | VS | `vec4` × 2 | `(x,y,z,yaw)` / `(h,w,lean,tint)` | 每根草叶的实例位姿与形态参数 |
| `uPrevTrail` | Trail FS | `sampler2D` | `256×256 RGBA16F / RGBA8` | 上一帧压痕 RT（大世界滑动窗口时须配 `PointClamp` 防反复糊化） |
| `uTrailMap` | Grass VS | `sampler2D` | `256×256 RGBA16F / RGBA8` (`LinearFilter`) | 当前帧压痕场（`RG` 方向，`B` 压扁度；片元不直接采样） |
| `uUseFloatTrail` | Trail/VS | `float` | `1.0` (`1=RGBA16F`, `0=RGBA8`) | 编码模式切换（`RGBA16F` 中性 `(0,0,0,1)`；`RGBA8` 中性 `(0.5,0.5,0,1)` 且需 `crush > 0.005` 门控去偏置） |
| `uDecayParam` | Trail FS | `float` | Float: `exp(-rate*dt)` / RGBA8: 累积步长 | 弹性恢复参数（推荐 `recoveryRate = 0.38 /s`, 范围 `0.08 ~ 1.5`） |
| `uClearTrail` | Trail FS | `float` | `0.0` (`1.0` 首帧清零) | 初始化写入精确中性压痕值 |
| `uInteractMode` | Grass VS | `int` | `0` (`0=Trail RT`, `1=解析球体零RT`) | 交互路线实时对比 |
| `uColliderA` / `uColliderB` | Trail/VS | `vec4` | `(worldX, worldZ, radius, active)` | 交互碰撞体世界 XZ 位置与影响半径 |
| `uWorldSize` / `uTime` / `uWindStrength` | Trail/VS | `float` | `44.0` / 帧时间 / `0.65` (`0 ~ 1.5`) | 覆盖范围、时间与环境阵风强度 |
| `uCameraPos` / `uLightDir` / `uDebugTrail` | VS+FS | `vec3/vec3/float` | 相机坐标 / 光向 / `0` 或 `1` | 距离淡出、光照与矢量场热力图调试 |

## 4. 关键移植陷阱（向 Unity URP / Unreal 迁移必读）

1. **大世界滑动窗口偏移方向（务必写对符号！）**：
   - 当前片元 `uv` 对应世界坐标 `worldXZ = currCenter + (uv - 0.5) * W`，因此其在上一帧窗口内的坐标是 **`prevUv = uv + (currCenter - prevCenter) / W`**（切忌写反成 `prevCenter - currCenter` 导致脚印以 2 倍速跟着主角滑走！），窗口中心按 `floor(pos / texelSize) * texelSize` 整格吸附并用 `PointClamp` 采上一帧实现零糊化。
2. **`UNITY_UV_STARTS_AT_TOP` 60 Hz Ping-Pong 上下频闪**：
   - 在 Unity DX11/Metal/Vulkan 上，切忌照搬 WebGL2 `fullscreen.vert.glsl`！必须使用 `GetFullScreenTriangleVertexPosition` + `GetFullScreenTriangleTexCoord`，否则每帧读写 RT 会上下翻转一次导致压痕 60 Hz 疯狂闪烁。
3. **Unity 6 RenderGraph 跨帧持久化四铁律**：
   - ① 在 **`RenderPassEvent.BeforeRenderingShadows`** 执行（保证 `ShadowCaster` 读到最新压痕）；
   - ② C# 持有持久化双 `RTHandle` 经 `renderGraph.ImportTexture` 导入并加 `builder.AllowPassCulling(false)`；
   - ③ 严控仅在主 Base Game Camera 且 `Time.frameCount` 变化时推进仿真一次（SceneView/Overlay 仅做 Bind-Only，避免单帧衰减 2~4 倍！）；
   - ④ `ShadowCaster` 距离淡出使用全局 `_GrassMainCamPos`，并在 `Dispose()` 中调用 `RTHandle.Release()`。
