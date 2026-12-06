# 平面投影阴影 (Planar Shadow)

## 1. 核心原理与定位

Planar Shadow 不渲染深度图，而是把需要投射阴影的网格再画一遍：在顶点着色器中直接求解“顶点沿平行光方向的射线”与目标水平面 `y = uPlaneY` 的交点，把整个 3D 网格拍扁在地面上。

因为拍扁后的网格正反面与重叠肢体会反复覆盖同一像素，若直接半透明混合会出现难看的“叠黑”瑕疵，因此工业实现中**必须配合 Stencil Buffer（模板缓冲）**确保每个屏幕像素最多只被阴影混合一次。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Cull | Blend / Stencil | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `OpaqueScenePass` | `MainColor + D24S8` | `LEqual / Write On / Back` | `Opaque / Stencil Off` | 绘制正常场景（含地面） |
| 2 | `PlanarShadowPass` | `MainColor + D24S8` | `LEqual / Write Off / Off(DoubleSide)` | `SrcAlpha, OneMinusSrcAlpha` + `Stencil { Ref 1, Comp NotEqual, Pass Replace }` | 重绘投射体并压扁到 `y = uPlaneY`，Stencil 阻止叠黑 |

---

## 3. 关键数学与伪代码

设世界空间顶点为 `P`，平行光方向（指向光源）为归一化向量 `L`，地面高度为 `h = uPlaneY`：

```glsl
float heightAbove = max(P.y - h, 0.0);
float rayT = heightAbove / max(L.y, 0.12);   // 防止低仰角除零导致无穷远拉伸

vec3 P_proj;
P_proj.x = P.x - L.x * rayT;
P_proj.y = h + uPlaneOffset;                 // 极小正偏移避免与地面 Z-Fighting
P_proj.z = P.z - L.z * rayT;

// 配合 Stencil (NotEqual 1 / Replace) 使用全局统一不透明度：
// 同一地面像素上重叠的压扁三角形必须输出一致的 alpha，避免按源顶点高度衰减引发面片级绘制顺序接缝
fragColor = vec4(uShadowColor, clamp(uOpacity, 0.0, 1.0));
```

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：完美支持，只需 Framebuffer 带 Stencil（`D24S8`）。
- **精度划分**：顶点空间位置与射线求交用 `highp`；片元仅输出全局统一阴影色与不透明度（零 Varying、零纹理采样），全片元 `mediump`（`half`）即可。
- **TBDR 特性**：Stencil 驻留在片上 Tile Memory 中，不触发额外的外部显存 Load/Store，因此在 Mali / Adreno 上远比 1024+ ShadowMap 省带宽。
- **顶点瓶颈规避**：高模角色（如 3 万面）做 Planar Shadow 会让顶点量翻倍，实战中应为角色挂一份 `10%~20%` 面数的 Proxy Mesh 专跑 Planar Shadow Pass。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`stencil_op_mapping`**：若目标引擎存在其他使用 Stencil 的特效（如角色遮挡透视、描边），不要霸占整个 8-bit Stencil！应使用 `ReadMask` / `WriteMask` 隔离单个 bit（例如 `Ref 16 / ReadMask 16 / WriteMask 16`）。
2. **`flattened_mesh_winding_cull_off`**：网格沿光线压扁到平面后，原本朝向背面或被折叠的三角形绕序会翻转，因此必须关闭背面剔除（`Cull Off` / `THREE.DoubleSide`），否则阴影会出现破洞。
3. **`ground_plane_z_fighting_offset`**：若 `uPlaneOffset` 过小会与地面闪烁；Unity URP 下可同时在 ShaderLab 加 `Offset -1, -1`（注意 DirectX/Metal Reversed-Z 平台符号验证）。
4. **`alpha_blend_overdraw`**：如果忘记开启 Stencil Mask，只要把 Demo 面板中的“Stencil 防叠黑”关闭，就能立刻看到角色/拱门重叠处的明显叠黑块。
5. **`srp_batcher_cbuffer`**：移植到 Unity URP 时，把 `_PlaneY`、`_PlaneOffset`、`_ShadowColor`、`_Opacity` 全部放入 `CBUFFER_START(UnityPerMaterial)`，避免破坏 SRP Batcher；多 Pass 在 URP 中可通过 `LightMode = "PlanarShadow"` 配合 `RenderObjects` RendererFeature 触发。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 阴影重叠处明显更黑 | Stencil 未生效或 Framebuffer 未分配 Stencil 通道 | 检查 Canvas/URP DepthStencil 格式是否为 `D24S8` 及 Stencil `Comp NotEqual / Pass Replace` |
| 阴影开启 Stencil 仍出现面片级明暗分块 | 片元透明度依赖原 3D 顶点高度（如按 `rayT` 逐顶点衰减），导致重叠面片按绘制顺序呈现不同 alpha | 改用全局统一不透明度（或严格基于地面 2D 坐标计算衰减），保证同像素重叠面片输出一致 alpha |
| 阴影与斜坡/台阶相交处被切掉或穿模 | 算法本质局限（仅投射至单一 `y = h` 平面） | 起伏地形请升级至 `shadows/pcf-shadow` |
| 低仰角太阳下阴影拉得过长 | `L.y` 过小导致 `rayT` 巨大 | `L.y` 下限统一为 `0.12`（Demo 的太阳仰角被钳制在 `>= 14°`，即 `L.y >= 0.24`，该下限作除零保险）；如需远距淡出应在 2D 平面坐标上统一衰减 |
