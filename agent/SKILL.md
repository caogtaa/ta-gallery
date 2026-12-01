---
name: ta-gallery-porting
description: Query TA Gallery rendering techniques, compare mobile/API trade-offs, and accurately port verified Three.js WebGL2/WebGPU prototypes into target game engines (Unity URP first).
---

# TA Gallery — AI Agent 选型与跨引擎移植协议

当用户提出渲染效果选型、性能权衡评估，或要求将本库中的某项 TA 技巧移植到目标引擎（如 Unity URP）时，**严格遵循以下 3 步渐进式加载流程**，以最少 Token 换取最高移植准确度。

---

## Step 1：轻量路由与工程选型（严禁全库扫描）

1. **首先仅读取** `agent/index.json`（全库压缩索引，仅数 KB）。不要递归读取 `categories/` 下的所有文件。
2. 根据用户的约束条件对 `techniques[]` 执行硬过滤：
   - **技术面**：`category`（如 `shadows`）
   - **最低图形 API**：`min_api`（如用户目标为 GLES 2.0，必须排除 `GLES3` 及以上方案）
   - **移动端约束**：`mobile_suitability`（`recommended` / `conditional` / `avoid`）、`extra_passes`、`texture_taps`、`bandwidth_level`、`malioc_longest_bound`
3. 结合对应分类的 `decision_guide` 以及候选方案的 `gains` / `sacrifices` / `fallback_to` / `upgrade_to`，向用户呈现简洁的**横向取舍对比**并推荐首选方案（附降级备选）。
   - 如果用户已经明确点名某个技巧（例如“把 `shadows/pcss-shadow` 移植到 Unity URP”），确认其风险提示（如移动端 `avoid` 警告）后可直接进入 Step 2。

---

## Step 2：加载纯净算法契约（跳过前端胶水代码）

锁定目标技巧 `<id>` 后，按 `index.json` 中该条目的 `paths` **仅读取以下三类文件**：
1. `paths.meta`（`meta.yaml`）—— 关注 `backend.precision`、`mobile.tbdr_notes`、`static_analysis.malioc` 与 `porting_hazards`
2. `paths.spec`（`spec.md`）—— 关注 Render Graph Pass 拓扑、核心数学公式与跨引擎陷阱
3. `paths.core_files[]`（`core/*`）—— 纯净、显式输入输出的着色器核心源码

**明确禁止在此步骤读取**：
- `demo.ts`（除非需核对某个 uniform 的运行期默认计算公式，否则跳过 Three.js 场景绑定代码）
- `web/` 目录下的所有前端 UI 文件

---

## Step 3：结合目标引擎移植手册定向翻译与自检

1. 根据目标引擎，读取：
   - `porting-guides/_conventions.md`
   - 对应的引擎指南（例如 Unity URP 读取 `porting-guides/threejs-to-unity-urp.md`）
2. 执行确定性翻译，确保产出物完整可落地：
   - 完整的目标引擎 Shader 文件（如 Unity URP `.shader` + HLSL，含 `CBUFFER_START(UnityPerMaterial)` 与正确变体宏）
   - 若 `spec.md` 包含额外 Pass 或自定义 `LightMode`，同步给出 URP `RenderObjects` 配置步骤或 `ScriptableRendererFeature` / `RenderGraph` C# 集成代码
   - 参数映射说明（告诉 TA 每个调参滑块在目标引擎面板中的合理默认范围与排障方式）
3. **强制核对**：
   - 逐条检查 `meta.yaml` 中的每一项 `porting_hazards` 是否已在代码中显式规避
   - 逐条核对移植手册末尾的 **8 项自检 Checklist** 并在回复末尾给出简明核对摘要

---

## 特殊情况处理

- **若目标技巧 `demo_mode == "external-only"`**（如 `shadows/virtual-shadow-maps`）：
  - 告知用户该方案属于重管线引擎级特性，未做浏览器端复现；
  - 依据 `spec.md` 与 `core/` 参考代码提供架构级落地指南与 `external_repos` 链接，并主动询问是否需要改用 `fallback_to` 方案落地当前项目。
- **若用户目标引擎尚未提供专属 `porting-guide`**（如 UE5 / Godot / 自研引擎）：
  - 基于 `porting-guides/_conventions.md` 中的坐标系、NDC Z、UV 与矩阵约定完成翻译，并在输出中显式标出需要用户在目标引擎实测确认的管线挂载点。
