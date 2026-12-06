# TA Gallery

面向 **人类可视化对比学习** 与 **AI Agent 低 Token 跨引擎精准移植** 的实用 Technical Art（技术美术）渲染技巧基准库。

## 核心特性

- **统一标准测试场 + 同场景分屏对比**：同类技巧共用程序化测试场（如 `shadow-gym`），支持单视图、像素对齐**卷帘对比（Split Curtain）**与**并排双视口（Side-by-Side）**，同步相机、光照与动画时间戳。
- **工程化横向对比矩阵**：由强校验 `meta.yaml` 自动生成对比表与筛选器，明确标注最低图形 API（GLES 2.0/3.0/WebGPU/DX12）、移动端 TBDR 适配评级、Pass/RT 带宽成本，以及每项技术**“获得了什么 / 牺牲了什么”**。
- **硬件约束模拟器 + 离线静态分析**：在浏览器里一键模拟 256/512/1024/2048 阴影分辨率与采样档位，避免“PC FPS 误导手游评估”；可选接入 Arm Mali Offline Compiler (`malioc`) 生成真实移动 GPU 周期与寄存器指标。
- **AI Agent 原生友好**：纯净显式 GLSL 300 es 核心（`core/`）与 Three.js 场景胶水物理分离；通过 `agent/SKILL.md` + 轻量 `agent/index.json` + `porting-guides/threejs-to-unity-urp.md` 实现 3 步渐进式高保真跨引擎移植。
- **轻量主库治理**：程序化几何测试场为主，浏览器跑不动的次世代特性（如 Virtual Shadow Maps）以 `external-only` 模式保留完整架构规约与核心代码，完整引擎工程外链独立仓库。

## 快速开始

```bash
# 安装依赖
pnpm install

# 校验所有分类/技巧 Schema、交叉引用与二进制体积上限
pnpm run validate

# 生成 AI Agent 轻量索引 (agent/index.json) 与前端目录数据
pnpm run build:index

# （可选）若本机安装了 Arm Mali Offline Compiler (malioc)，采集并回填 Mali-G78 静态编译数据
pnpm run bench:malioc -- --core Mali-G78 --write

# 启动交互式画廊开发服务器
pnpm run dev

# （可选）从实时 Demo 重新截取首页缩略图；需要另开一个终端运行 pnpm run dev
pnpm run shots

# 静态生产构建（产物位于 dist/，可直接部署 GitHub Pages）
pnpm run build
```

首页、完整对比表、实验室分别对应 `/?view=home`（默认）、`/?view=table`、`/?view=lab&tech=shadows/pcf-shadow`。`?capture=1&tech=<id>` 会挂载无 UI 的全屏 Demo，供截图脚本使用。

## 目录结构

```text
├── schema/                 # category & technique JSON Schema 强校验定义
├── scripts/                # validate.ts / build-index.ts / malioc-bench.ts / capture-shots.ts
├── agent/
│   ├── SKILL.md            # 标准 AI Agent Skill 消费协议
│   └── index.json          # 自动生成的极小路由索引
├── porting-guides/         # 跨引擎底层约定与 Unity URP 移植手册
├── shared/                 # 程序化测试场 (shadow-gym) 与 Scissor 对比引擎
├── categories/             # 按技术面组织的实用技巧（meta.yaml / spec.md / core/ / demo.ts）
└── web/                    # Vite + React + Tailwind 静态交互画廊
```

## 给 AI Agent 使用

将本仓库作为工作区上下文或 Skill 接入 Coding Agent，直接引用 `agent/SKILL.md` 即可触发渐进式选型与移植，例如：

> 请按 `agent/SKILL.md` 的流程，从 TA Gallery 筛选适合 GLES 2.0 移动端 MOBA 场景的阴影方案，并将推荐方案移植为兼容 SRP Batcher 的 Unity URP ShaderLab/HLSL。
