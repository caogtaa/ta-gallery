# 各向异性油画/水彩笔触 (Anisotropic Kuwahara)

## 1. 核心原理与定位

普通高斯模糊会同时糊掉边缘与细节，而 **Kuwahara 滤镜**将邻域分为多个扇区，分别计算颜色均值与方差，并优先采纳**方差最小（颜色最均匀）**的扇区均值，从而在抹平纹理噪点形成油画色块的同时，保持物体边界如刀切般锐利！

经典 4 象限方形 Kuwahara 容易产生生硬的方块感。本参考实现采用 **Kyprianidis et al. (2009) 各向异性广义 Kuwahara（8 扇区）**：

1. **Pass 2 (`StructureTensorPass`)**：用 Sobel 偏导构建 2×2 结构张量并局部平滑，求特征值与特征向量得到每个像素的**边缘切线主方向 `φ`** 与 **各向异性度 `A ∈ [0, 1]`**。
2. **Pass 3 (`AnisotropicKuwaharaPass`)**：沿 `φ` 拉伸椭圆采样核（边角处拉长成修长笔触、平坦处保持圆形笔触），用多项式平滑权重统计 8 个扇区的均值与方差并加权混合，彻底消除方形块状感。
3. **水彩增强**：可选叠加基于边缘梯度的**颜料边缘沉淀加深（Watercolor Pigment Pooling）**与程序化**冷压水彩纸纹（Cold-Press Paper Grain）**。

> 在实验室中将半径 `uRadius` 从 `3` 拉到 `6~7`，可以立刻感受到庭院树木化作浓郁油画的惊艳视觉，同时也直观看到远处走动中的 **Soldier 脸部细节被笔触抹平** 的真实工程取舍！

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT | 采样数 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `SceneColorCapture` | `SceneColor (RGBA8)` | 常规场景 | 捕获基础风格化画面 |
| 2 | `StructureTensorPass` | `TensorMap (RGBA8)` | 9~25 taps | Sobel 梯度 + 局部平滑 → 编码 `(cosφ, sinφ, anisotropy, edgeMag)` |
| 3 | `AnisotropicKuwaharaPass` | `MainColor` | `(2r+1)²` taps | 8 扇区椭圆方差加权滤波 + 水彩边缘沉淀 + 纸纹合成 |

---

## 3. 关键数学与伪代码

```glsl
// Pass 2: 2x2 结构张量特征分解
float lambda1 = 0.5 * (E + G + sqrt((E - G) * (E - G) + 4.0 * F * F));
float lambda2 = 0.5 * (E + G - sqrt((E - G) * (E - G) + 4.0 * F * F));
vec2 tangent  = vec2(lambda1 - E, -F);
float phi     = (length(tangent) > 1e-5) ? atan(tangent.y, tangent.x) : 0.0;
float aniso   = (lambda1 - lambda2) / max(lambda1 + lambda2, 1e-5);

// Pass 3: 8 扇区各向异性 Kuwahara 加权合成
// 椭圆半轴：a = r * (alpha + A) / alpha,  b = r * alpha / (alpha + A)
// 对 8 个旋转扇区计算均值 m[k] 与方差 s2[k] = dot(sqMean - m*m, vec3(1))
// 方差越小的扇区权重越高：w_k = 1.0 / (1.0 + pow(uSharpness * sqrt(s2[k]), 4.0))
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uRadius` | 椭圆笔触半径（低/中/高档：`3 / 5 / 6`） | `5` | `2 ~ 7` |
| `uSharpness` | 方差加权锐度 `q`（越大笔触边界越硬） | `8.0` | `2.0 ~ 16.0` |
| `uAnisotropyScale` | 笔触沿边缘拉伸强度 | `1.0` | `0.0 (各向同性) ~ 1.6` |
| `uWatercolorEdge` | 水彩颜料边缘沉淀加深强度 | `0.35` | `0.0 ~ 0.9` |
| `uPaperGrain` | 冷压画布/水彩纸纹理强度 | `0.18` | `0.0 ~ 0.5` |

---

## 4. 移动端与后端边界

- **为什么移动端严格标记为 `avoid`**：
  - `8` 个扇区需要 `vec4 m[8]` + `vec3 s[8]` 共 `56` 个浮点累加变量，远超移动 GPU 单线程寄存器上限（Mali-G78 32/64 寄存器边界），极易直接触发 **`Stack Spilling`（寄存器溢出到外部显存）**，帧率断崖式暴跌！
  - 半径 `5` 的 2D 滤波意味着每像素 `121` 次采样，1080p 屏幕单帧高达 `2.5 亿` 次纹理读取。
- **如果必须做轻量版**：缩减为 `4` 扇区 + `radius = 3` + 半分辨率后处理（配合深度引导保边），或改为只对背景/静态画作应用，保护主角人脸清晰度（参见 `npr/stylized-multibuffer-pipeline`）。

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`kuwahara_register_spilling_mobile`**：在 HLSL 中切勿对 `radius = 6` 的嵌套双循环加 `[unroll]`，会导致编译时间暴涨数分钟与严重寄存器溢出；使用 `[loop]` 并配合 `malioc` 检查 `has_stack_spilling`。
2. **`structure_tensor_smoothing_required`**：如果直接用单像素 Sobel 梯度而不对结构张量 `(E, F, G)` 做高斯平滑，平坦区域噪点会让切线方向 `φ` 疯狂跳变，产生类似碎玻璃的粗糙噪点。
3. **`small_face_detail_smearing`**：全屏统一半径 `r = 5` 会直接把中远景角色的眼睛和五官抹平。商业项目通常读取 G-Buffer `MaterialID` 或 `Depth`，对角色脸部区域动态将半径缩减至 `1~2`！
4. **`temporal_flicker_without_optical_flow`**：纯屏幕空间笔触在角色快速跑动或相机微动时会出现局部扇区切换抖动，高阶管线需结合 Motion Vector 时域重投影稳定笔触。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 角色人脸和细节糊成一团抽象色块 | `uRadius` 过大且未做人脸遮罩缩半径 | 降低 `uRadius` 至 `3~4`，或在商业管线按角色 Mask 降半径 |
| 画面像低像素马赛克方块，缺少流动笔触感 | `uAnisotropyScale` 接近 `0`（退化为各向同性） | 调大 `uAnisotropyScale` 至 `1.0~1.4` 强化沿边缘拉伸 |
| 边缘太软偏油腻、不像水彩/厚涂油画 | `uSharpness` 或 `uWatercolorEdge` 偏低 | 提高 `uSharpness` 至 `10~14` 并适度加大 `uWatercolorEdge` |
