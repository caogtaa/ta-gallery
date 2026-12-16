# 三级联 FFT 海洋

三组周期不同的海面共用同一风场。切换调试视图只改变显示内容，波场和船只继续运动。可先暂停动画，再切换视图逐项对照。

## 从风速到初始谱

输入为海面上方 10 m 的风速、沿 +X 朝 +Z 旋转的风向、平均水深。固定风区长度为 46 km，峰值增强因子为 3.3。JONSWAP 给出角频率能量密度，TMA 因子对有限水深作修正。频散关系为 ω² = g k tanh(kd)，水深 d 同时改变频率与能量。参见 [ITTC《Waves》表 A.7](https://ittc.info/media/1469/waves.pdf#page=46) 和 [DNV-RP-C205 §3.5](https://home.hvl.no/ansatte/gste/ftp/MarinLab_files/Litteratur/DNV/rp-c205.pdf#page=34)。

对边长 L 的周期域，波数间隔 Δk = 2π/L。把频率谱乘以方向分布、群速度 dω/dk 和 Δk²/k，得到每个二维波数单元的方差。方向分布混合 16% 均匀项与 84% 归一化顺风余弦四次方。固定随机种子生成复高斯初值。风速、风向或水深改变时重建初始谱。

| 级联 | 周期 | 波数范围 rad/m | 空间间距 |
| --- | ---: | ---: | ---: |
| 长浪 | 211 m | [0.001, 0.82) | 82.4 cm |
| 中浪 | 43 m | [0.82, 5) | 16.8 cm |
| 短浪 | 8.5 m | [5, 68) | 3.3 cm |

各级均为 256 × 256，实际最低非零波数还受 Δk 限制。分带避免重复计入能量。初始频谱图把零频移到中心，计算时零频留在左上角。直流与奈奎斯特行列清零。

## 从频域到波面

对正负波数的初值分别演化并共轭配对，保证逆变换得到实值高度。用波数乘子求水平位移、竖直高度的两个偏导，以及水平位移的三个独立偏导。八个实场两两合并，执行四路复数逆变换。谱幅值已包含波数单元面积，逆变换按傅里叶级数求和。参见 [Tessendorf《Simulating Ocean Water》](https://jtessen.people.clemson.edu/reports/papers_files/coursenotes2004.pdf)。

每行由 128 个线程执行 8 级基二 Stockham 蝶形运算。两组共享数组共占 16 KiB。行变换后转置，列变换后还原方向并写入两组 RGBA16F 纹理数组。共享内存 FFT 的组织方法见 [Govindaraju 等《High Performance Discrete Fourier Transforms on Graphics Processors》](https://www.microsoft.com/en-us/research/wp-content/uploads/2008/01/FftGpuSC08.pdf)。

- 位移图保存水平 X、垂直 Y、水平 Z 和行列式 J。
- 斜率图保存经水平变形逆转置修正的两个高度偏导、历史泡沫与新生泡沫。行列式分母下限为 0.15，限制翻折时的数值发散。
- J = (1 + ∂Dx/∂x)(1 + ∂Dz/∂z) − (∂Dx/∂z)²。J 越小，水平压缩越强。每级独立计算破碎遮罩，阈值以下宽 0.24 的区间做平滑过渡。历史取新生量和指数衰减残留中的较大值，时间常数约 0.65 秒。合成时取各级最大覆盖率。

## 投影、反射与交互

视口外扩后反投影到平均海平面，再采样位移。交点距离上限约 194 m。质量档控制横纵网格数，低、中、高分别为 96 × 72、176 × 132、272 × 204。参见 [Johanson《Real-time water rendering — Introducing the projected grid concept》](https://fileadmin.cs.lth.se/graphics/theses/projects/projgrid/)。

按每级的 Σ k²E 预积分斜率方差。像素覆盖的海面范围变大时，逐步降低该级法线贡献，把未解析的方差加入高光粗糙度。这是各向同性分带近似，参考 [Bruneton 等《Real-time Realistic Ocean Lighting using Seamless Transitions from Geometry to BRDF》](https://anato-data.inrialpes.fr/Publications/2010/BNH10/article.pdf)。

船体通过首尾和左右四点采样近似升沉、纵摇和横摇。船底范围裁掉水面，镜像船体写入半宽半高反射图，再由法线扰动采样。天空反射为解析近似。浅滩使用位置遮罩调节颜色与振幅。水下用视角近似折射窗口和距离衰减。平均谱水深、局部浅滩遮罩和水下可见距离相互独立。

平面反射与法线扰动采样的讨论见 [GPU Gems 2 第 19 章，水面渲染部分](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-19-generic-refraction-simulation)。

局部波场以 (0, −3) m 为中心，宽 48 m。两张 256² RGBA16F 纹理交替存储高度、速度和尾迹。用五点拉普拉斯更新阻尼波动方程，传播速度 4 m/s，边缘吸收。点击海面时按需重绘位移网格的单个像素，取最近可见三角形插值出的位移前坐标作为局部波场落点。船尾和点击都施加中心与外圈方向相反的脉冲，减小水位漂移。单步限制为 30 ms，低帧率时局部波相对频谱会放慢。高度场无法模拟翻卷空腔、飞溅粒子或双向刚体受力。空间离散方法见 [Langtangen《Finite difference methods for wave motion》](https://hplgit.github.io/INF5620/doc/pub/main_wave.pdf)。

## 调试顺序

1. 在初始频谱中选定级联，旋转风向观察能量瓣，调小水深检查低频变化。各级采用不同的对数增益，亮度不宜跨级定量比较。
2. 依次只看长浪、中浪、短浪。单级预览隐藏船体与局部波场，保留相同相机。贴图级联选择器只控制二维数据图。
3. 暂停后查看 XYZ 位移和三个单通道。RGB 的中灰为零，单通道蓝负橙正。三级显示尺度分别为 ±0.9、±0.16、±0.04 m。二维图中央方形对应一个周期，暗边为周期延拓。
4. 对照斜率、法线、Jacobian 和泡沫历史。把水平挤压调为零，水平位移和新生泡沫应消失，J 回到 1，垂直高度仍保留。调整波形或阈值时清除旧泡沫。
5. 打开投影网格，拖动相机或切换质量档。恢复动画，在船旁或局部波高图内点击，观察波峰、波谷传播以及边界衰减。
6. GPU 计时只在该视图启用。通过 [WebGPU 时间戳查询](https://webgpufundamentals.org/webgpu/lessons/webgpu-timing.html) 读取各阶段起止时间。进入视图时以相同种子重建一次，便于查看初始谱和积分的独立成本。前两项只在重建时采样，不应计入稳态帧成本。其余阶段每六帧尝试一次异步回读，平滑系数 0.25。读数不含跨画布合成、浏览器呈现和 CPU 时间。破折号表示没有样本，设备不支持时显示说明。

## 运行条件

主路径需要 WebGPU。频谱、行变换、位移与斜率、泡沫历史和局部波场合计约 13.75 MiB，另需网格、深度、反射和画布资源。带宽指标按主要目标写入与合成估算，未计入全部采样或中间缓冲流量。缺少 WebGPU 时回退到 WebGL2 投影网格，无法查看频谱和 GPU 计时。
