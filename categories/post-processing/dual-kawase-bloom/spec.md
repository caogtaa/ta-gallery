# Dual Kawase 级联辉光 (Dual Kawase Bloom)

## 1. 核心原理与定位

如果直接用单 Pass 或双 Pass 分离高斯模糊实现“大范围宽柔光晕”，半径动辄需要 31~63 taps，在移动端带宽瞬间爆炸。业界标配（Marius Bjørge SIGGRAPH 2015 Dual Kawase / Jorge Jimenez COD:AW 2014）采用**多级金字塔级联**：

1. **Prefilter + Soft Knee + Karis Average（1/2 屏）**：
   - 使用二次软拐点（Soft Knee）提取超过阈值的 HDR 像素，避免亮度跨过阈值瞬间硬跳变；
   - **Karis Average**：按 `w = 1 / (1 + luma)` 对 4 组子采样加权，极大压制亚像素极亮金属高光点在相机运动时剧烈闪烁的“萤火虫（Fireflies）”现象！
2. **Progressive Downsample（1/2 → 1/4 → 1/8 → 1/16 → 1/32）**：
   - 每级使用仅 **5-tap Dual Kawase 滤波**（中心 + 四角半像素偏移，借硬件双线性过滤等效 16 像素覆盖），每降一级模糊半径翻倍而像素量骤降为 `1/4`！
3. **Progressive Tent Upsample（1/32 → ... → 1/2）**：
   - 沿金字塔自底向上以 **8-tap 帐篷核（Tent Filter）** 逐级加权融合，实现能量守恒的丝滑宽光晕，最终合入 Uber-Post 与 AgX 色调映射。

---

## 2. Render Graph / Pass 拓扑

| 顺序 | Pass 名称 | 输出 RT 尺度 | Taps / px | 说明 |
| :--- | :--- | :--- | :---: | :--- |
| 1 | `HdrScenePass` | `1/1 (RGBA16F)` | — | 输出无界 HDR 场景辐射亮度 |
| 2 | `BloomPrefilter` | `1/2 (R11G11B10F)` | 5 | Soft Knee 阈值提取 + Karis Average 防闪烁 + `clamp(65000)` 防 FP16 Inf |
| 3..N | `DualKawaseDown` × (M-1) | `1/4 → 1/2^M` | 5 | 逐级半分辨率降采样扩大光晕半径 |
| N+1..2N | `DualKawaseUp` × (M-1) | `1/2^(M-1) → 1/2` | 8 + 1 | 帐篷升采样 + 按 `uScatter` 逐级混合叠加 |
| Final | `BloomCompositeTonemap` | `1/1 Backbuffer` | 2 | Linear HDR 叠加辉光 + AgX 色调映射 |

---

## 3. 关键数学与伪代码

```glsl
// 1. 二次 Soft Knee 软阈值（避免硬阈值闪烁）
float br = max(c.r, max(c.g, c.b));
float knee = uThreshold * uSoftKnee + 1e-5;
float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
soft = (soft * soft) / (4.0 * knee + 1e-5);
float contrib = max(soft, br - uThreshold) / max(br, 1e-5);
vec3 extracted = c * contrib;

// 2. Karis Average 权重（压制单像素超高光闪烁）
float karisWeight(vec3 c) {
    return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
}

// 3. 5-tap Dual Kawase 降采样（硬件双线性自动覆盖 4x4 区域）
vec3 sum = texture(uSrc, uv).rgb * 4.0;
sum += texture(uSrc, uv + vec2(-d.x, -d.y)).rgb;
sum += texture(uSrc, uv + vec2( d.x, -d.y)).rgb;
sum += texture(uSrc, uv + vec2(-d.x,  d.y)).rgb;
sum += texture(uSrc, uv + vec2( d.x,  d.y)).rgb;
return sum * 0.125;
```

### 关键参数默认基准范围（独立于 `demo.ts`）
| 参数名 | 含义 | 默认值 | 典型范围 |
| :--- | :--- | :--- | :--- |
| `uThreshold` | HDR 辉光起辉亮度阈值 | `1.15` | `0.4 ~ 3.5` |
| `uSoftKnee` | 阈值软过渡宽度 | `0.55` | `0.0 ~ 1.0` |
| `uIntensity` | 最终辉光混合强度 | `0.65` | `0.0 ~ 1.8` |
| `uScatter` | 级联宽广扩散系数（越大光晕越弥散） | `0.72` | `0.2 ~ 0.95` |
| `uMipLevels` | 金字塔层数（低/中/高档：`3 / 4 / 5`） | `4` | `2 ~ 6` |
| `uUseKaris` | 是否启用 Karis Average 抑制萤火虫闪烁 | `1.0` | `0.0 / 1.0` |

---

## 4. 移动端与后端边界

- **RT 格式省一半带宽**：Bloom 无需 Alpha 通道，在 Unity URP / Vulkan / Metal 移动端请务必使用 **`R11G11B10F`**（每像素仅 4 字节，相比 `RGBA16F` 显存与带宽直接减半！）。
- **防止 `NaN` 污染全屏**：只要 HDR 场景中有 1 个像素出现 `NaN` 或 `Inf`（如金属高光除零），经过 5 级降采样 + 升采样后会瞬间膨胀成覆盖半个屏幕的巨大黑块/白块！务必在 `Prefilter` 入口处做 `min(max(c, 0.0), 65000.0)` 并过滤 `isnan`/`isinf`！

---

## 5. 跨引擎移植陷阱（Porting Hazards）

1. **`hdr_r11g11b10f_nan_clamping`（头号防炸屏陷阱！）**：`Prefilter` 必须拦截 `NaN`/`Inf` 且夹取负值与超大值（`clamp(c, 0, 65000)`），否则单个坏像素经金字塔扩散会炸掉整帧画面。
2. **`karis_average_firefly_suppression`**：切记 Karis Average **只用在第一级 `Prefilter` 降采样**！如果每一级 Downsample 都用 Karis Average 会导致整体辉光能量过度衰减发暗。
3. **`bloom_energy_conserving_scatter`**：不要简单把每级升采样盲目累加导致改 Mip 层数亮度翻倍，应采用 `lerp(highMip, upsampledLowMip, uScatter)` 保持跨层数能量稳定。
4. **`urp_render_graph_mip_chain_management`**：在 Unity 6 RenderGraph 中，循环创建 4~5 级 `TextureHandle` 逐级传递读写依赖，最后一个 `BloomUp[0]` 直接喂给内置/自定义 Uber-Post Pass 避免多余拷贝。

---

## 6. 调参排障速查

| 视觉现象 | 根因 | 调整方向 |
| :--- | :--- | :--- |
| 金属高光点在镜头微动时像闪光灯一样乱闪 | 未开启 Karis Average 或阈值过硬 | 开启 `uUseKaris` 并将 `uSoftKnee` 设为 `0.5~0.7` |
| 辉光扩散出一大块纯黑或纯白方块 | HDR 场景中某个像素产生了 `NaN`/`Inf` | 在 `Prefilter` 中添加 `isnan` 过滤与 `min(..., 65000.0)` |
| 辉光太窄像硬边描光，缺少氛围感 | `uMipLevels` 过少或 `uScatter` 偏低 | 增加级联层数至 `4~5` 层并调高 `uScatter` 至 `0.7` |
