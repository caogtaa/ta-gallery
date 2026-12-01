# 手绘交叉排线与漫画网点 (Cross-Hatching & Halftone)

## 1. 核心原理与定位

传统卡通着色用色块表达暗部，而手绘素描（Cross-Hatching / Praun 2001 Tonal Art Maps）与美漫印刷（Ben-Day Halftone /《蜘蛛侠：平行宇宙》）则用**线条密度或圆点半径**编码亮度：

1. **三层交叉排线（Cross-Hatching）**：
   - 中灰暗部出现第一层 45° 平行斜线；
   - 更深阴影叠加上 -45° 垂直交叉排线；
   - 极暗核心叠加高密度第三层笔触，自然构成素描调子。
2. **Ben-Day 半调圆点（Halftone Dots）**：
   - 将坐标旋转 45° 划分为规则网点单元，圆点半径随暗度 `(1 - luma)` 连续扩大，并用 `fwidth()` 做解析抗锯齿消除摩尔纹。
3. **映射空间核心权衡（可在实验室一键切换体验！）**：
   - **屏幕空间（Screen-Space）**：笔触粗细与网点尺寸全局绝对一致，但角色行走或旋转相机时图案像“贴在屏幕玻璃上的纱窗”（**Shower-Door Effect**）。
   - **三平面世界空间（World Triplanar）**：笔触牢牢贴在建筑与地面上，但镜头拉远时密度变高（需结合距离级联 / Mipmap 衰减），且蒙皮角色需用**对象/UV 空间**避免动作时世界坐标“游泳”。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SkyBackdropPass` | `MainColor` | `Depth Off` | 风格化天空 |
| 2 | `HatchingHalftonePass` | `MainColor + Depth` | `LEqual / Write On / Opaque` | 单 Pass 计算光照亮度并叠加程序化排线/半调网点 |

---

## 3. 关键数学与伪代码

```glsl
// 1. 解析抗锯齿斜线函数（利用 fwidth 保证任意距离无锯齿闪烁）
float hatchLine(vec2 p, float angle, float freq, float thickness) {
    float c = cos(angle), s = sin(angle);
    float coord = (p.x * c - p.y * s) * freq;
    float wave = abs(fract(coord) - 0.5) * 2.0;   // [0, 1] 距线中心距离
    float aa = max(fwidth(coord) * 1.5, 0.04);
    return 1.0 - smoothstep(thickness - aa, thickness + aa, wave);
}

// 2. 旋转 45° Ben-Day 半调圆点（暗部圆点半径随 1 - luma 放大）
float halftoneDot(vec2 p, float freq, float darkness) {
    vec2 rp = mat2(0.7071, -0.7071, 0.7071, 0.7071) * p * freq;
    vec2 cell = fract(rp) - 0.5;
    float d = length(cell);
    float radius = clamp(darkness * 0.62, 0.0, 0.58);
    float aa = max(fwidth(rp.x) * 1.2, 0.03);
    return 1.0 - smoothstep(radius - aa, radius + aa, d);
}
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uPatternMode` | `0=交叉排线, 1=半调网点, 2=混合漫画` | `2` | `0..2` |
| `uMappingMode` | `0=屏幕空间(纱窗效应), 1=物体/三平面贴合` | `1` | `0 / 1` |
| `uPatternScale` | 排线/网点密度频率 | `1.0` | `0.5 ~ 2.2` |
| `uInkStrength` | 墨水笔触加深强度 | `0.78` | `0.2 ~ 1.0` |
| `uPaperWarmth` | 漫画纸张暖调/去饱和倾向 | `0.25` | `0.0 ~ 0.85` |

---

## 4. 移动端与后端边界

- **GLES 3.0 推荐**：解析抗锯齿依赖 `fwidth()`（GLES 3.0 原生内置，GLES 2.0 需检查 `OES_standard_derivatives`）。
- **抗摩尔纹关键**：切勿用无过滤的硬 `step()` 画细线或小圆点，在低分辨率/旋转镜头下会产生强烈闪烁。若用 Tonal Art Map 纹理方案，必须生成专门保持线条密度的自定义 Mipmap（每级 Mip 重新以恒定像素线宽绘制更多笔触）。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`screen_space_shower_door_artifact`**：屏幕空间使用 `input.positionCS.xy` 虽然省去 UV 接缝问题，但移动物体或旋转相机时网点纹丝不动；《蜘蛛侠》等实战方案会用物体屏幕中心偏移锚定网点，或对静态场景走三平面、角色走 UV 空间。
2. **`halftone_aliasing_fwidth_required`**：Unity HLSL 中同样使用 `fwidth()` 计算每像素跨越的周期数；当 `fwidth(coord) > 0.65`（单像素超过半个周期，已触发奈奎斯特混叠）时，应平滑淡出至该亮度的平均灰阶，避免远处形成难看的摩尔纹。
3. **`triplanar_skinned_mesh_swimming`**：对运动蒙皮角色切忌直接用**世界空间**三平面坐标（角色每走一步排线都在身上“游泳”！）；本参考实现自动对静态庭院使用世界三平面、对蒙皮角色使用绑定局部 UV（`vUv`），彻底规避角色贴图游泳！
4. **`srp_batcher_cbuffer`**：全部频率、模式与墨色参数放进 `CBUFFER_START(UnityPerMaterial)`（注意枚举模式参数在 Unity CBUFFER 中声明为 `float`）。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 角色走动时排线/圆点像贴在玻璃上不动 | 开启了屏幕空间映射（纱窗效应） | 将映射模式切换为“三平面 / 角色 UV 贴合” |
| 远处墙面或高密度网点出现彩色闪烁波纹 | 频率超过屏幕像素采样率产生摩尔纹 | 调小 `uPatternScale` 或强化 `fwidth` 远距淡出 |
| 角色行走时身体上的排线像水流一样滑动 | 蒙皮角色误用了世界坐标三平面而非绑定 UV | 确保 `USE_SKINNING` 分支走角色局部 `vUv` 空间 |
