# 树冠法线迁移与次表面透光 (Normal-Transferred Tree Foliage)

## 1. 为什么传统 3D 树冠像“碎纸片黑斑”？法线迁移的魔力

传统树木建模由数百张随机朝向的叶簇面片交叉组成。由于每张面片的原始平面法线杂乱指向四面八方，相邻两片叶子一片正对太阳死白、另一片背对太阳死黑，破坏了树冠整体的体积感。

**球形法线迁移（Spherical / Data-Transferred Canopy Normals，*The Witness* / *Zelda: BotW* / *Genshin Impact* 标准工艺）** 彻底解决这一痛点：

$$\mathbf{N}_{\text{transferred}} = \operatorname{normalize}(\mathbf{P}_{\text{world}} - \mathbf{C}_{\text{lobe}}), \qquad \mathbf{N}_{\text{final}} = \operatorname{normalize}\!\left(\operatorname{mix}(\mathbf{N}_{\text{card}},\; \mathbf{N}_{\text{transferred}},\; k)\right)$$

- 当迁移系数 $k = 0$ 时，呈现原始杂乱面片法线（典型“碎纸片黑斑”）；
- 当迁移系数 $k \in [0.80, 1.0]$ 时，整棵树的数百张面片统一按各个叶团球心 $\mathbf{C}_{\text{lobe}}$ 向外辐射，太阳从上方柔和包裹整团树冠，底部自然沉入冷青色暗部，瞬间呈现出吉卜力动画般的“蓬松体积云”质感！
- **关键微调**：配合**冠心径向 AO**（距离叶团中心越近越暗，最外层叶片越亮）以及 **相机朝向蓬松展开（Billboard Fluff Expansion）**，可彻底消除侧视叶片的薄纸片穿帮。

## 2. 三级层级风动（Crytek / SpeedTree 标准）与树干防脱节

如果树干不动而树叶大摆，树冠就会脱离树枝漂浮！必须让树干与树叶共用同一份 **Tier 1 树干主摆动函数**：
1. **Tier 1 — 整树树干主摇曳**：按 `height²` 驱动缓慢低频弯折（树干 Shader 与叶冠 Shader 严格共用！）；
2. **Tier 2 — 枝干/叶团次级晃动**：按每片叶簇的相位 `aLeafPhase` 做中频圆周晃动；
3. **Tier 3 — 叶片边缘高频颤动**：仅在叶簇外缘叠加高频细碎微抖，赋予风过林梢的生机感。

## 3. Shader 契约与默认参数（跨引擎移植基准）

| Uniform / Attribute | 阶段 | 类型 | 默认值 / 推荐范围 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `aCanopyCenter` | VS | `vec3` | 所属叶团局部中心 | 用于实时演示法线迁移（生产中离线烘焙进 Mesh `NORMAL`！） |
| `aLeafPhase` | VS | `float` | `[0, 2π]` | 每张叶簇卡片的独立风动随机相位 |
| `aCardCorner` | VS | `vec2` | `[-halfSize, +halfSize]` | 用于相机朝向蓬松展开的卡片四角偏移 |
| `uNormalTransfer` | VS/FS | `float` | `0.90` (`0.0 ~ 1.0`) | 法线迁移混合度（拖动 0→1 直观见证体积云魔术！） |
| `uBillboardFluff` | VS | `float` | `0.65` (`0.0 ~ 1.0`) | 叶簇卡片朝相机蓬松展开比例 |
| `uWindStrength` | VS | `float` | `0.65` (`0.0 ~ 1.5`) | 三级层级风动总强度 |
| `uSssStrength` | FS | `float` | `0.85` (`0.0 ~ 1.6`) | 逆光太阳半透明散射强度（Wrap + View-Dependent Backlight） |
| `uDebugNormals` | FS | `float` | `0.0` (`0` / `1`) | 法线可视化调试（直观对比碎卡片法线 vs 球形光滑法线） |

## 4. 关键移植陷阱

1. **生产环境请离线烘焙平滑法线（Blender Data Transfer / Maya Transfer Attributes）**：
   - 无需在运行时多存 `aCanopyCenter` 顶点流！在 DCC 软件里用低模球包裹叶团执行 `Data Transfer (Projected Face Interpolated)` 直接写入模型法线即可实现运行时 **零额外 ALU 与零顶点带宽**。
2. **移动端树冠 Overdraw 杀手锏 — 实心冠心内胆**：
   - 在叶团最中心塞入一颗不透明深绿低模球（先于 Alpha-Test 叶簇绘制），即可借助 Early-Z 帮 GPU 直接遮挡剔除后半棵树 40%~55% 的透明叶簇片元！
3. **Unity URP `ApplyWind` 与 `ShadowCaster` 一致性**：
   - 树冠的 `ShadowCaster` Pass 必须执行完全一致的 Tier 1 + Tier 2 风动位移与 Alpha-Test 裁剪，否则地面树影会静止不动或和树叶错位漂移。
