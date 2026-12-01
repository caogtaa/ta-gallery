# 三平面悬崖映射与陡坡防拉伸 (Triplanar / Biplanar Cliff)

## 1. 为什么传统地形在陡崖必然拉丝？三种工程解法的横向取舍

高度场地形在平坦地面（$N_y \approx 1$）上采样 `worldPos.xz` 比例完美；但一旦进入 70°~85° 垂直峡谷岩壁（$N_y \to 0.1$），垂直方向上升 8 米而水平 $x, z$ 几乎不变，纹理像素被直接拉伸成难看的竖向条纹。

本条目在 `core/triplanar-terrain.frag.glsl` 中同屏实现三种工业级投影方案，供直接横向权衡：

1. **模式 0：坡度自适应混合 Triplanar（移动端最佳实践，默认）**
   - 在占屏幕 65%~75% 的平缓地面（`geomN.y > uCliffThreshold`），完全走 1 次廉价的 `XZ` 平面采样；
   - 仅在真正陡峭的岩壁区域（`geomN.y <= uCliffThreshold`）才对悬崖岩层（Layer 2）执行 X/Z 侧向投影（`uvX = p.zy`, `uvZ = p.xy`，天然让纹理 V 轴对齐世界高度 `+Y`，形成逼真的水平沉积岩层理！）；
   - 通过在分支外预先计算 `dFdx/dFdy` 并用 `textureGrad` 采样，彻底避免坡度分支交界处的 1px Mipmap 接缝。
2. **模式 1：全屏 3 轴 Triplanar（经典全量参考）**
   - 对岩壁层全程执行 X / Y / Z 三轴采样并按 `pow(abs(N), sharpness)` 混合；质量稳健但即便在平地也白白消耗 3 倍采样。
3. **模式 2：Inigo Quilez Biplanar 双轴优选（省 33% 陡坡采样）**
   - 比较 `abs(N)` 三个分量，仅挑选**主轴（Major）与次轴（Median）**两个投影面采样（跳过权重最小的 Minor 轴）；
   - 使用 IQ 经典的 $1/\sqrt{3} \approx 0.5773$ 零连续权重：
     $$w = \operatorname{pow}\!\left(\operatorname{clamp}\!\left(\frac{(|N_{\text{ma}}|,\; |N_{\text{me}}|) - 0.5773}{1.0 - 0.5773},\; 0,\; 1\right),\; k\right)$$
   - 因为当次轴与最小轴交换时必有 $|N_{\text{me}}| \le 1/\sqrt{3}$，此时次轴权重精确归零，在保证 $C^0$ 无跳变的前提下比 3 轴 Triplanar 直省 33% 纹理采样！

## 2. 符号正确的 Whiteout 三平面法线融合

直接把三个切线法线丢给世界坐标相加，会在朝向 `-X` 或 `-Z` 的背向悬崖上导致光照上下/左右完全反转！遵循 Ben Golus **Whiteout Triplanar Normal** 约定（假设切线法线 `t` 的 `+x/+y` 对应 `+u/+v`）：

- **X 投影面（`uv = p.zy`, `+u=+Z, +v=+Y`）**：`nX = vec3(tX.z * N.x, tX.y + N.y, tX.x + N.z)`
- **Y 投影面（`uv = p.xz`, `+u=+X, +v=+Z`）**：`nY = vec3(tY.x + N.x, tY.z * N.y, tY.y + N.z)`
- **Z 投影面（`uv = p.xy`, `+u=+X, +v=+Y`）**：`nZ = vec3(tZ.x + N.x, tZ.y + N.y, tZ.z * N.z)`

当 `t = (0, 0, 1)`（平坦法线）时，三式均严格恒等于几何法线 `N`；同时乘以带符号的 `N.x / N.y / N.z` 保证在 `-X` 悬崖（例如 `terrain-ridge` 右侧主峭壁！）和 `+X` 悬崖上，水平岩层上檐都正确朝上接住太阳光。

## 3. Shader 契约与默认参数（跨引擎移植基准）

| Uniform | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- |
| `uProjMode` | `int` | `0` (`0=坡度自适应`, `1=全三平面`, `2=IQ Biplanar`) | 投影算法模式 |
| `uUvScale` | `float` | `0.24` (`0.10 ~ 0.55`) | 世界米 → 纹理平铺频率 |
| `uTriplanarSharpness` | `float` | `5.0` (`1.5 ~ 12.0`) | 三轴/双轴融合锐度（越小重影、越大接缝硬） |
| `uCliffThreshold` | `float` | `0.78` (`0.55 ~ 0.92`) | 坡度自适应模式启用侧向投影的 `N.y` 临界阈值 |
| `uBlendDepth` | `float` | `0.11` (`0.02 ~ 0.40`) | 4 层高度混合带宽 |
| `uNormalStrength` | `float` | `1.15` (`0.0 ~ 1.8`) | 微表面法线强度 |
| `uDebugAxes` | `float` | `0.0` (`0` / `1`) | 投影轴可视化（红=X壁 / 绿=Y平面 / 蓝=Z壁） |

## 4. 关键移植陷阱

1. **动态分支内必须用显式导数 `SAMPLE_TEXTURE2D_GRAD`**：
   - 在 `if (geomN.y < uCliffThreshold)` 分支或 Biplanar 动态选轴内如果直接调普通 `SAMPLE_TEXTURE2D`，相邻像素跨入不同轴时硬件 2×2 Quad 差分 `ddx/ddy` 会算出极大导数，导致悬崖棱角出现一条明显的低清 Mipmap 亮线/缝隙！务必在分支外计算 `ddx(worldPos * scale)`、`ddy(worldPos * scale)` 后显式传入 `SAMPLE_TEXTURE2D_GRAD`。
2. **Unity URP 法线贴图解包格式差异**：
   - Unity URP 移动端 DXT5nm / ASTCnm / BC5 法线贴图应使用 `UnpackNormalScale(raw, scale)` 解包为切线空间 `(-1..1)`，再喂给上述 Whiteout 三个公式（注意 Unreal 的 DirectX 绿通道法线需先翻转 `t.y = -t.y`）。
3. **只对悬崖岩层（Layer 2）执行 Triplanar**：
   - 草地、鹅卵石路和山顶平面积雪天然只出现在平缓坡面，只对 `Rock/Cliff` 层做 Triplanar 就能在画质几乎无损的情况下省掉 75% 的三平面采样！
