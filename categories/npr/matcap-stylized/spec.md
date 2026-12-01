# MatCap 材质捕获渲染 (Stylized MatCap)

## 1. 核心原理与定位

MatCap（Material Capture）绕开了所有实时 BRDF 光照方程：美术在球体上预先烘焙好包含主光、补光、边缘光与高光笔触的 2D 圆形贴图；运行时只需将顶点法线变换到**相机视空间（View Space）**，取其 `(x, y)` 分量映射到 `[0, 1]` 即可直接查表得到光照结果。

它的工程取舍极为鲜明：**用极致低廉的单次查表换取任意复杂的艺术打光，但代价是彻底放弃动态光源方向响应**（在实验室里拖动“主光方位角/仰角”滑块即可立刻验证：场景天空太阳在转，但 MatCap 角色明暗纹丝不动）。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SkyBackdropPass` | `MainColor` | `Depth Off` | 绘制风格化背景天空 |
| 2 | `MatCapForwardPass` | `MainColor + Depth` | `LEqual / Write On / Opaque` | 视空间法线直接采样球形 MatCap 并与 Albedo 叠加 |

---

## 3. 关键数学与伪代码

```glsl
// 1. 常规快速版（存在广角边缘略微偏移，但指令数最少）
vec3 viewN = normalize(vViewNormal);
vec2 matcapUv = viewN.xy * 0.49 + 0.5;   // 0.49 而非 0.50 避免球体最外圈采样黑边！

// 2. 透视矫正进阶版（避免镜头边缘物体因为视角射线倾斜导致高光跑偏）
vec3 viewDir = normalize(-vViewPos);     // 指向相机
vec3 r = reflect(-viewDir, viewN);
float m = 2.0 * sqrt(r.x * r.x + r.y * r.y + (r.z + 1.0) * (r.z + 1.0));
vec2 orthoCorrectedUv = r.xy / max(m, 0.001) + 0.5;

vec3 matcapLighting = texture(uMatCapTex, uv).rgb;
vec3 finalColor = mix(matcapLighting, albedo * matcapLighting * 1.45, uAlbedoBlend);
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uMatCapScale` | 采样半径缩放（防球形外圈黑边） | `0.485` | `0.45 ~ 0.498` |
| `uAlbedoBlend` | 保留模型自身 Albedo 颜色比例 | `0.78` | `0.0 ~ 1.0` |
| `uUsePerspectiveFix` | 透视反射矫正开关（对比普通 `viewN.xy`） | `1.0` | `0.0 / 1.0` |
| `uMatCapStrength` | MatCap 光照增益 | `1.35` | `0.8 ~ 2.0` |

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：100% 原生支持。
- **精度优化**：`vViewNormal`、`matcapUv` 与颜色混合全段均可安全使用 `mediump`（HLSL `half`），在 Mali / Adreno 上可达到接近满载的 FP16 双倍吞吐。
- **贴图预算**：256×256 ASTC 4×4 或 6×6 足以表现极其顺滑的风格化球面，显存占用微乎其微。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`view_space_normal_orthographic_vs_perspective`**：Unity URP 中使用 `TransformWorldToViewNormal(normalWS)`（注意左手系 vs 右手系视空间 Z 方向相反：Unity 视空间朝前为 `-Z`，`viewDir = normalize(-positionVS)` 与 OpenGL 一致，但若自写矩阵乘法切勿漏掉 `UNITY_MATRIX_V` 的 Z 符号）。
2. **`matcap_flat_surface_artifact`**：在大面积平坦地面或平面墙体上，`viewN.xy` 几乎恒定，整块平面会失去空间变化。实战中往往只给角色/曲面道具用 MatCap，地形仍走常规光照或混合世界空间渐变。
3. **`linear_vs_srgb_matcap_encoding`**：手绘 MatCap 贴图通常以 sRGB 制作，导入 Unity 时需勾选 `sRGB (Color Texture)` 以便采样自动转线性，再在 Linear 空间与 Albedo 相乘。
4. **`srp_batcher_cbuffer`**：将 `_AlbedoBlend`、`_MatCapScale`、`_MatCapStrength`、`_BaseColor` 全部收入 `CBUFFER_START(UnityPerMaterial)`。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 模型轮廓边缘出现一圈杂色/黑边 | `viewN.xy * 0.5 + 0.5` 在掠射角刚好踩到球形贴图外围背景色 | 将系数收缩至 `0.48~0.49` 或制作带 4px 外扩羽化的 MatCap |
| 拖动太阳方向时角色明暗完全不变化 | MatCap 本质为视空间静态烘焙光照 | 如需动态主光响应请升级至 `npr/cel-toon-ramp` |
| 画面四角物体高光位置扭曲偏移 | 广角透视下法线与视线夹角偏离正交假设 | 开启 `uUsePerspectiveFix` 透视反射映射 |
