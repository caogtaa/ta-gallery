import type { CatalogTechnique, CostLevel, MinApi, MobileSuitability } from '@shared/types/technique';

export function getMobileBadgeMeta(suitability: MobileSuitability): {
  label: string;
  className: string;
} {
  switch (suitability) {
    case 'recommended':
      return {
        label: '移动端推荐',
        className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      };
    case 'conditional':
      return {
        label: '移动端谨慎',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
      };
    case 'avoid':
      return {
        label: '移动端不推荐',
        className: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
      };
  }
}

export function getApiBadgeClass(api: MinApi): string {
  switch (api) {
    case 'GLES2':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
    case 'GLES3':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35';
    case 'GLES3.1_Compute':
      return 'bg-violet-500/15 text-violet-300 border-violet-500/35';
    case 'WebGPU_Vulkan_Metal':
      return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/35';
    case 'DX12_MeshShader':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/35';
  }
}

export function getCostLevelMeta(level: CostLevel): { label: string; bars: number; color: string } {
  switch (level) {
    case 'very_low':
      return { label: '极低', bars: 1, color: 'bg-emerald-400' };
    case 'low':
      return { label: '低', bars: 2, color: 'bg-teal-400' };
    case 'medium':
      return { label: '中', bars: 3, color: 'bg-amber-400' };
    case 'high':
      return { label: '高', bars: 4, color: 'bg-orange-400' };
    case 'very_high':
      return { label: '极高', bars: 5, color: 'bg-rose-400' };
  }
}

export function buildAgentPortingPrompt(
  technique: CatalogTechnique,
  targetEngine: 'unity-urp' | 'ue5' | 'godot4'
): string {
  const isCpuTech = Boolean(technique.cost_profile.cpu_profile);
  const engineLabel =
    targetEngine === 'unity-urp'
      ? isCpuTech
        ? 'Unity C# Burst / IJobParallelFor / NavMeshQuery（零 GC SoA 架构，兼容 Unity 2022.3 LTS / Unity 6）'
        : 'Unity URP（兼容 SRP Batcher 与 Unity 6 RenderGraph / URP 14）'
      : targetEngine === 'ue5'
        ? isCpuTech
          ? 'Unreal Engine 5（C++ Async Task / Detour / MassEntity）'
          : 'Unreal Engine 5（Custom HLSL / Material Graph / FSceneViewExtension）'
        : isCpuTech
          ? 'Godot 4（C# / GDExtension / NavigationServer3D）'
          : 'Godot 4（GDShader / CompositorEffect）';

  const guideRef =
    targetEngine === 'unity-urp'
      ? 'porting-guides/threejs-to-unity-urp.md'
      : 'porting-guides/_conventions.md';

  return [
    `请严格遵循 TA Gallery 的 \`agent/SKILL.md\` 渐进式移植协议，将技巧 \`${technique.id}\`（${technique.title}）移植到 **${engineLabel}**。`,
    ``,
    `请按顺序读取以下最小上下文（跳过 demo.ts 与 web/ 目录）：`,
    `1. \`${technique.paths.meta}\``,
    `2. \`${technique.paths.spec}\``,
    `3. \`${technique.paths.core_dir}/\` 下的核心源码`,
    `4. \`porting-guides/_conventions.md\` 与 \`${guideRef}\`${isCpuTech && targetEngine === 'unity-urp' ? '（重点阅读模式 H：导航寻路与集群避障移植指南）' : ''}`,
    ``,
    `输出要求：`,
    isCpuTech
      ? `- 给出可直接放入项目的完整零 GC SoA Job / 管理器代码（\`GC.Alloc == 0 B/帧\`，完整 \`Dispose()\` 生命周期）；`
      : `- 给出可直接放入项目的完整 Shader / 管线集成代码；`,
    `- 逐项显式处理并说明所有 porting_hazards：${technique.porting_hazards.join(', ')}；`,
    isCpuTech
      ? `- 附带移动端 CPU 帧预算（2.0 ms/帧）评估、多线程并行度说明与移植自检 Checklist 核对结果。`
      : `- 附带移植自检 Checklist 核对结果与移动端精度（float/half）说明。`,
  ].join('\n');
}
