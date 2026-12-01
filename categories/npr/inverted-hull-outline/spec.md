# 背面外扩平滑法线描边 (Inverted Hull Outline)

## 1. 核心原理与定位

Inverted Hull（背面外扩法）是《罪恶装备》《原神》《崩坏：星穹铁道》等二次元标杆游戏的核心角色描边技术：

1. **主 Pass**：正常剔除背面（`Cull Back`）绘制卡通着色的模型表面。
2. **描边 Pass**：改为剔除正面（`Cull Front`），仅保留背向相机的外壳，并将顶点沿法线向外推移微小距离。由于正面仍被深度测试挡住，最终只有比正面“大一圈”的外边缘露出来形成干净轮廓线。
3. **平滑法线防裂开**：硬边网格（如木箱、石柱、UV 缝合处）在同一个空间位置有多个指向不同方向的拆分法线，直接沿原始法线外扩会在尖角处撕开大洞！因此必须离线焊接同位顶点求平均法线写入 `aSmoothNormal`（Unity 实战常编码在 `TEXCOORD` 或 `TANGENT` 空间内）。

> 在交互实验室中关闭 **“开启平滑法线 (aSmoothNormal)”**，可以立刻看到左侧木箱与牌坊石柱的 90° 硬边转角瞬间裂开！

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Cull | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `CelBasePass` | `MainColor + Depth` | `LEqual / Write On / Back` | 绘制主体卡通着色并写入深度 |
| 2 | `InvertedHullOutlinePass` | `MainColor + Depth` | `LEqual / Write On / Front` | 沿平滑法线在视空间外扩背面并填充暗调轮廓色（蒙皮角色共享同一 Skeleton） |

---

## 3. 关键数学与伪代码

```glsl
// 1. 蒙皮后先变换到世界/视空间，再沿单位视空间平滑法线外扩
//    （免疫 Mixamo Armature 0.01 等父级缩放对描边宽度的影响！）
vec3 extrudeN = mix(normal, aSmoothNormal, uUseSmoothNormal);
#ifdef USE_SKINNING
    localPos = (skinMat * vec4(position, 1.0)).xyz;
    extrudeN = normalize(mat3(skinMat) * extrudeN);
#endif

vec4 viewPos = viewMatrix * modelMatrix * vec4(localPos, 1.0);
vec3 viewN = normalize(mat3(viewMatrix) * normalize(mat3(modelMatrix) * extrudeN));

// 2. 视距自适应补偿（夹取上下限：近看不粗如黑框、远看不缩没或糊成黑团）
float camDist = max(-viewPos.z, 0.5);
float distScale = mix(1.0, clamp(camDist * 0.18, 0.55, 2.4), uDistanceAdaptive);
viewPos.xyz += viewN * (uOutlineWidth * distScale);
viewPos.z -= uOutlineWidth * 0.35;  // 微小深度后退减少关节凹陷处穿帮

gl_Position = projectionMatrix * viewPos;
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uOutlineWidth` | 基准外扩线宽（米） | `0.018` | `0.004 ~ 0.045` |
| `uUseSmoothNormal` | 平滑法线开关（关可复现硬边开裂） | `1.0` | `0.0 / 1.0` |
| `uDistanceAdaptive` | 视距自适应等宽补偿 | `1.0` | `0.0 / 1.0` |
| `uColorTintMix` | 轮廓色混入物体自身深色 Albedo 的比例 | `0.55` | `0.0 (纯墨黑) ~ 1.0` |

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：完美支持，片元几乎零 ALU、零纹理采样（`malioc` 实测片元周期极低）。
- **顶点瓶颈规避**：高模角色做双 Pass 蒙皮会加倍顶点着色成本，实战中通常仅在主角/近景 LOD0~LOD1 开启描边，远景 LOD 直接剔除描边 Pass。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`smooth_normal_tangent_space_encoding`（重要！）**：若在 Unity 中直接把对象空间平滑法线存进 `VertexColor`，在开启 **SkinnedMesh 蒙皮或压缩** 后会与切线方向脱节；业界标准做法是将平滑法线转换到**原始切线空间（TBN）**后存入 `VertexColor` 或 `UV7`，在 Shader 中蒙皮完成后再用蒙皮后的 `TBN` 还原！
2. **`skinned_mesh_scale_extrusion_space`**：切忌在对象空间直接 `positionOS + smoothNormal * width`（面对 `0.01` 厘米导入尺度的 FBX/Mixamo 模型会直接缩没），务必在变换到**世界/视空间归一化法线后**再外扩。
3. **`distance_adaptive_outline_clamp`**：若直接在裁剪空间按 `clipPos.w` 线性等比外扩且不设上限，角色走到远处后会膨胀成一团黑影；务必用 `clamp(dist, minD, maxD)` 或 `pow(dist, 0.6)` 柔和封顶。
4. **`urp_custom_lightmode_render_objects`**：Unity URP 默认只执行一个 `UniversalForward` Pass；在多 Pass Shader 中给描边 Pass 标记 `Tags { "LightMode" = "Outline" }`，并在 URP Renderer Asset 上挂接内置 `RenderObjects` Feature（`Event = AfterRenderingOpaques`）或 `SRPDefaultUnlit` Pass。
5. **`srp_batcher_cbuffer`**：主 Pass 与 Outline Pass 必须共享完全一致的 `HLSLINCLUDE` `UnityPerMaterial` CBUFFER 布局，否则直接破坏 SRP Batcher。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 木箱、牌坊柱子等 90° 硬边转角裂开露白 | 使用了原始拆分法线而非焊接平滑法线 | 开启 `uUseSmoothNormal` 并离线烘焙平滑法线 |
| 角色退到远处后变成黑炭一团 | 视距补偿未做上限夹取或线宽过大 | 降低 `uOutlineWidth` 或收紧 `distScale` 上限 |
| 建筑墙面内部折痕和衣服褶皱没有线条 | 背面外扩法只能勾勒外轮廓与深度突变边缘 | 对比或组合 `npr/screen-space-outline` |
