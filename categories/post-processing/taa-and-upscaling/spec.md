# 时域抗锯齿与超分管线 (TAA / FSR 2 / TSR / DLSS)

## 1. 为什么它是引擎级“系统工程”而非单个后处理 Shader？

不同于 FXAA 只需往后处理末尾塞一个 Pass，生产级 TAA / 时域超分（FSR 2、UE5 TSR、Unity 6 STP、NVIDIA DLSS、Apple MetalFX）必须深度耦合渲染管线的 **5 个子系统**：

1. **亚像素投影矩阵抖动 (Subpixel Projection Jitter)**：
   - 每帧向相机投影矩阵的 `(m02, m12)` 注入低差异序列 **Halton (2, 3)** 偏移（周期通常取 `8` 或 `16` 帧，超分时按倍率扩展至 `16~32` 帧），让同一静态几何边在不同帧落在像素内不同亚像素位置，等效跨帧超采样（SSAA）。
2. **去抖动运动矢量 (Unjittered Per-Pixel Motion Vectors)**：
   - 静态背景利用 `prevVP * worldPos` 与 `currVP * worldPos` 计算屏幕 UV 速度；
   - **动态刚体、蒙皮骨骼角色与风吹顶点动画**必须额外执行 `MotionVectors` Pass，存储上一帧变换矩阵/上一帧骨骼蒙皮位置并输出 `RG16F` 速度缓冲；
   - **铁律**：计算 Motion Vector 时必须使用 **Unjittered（未抖动）** 的 `VP` 矩阵，否则静态画面每帧都会产生虚假 1px 抖动速度，导致全屏模糊！
3. **最深像素速度扩张 (3×3 Depth-Dilated Velocity)**：
   - 物体前景边缘在深度缓冲里往往有锯齿，直接按中心像素采 Motion Vector 会把背景速度错当成前景速度，造成移动物体边缘出现撕裂拖影；必须检查 3×3 邻域中最靠近相机的像素（Reversed-Z 取最大深度）并用它的速度来重投影历史帧。
4. **锐利历史重采样 + YCoCg 方差裁剪 (5-Tap Catmull-Rom + Variance Clipping)**：
   - 普通双线性（Bilinear）重采样历史帧经过 8~16 帧递归反馈会像“多代复印机”一样彻底糊掉；工业界标配 **5-Tap 近似 Catmull-Rom 双三次滤波**（仅 5 次硬件 Bilinear 采样，大幅保锐）；
   - 将当前帧 3×3 邻域转换到 **YCoCg 色彩空间**，计算均值 $\mu$ 与标准差 $\sigma$，把重投影的历史颜色沿光线裁剪（Clip，而非粗糙 Clamp）到 $[\mu - \gamma\sigma,\; \mu + \gamma\sigma]$（$\gamma \in [0.75, 1.25]$），瞬间截断被新物体遮挡/解遮挡带来的鬼影（Ghosting）。
5. **色彩亮度加权反馈 + 负 Mip Bias + Reactive Mask**：
   - 必须在 **Karis / Reinhard 亮度压缩空间**（`c / (1 + luma(c))`）混合历史帧与当前帧，防止高亮度 HDR 像素（如霓虹灯、金属高光）在历史缓冲里无限拉长“彗星尾巴”，混合后再做逆映射回 Linear HDR；
   - 超分模式下（渲染分辨率 $W_r < W_d$），全场景采样器需施加负纹理 Mip 偏移 `mipBias = -log2(W_d / W_r)`；对粒子、水面、UV 滚动全息屏等无法写 Motion Vector 的材质需写入 **Reactive Mask** 强制降低历史权重。

## 2. 从 TAA 到时域超分（FSR 2 / TSR / DLSS）的演进对照

| 方案 | 渲染分辨率 | 核心升级点 | 硬件/平台限制 | 移动端现状 |
| :--- | :--- | :--- | :--- | :--- |
| **标准 TAA** | 100% | Halton Jitter + 5-tap Catmull-Rom + YCoCg Variance Clip | 任意支持 Motion Vector 的引擎 | 中高端机可用，但 100% 分辨率无带宽折扣 |
| **Unity 6 STP / AMD FSR 2** | 50%~77% | 亚像素历史网格上采样 + Lock/Reactive Mask + RCAS 锐化 | 全跨平台 Compute Shader | 旗舰安卓/iOS 主力跨端超分方案 |
| **Unreal Engine 5 TSR** | 50%~75% | 双历史结构（防闪烁高频通道）+ 精细解遮挡启发式 | DX12 / Vulkan / Metal | 高端旗舰（iOS Metal / Android Vulkan）已落地 |
| **NVIDIA DLSS / Apple MetalFX** | 50%~67% | 专用张量核 / 神经加速器硬件推理重建细节 | 绑定厂商硬件（RTX / Apple Silicon） | MetalFX 在 iPhone 15 Pro+ / iPad M 系列表现极佳 |

## 3. 核心生产参考代码 (`core/taa-resolve.hlsl.txt`)

由于本条目为 `external-only`，我们在 `core/taa-resolve.hlsl.txt` 中提供了完整的、可直接嵌入 Unity URP RenderGraph 或自定义 Compute Shader 的 **TAA Resolve 核心 HLSL**，完整覆盖：
- Reversed-Z 3×3 Closest-Depth Velocity Dilation；
- 5-Tap Catmull-Rom 历史帧采样（防止递归糊化）；
- Reinhard 亮度压缩防 HDR 高光鬼影；
- YCoCg 3×3 Variance Clipping（射线裁剪至方差包围盒）；
- Reactive Mask 降权与基础速度自适应反馈系数。

## 4. 关键移植陷阱

1. **忘记给 Bloom / DoF 放在 TAA 之后或之前？**
   - 标准工业顺序：**Motion Vector / Depth → SSAO → Shading → TAA / Upscaling（仍在 Linear HDR！） → DoF → Bloom → Tonemapping & LUT → RCAS Sharpen → UI**。
   - 若把 TAA 放在 Tonemapping 之后的 LDR 空间，高光与运动模糊边缘会出现严重的色彩失真；但混合本身必须在临时 Reinhard 压缩域完成再还原回 Linear HDR。
2. **粒子 / UV 动画材质全屏拖影**：
   - 滚动的霓虹贴图、透明烟雾粒子没有写入几何 Motion Vector，TAA 会误以为像素静止而死死锁定旧帧造成严重残影——必须输出 Reactive Mask（强制 `historyWeight *= (1 - reactive)`）或在 TAA 之后再渲染部分高频透明特效。
3. **动态缩放时忘记重置历史帧**：
   - 相机瞬切镜头（Cutscene Camera Cut）或首次启用时必须置 `bResetHistory = true` 强制本帧 `blend = 1.0`，否则镜头切换第一帧会出现上一场景残影闪现！
