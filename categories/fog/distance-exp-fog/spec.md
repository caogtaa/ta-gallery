# 距离指数雾 (Distance / Exp² Fog)

> 林间遗迹提供远、中、近三个机位。中景默认沿小径看向石拱，远景观察松林层次，近景检查柱边雾光。切换机位后可继续右键飞行，再次点击机位可归位。有雾／无雾仅改变雾的贡献，保留相同的机位与光照，切换时仍会执行雾效管线。

## 1. 核心原理与定位

距离雾是最经典、成本最低的大气衰减近似：直接依据片元到相机的距离 `d = length(worldPos - cameraPos)` 计算雾浓度 `fogFactor ∈ [0, 1]`，并将表面光照结果线性混合至雾色（可选附加微弱的朝向太阳方向散射着色）。

它在 **前向渲染 Pass 内直接完成**，零额外 RenderTarget、零深度纹理读取，能天然正确覆盖半透明物体，是移动端极低画质档的兜底方案。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | Depth / Blend | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SkyBackdropPass` | `MainColor` | `Depth Off` | 绘制天空与地平线渐变 |
| 2 | `ForwardLitWithFogPass` | `MainColor + Depth` | `LEqual / Write On / Opaque` | 表面光照结束后直接内联距离雾混合（零额外 Pass） |

---

## 3. 关键数学与伪代码

```glsl
vec3 viewVec = vWorldPos - uCameraPos;
float dist = length(viewVec);             // 推荐欧氏距离而非纯 View-Z，避免旋转相机时边角雾浓突变
vec3 viewDir = viewVec / max(dist, 0.0001);

// 三种经典模式：0=Linear, 1=Exp, 2=Exp2（高斯衰减，近处更清透、远处快速起雾）
float fogFactor;
if (uFogMode == 0) {
    fogFactor = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);
} else if (uFogMode == 1) {
    fogFactor = 1.0 - exp(-dist * uFogDensity);
} else {
    float f = dist * uFogDensity;
    fogFactor = 1.0 - exp(-(f * f));
}

// 经典低成本 TA 技巧：朝向太阳方向微调雾色，模拟前向 Mie 散射辉光
float sunAmt = pow(max(dot(viewDir, uLightDir), 0.0), 8.0);
vec3 fogCol = mix(uFogColor, uSunScatterColor, sunAmt * uSunInscatter);
vec3 finalColor = mix(litColor, fogCol, fogFactor);
```

### 关键参数默认基准范围
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uFogMode` | `0=Linear, 1=Exp, 2=Exp2` | `2` (`Exp2`) | `0..2` |
| `uFogDensity` | 指数雾密度系数 | `0.019` | `0.005 ~ 0.08` |
| `uFogStart` / `uFogEnd` | 线性雾起止距离（米） | `8.0` / `58.0` | `0..120` |
| `uSunInscatter` | 太阳方向前向散射混合强度 | `0.45` | `0.0 ~ 1.0` |

---

## 4. 移动端与后端边界

- **GLES 2.0 兼容性**：100% 原生支持。
- **精度策略**：`dist` 计算用 `highp`（防止大世界超过千米时 FP16 溢出或阶梯跳变），`fogFactor` 与颜色混合全走 `mediump`（HLSL `half`）。
- **TBDR 优势**：无需像后处理雾那样开启 Depth Texture（在移动端强制拷贝/Resolve 深度图本身就耗费可观带宽）。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`view_z_vs_euclidean_distance`**：Unity 内置 `ComputeFogFactor(clipPos.z)` 默认基于裁剪空间深度（近似 View-Z），在广角 FOV 旋转镜头时屏幕边缘会出现“转头雾变淡”的径向畸变；改用 `length(positionWS - _WorldSpaceCameraPos)`（即 Unity 的 `FOG_EXP2` 欧氏距离变体）可彻底消除。
2. **`forward_shader_injection_consistency`**：前向内联雾要求场景中所有不透明与半透明材质共享同一套雾函数（建议封装为统一 `.hlsl` Include），否则个别特效或自定义材质会突兀地“浮在雾外面”。
3. **`linear_vs_srgb_fog_blend`**：务必在 **Linear 线性光照空间** 完成 `lerp(litColor, fogCol, fogFactor)`，再交由 Tonemapping / sRGB 输出，切忌在 Gamma 空间混合导致远景发灰发脏。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 远山山顶与谷底一样发白糊平 | 距离雾缺乏海拔衰减，无法区分高低 | 升级至 `fog/analytical-height-fog` |
| 旋转相机时屏幕两侧物体雾浓忽明忽暗 | 使用了 View-Z 而非欧氏距离 | 改用 `length(worldPos - cameraPos)` |
| 远景雾色与天空地平线交界处有明显色差硬线 | 雾色未与天空地平线颜色联动 | 将 `uFogColor` 同步绑定天空地平线色并开启微弱太阳方向散射 |
