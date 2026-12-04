import React from 'react';
import { Activity, ArrowRightLeft, Cpu, Eye, ExternalLink, Filter, Search, ShieldAlert, Sparkles } from 'lucide-react';
import type { CatalogTechnique, CategoryMeta, MinApi, MobileSuitability } from '@shared/types/technique';
import { getApiBadgeClass, getCostLevelMeta, getMobileBadgeMeta } from '../utils/badges';

interface ComparisonMatrixProps {
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  selectedCompareIds: string[];
  onToggleCompare: (id: string) => void;
  onInspectSingle: (id: string) => void;
  onLaunchCompare: (leftId: string, rightId: string) => void;
}

function CostBars({ level }: { level: CatalogTechnique['cost_profile']['alu_level'] }) {
  const meta = getCostLevelMeta(level);
  return (
    <div className="flex items-center gap-1.5" title={meta.label}>
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className={`h-2.5 w-1.5 rounded-[2px] ${i <= meta.bars ? meta.color : 'bg-slate-800'}`}
          />
        ))}
      </div>
      <span className="text-[11px] text-slate-400">{meta.label}</span>
    </div>
  );
}

const CATEGORY_QUICK_COMPARES: Record<string, Array<{ label: string; leftId: string; rightId: string; accent: 'cyan' | 'indigo' }>> = {
  shadows: [
    { label: '经典对比：Planar vs PCF', leftId: 'shadows/planar-shadow', rightId: 'shadows/pcf-shadow', accent: 'cyan' },
    { label: '软阴影对比：PCF vs PCSS', leftId: 'shadows/pcf-shadow', rightId: 'shadows/pcss-shadow', accent: 'indigo' },
  ],
  fog: [
    { label: '分层对比：Distance vs Height', leftId: 'fog/distance-exp-fog', rightId: 'fog/analytical-height-fog', accent: 'cyan' },
    { label: '体积光对比：Raymarched vs Froxel', leftId: 'fog/raymarched-volumetric-fog', rightId: 'fog/froxel-volumetric-fog', accent: 'indigo' },
  ],
  npr: [
    { label: '描边对比：Inverted Hull vs 屏幕空间', leftId: 'npr/inverted-hull-outline', rightId: 'npr/screen-space-outline', accent: 'cyan' },
    { label: '抖动与网点：手绘排线网点 vs 表面稳定分形抖动', leftId: 'npr/hatching-halftone', rightId: 'npr/surface-stable-fractal-dither', accent: 'indigo' },
    { label: '角色与油画：Anime NPR vs Kuwahara', leftId: 'npr/anime-character-npr', rightId: 'npr/kuwahara-painterly', accent: 'cyan' },
    { label: '光照对比：MatCap vs Cel Ramp', leftId: 'npr/matcap-stylized', rightId: 'npr/cel-toon-ramp', accent: 'indigo' },
  ],
  'post-processing': [
    { label: 'HDR 与辉光：Tonemap vs Dual Kawase Bloom', leftId: 'post-processing/tonemapping-lut', rightId: 'post-processing/dual-kawase-bloom', accent: 'cyan' },
    { label: '空间细节：SSAO/GTAO vs Bokeh 景深', leftId: 'post-processing/ssao-gtao', rightId: 'post-processing/bokeh-dof', accent: 'indigo' },
    { label: '锯齿对比：Tonemap(无AA) vs FXAA 3.11', leftId: 'post-processing/tonemapping-lut', rightId: 'post-processing/fxaa-smaa-aa', accent: 'cyan' },
  ],
  terrain: [
    { label: '石缝对比：线性 Splat vs 高度混合', leftId: 'terrain/linear-splatmap', rightId: 'terrain/height-blend-terrain', accent: 'cyan' },
    { label: '悬崖对比：高度混合 vs 三平面 Triplanar', leftId: 'terrain/height-blend-terrain', rightId: 'terrain/triplanar-cliff-terrain', accent: 'indigo' },
    { label: '反平铺对比：线性 Splat vs Hex 随机', leftId: 'terrain/linear-splatmap', rightId: 'terrain/stochastic-antitiling', accent: 'cyan' },
    { label: '几何 LOD：高度混合 vs GPU CDLOD', leftId: 'terrain/height-blend-terrain', rightId: 'terrain/gpu-clipmap-cdlod', accent: 'indigo' },
  ],
  foliage: [
    { label: '草海对决：Alpha-Card vs 零 Discard 几何草叶', leftId: 'foliage/alpha-card-grass', rightId: 'foliage/instanced-blade-grass', accent: 'cyan' },
    { label: '互动压草：几何草海 vs 持久化 Trail RT 压痕', leftId: 'foliage/instanced-blade-grass', rightId: 'foliage/interactive-trampling-wind', accent: 'indigo' },
    { label: '森林缩放：法线迁移英雄树 vs 八面体 Impostor', leftId: 'foliage/stylized-tree-foliage', rightId: 'foliage/foliage-lod-impostor', accent: 'cyan' },
  ],
  navigation: [
    { label: '寻路对决：Grid A*/JPS vs NavMesh 漏斗', leftId: 'navigation/grid-astar-jps', rightId: 'navigation/navmesh-funnel', accent: 'cyan' },
    { label: '百人集群：Grid A* vs Flow Field 流场', leftId: 'navigation/grid-astar-jps', rightId: 'navigation/flow-field-crowd', accent: 'indigo' },
    { label: '避障对决：Context Steering vs ORCA (RVO2)', leftId: 'navigation/context-steering-boids', rightId: 'navigation/orca-rvo2-avoidance', accent: 'cyan' },
    { label: '全栈对照：Flow Field 流场 vs ORCA 避障', leftId: 'navigation/flow-field-crowd', rightId: 'navigation/orca-rvo2-avoidance', accent: 'indigo' },
  ],
  water: [
    { label: '带宽取舍：零 RT 双法线 vs 深度折射焦散', leftId: 'water/mobile-fresnel-water', rightId: 'water/depth-refraction-caustics', accent: 'cyan' },
    { label: '写实跃升：深度折射 vs Gerstner 平面反射', leftId: 'water/depth-refraction-caustics', rightId: 'water/gerstner-planar-ocean', accent: 'indigo' },
    { label: '交互流体：浅水波 PDE 涟漪 vs 欧拉 Navier-Stokes', leftId: 'water/shallow-water-ripples', rightId: 'water/eulerian-navier-stokes', accent: 'cyan' },
    { label: '动态水面：Gerstner 物理海浪 vs 浅水波涟漪', leftId: 'water/gerstner-planar-ocean', rightId: 'water/shallow-water-ripples', accent: 'indigo' },
  ],
  'gi-reflections': [
    { label: '反射跃升：盒投影 CubeMap vs Split-Sum 多散射 IBL', leftId: 'gi-reflections/box-projected-cubemap', rightId: 'gi-reflections/specular-ibl-splitsum', accent: 'cyan' },
    { label: '动静反射：盒投影 CubeMap vs Hi-Z 屏幕空间反射', leftId: 'gi-reflections/box-projected-cubemap', rightId: 'gi-reflections/screen-space-reflections', accent: 'indigo' },
    { label: '间接漫反射：L2 球谐探针 vs 半分辨率 SSGI 溢色', leftId: 'gi-reflections/spherical-harmonics-gi', rightId: 'gi-reflections/screen-space-gi', accent: 'cyan' },
    { label: '屏幕空间双雄：Hi-Z SSR vs Half-Res SSGI', leftId: 'gi-reflections/screen-space-reflections', rightId: 'gi-reflections/screen-space-gi', accent: 'indigo' },
  ],
  'sky-clouds': [
    { label: '大气跃升：艺术梯度天空 vs 物理 Rayleigh/Mie 散射', leftId: 'sky-clouds/procedural-gradient-sky', rightId: 'sky-clouds/rayleigh-mie-sky', accent: 'cyan' },
    { label: '多散射对决：单散射 Rayleigh/Mie vs Hillaire 2020 LUT', leftId: 'sky-clouds/rayleigh-mie-sky', rightId: 'sky-clouds/hillaire-atmosphere-lut', accent: 'indigo' },
    { label: '云海对决：移动端曲壳视差云 vs 3D 体积云光线步进', leftId: 'sky-clouds/billboard-parallax-clouds', rightId: 'sky-clouds/volumetric-raymarched-clouds', accent: 'cyan' },
    { label: '大气与云海：Hillaire 物理大气 vs 3D 体积云光线步进', leftId: 'sky-clouds/hillaire-atmosphere-lut', rightId: 'sky-clouds/volumetric-raymarched-clouds', accent: 'indigo' },
  ],
};

const CPU_SERIES_COLORS = ['#f43f5e', '#22d3ee', '#34d399', '#f59e0b', '#a78bfa'];

function formatMtLabel(mt: 'embarrassingly_parallel' | 'stage_parallel' | 'mostly_serial'): string {
  if (mt === 'embarrassingly_parallel') return '全核无锁并行';
  if (mt === 'stage_parallel') return '分阶段并行';
  return '偏串行';
}

function CpuBenchmarkComparisonPanel({
  benchedTechs,
  onInspectSingle,
}: {
  benchedTechs: CatalogTechnique[];
  onInspectSingle: (id: string) => void;
}) {
  const [metricMode, setMetricMode] = React.useState<'avg_ms' | 'p95_ms'>('avg_ms');

  const firstBench = benchedTechs[0]?.static_analysis?.cpu_benchmark;
  if (!firstBench || benchedTechs.length === 0) return null;

  const tiers = firstBench.tiers.map((t) => t.agent_count);
  const maxVal = Math.max(
    2.5,
    ...benchedTechs.flatMap((tech) =>
      (tech.static_analysis?.cpu_benchmark?.tiers ?? []).map((p) => (metricMode === 'avg_ms' ? p.avg_ms : p.p95_ms))
    )
  );
  const yCeiling = Math.ceil(maxVal * 1.12);

  // SVG chart coordinates
  const svgW = 520;
  const svgH = 235;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const xForIdx = (idx: number) => padL + (idx / Math.max(1, tiers.length - 1)) * plotW;
  const yForMs = (ms: number) => padT + plotH - (Math.min(ms, yCeiling) / yCeiling) * plotH;
  const budgetY = yForMs(2.0);
  const yTicks = [0, yCeiling * 0.25, yCeiling * 0.5, yCeiling * 0.75, yCeiling];

  return (
    <section className="rounded-xl border border-emerald-500/25 bg-gradient-to-br from-[#0f1722] via-[#0e141f] to-[#0b1019] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <Activity className="h-4 w-4" />
            <span>CPU 规模扩展性基准测试与横向对比（50 → 1,000 智能体）</span>
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">
            基准环境：{firstBench.runner} · {firstBench.cpu_model} · {firstBench.iterations_per_tier} ticks/档（热路径 0 B GC）
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-800 bg-[#0b0e14] p-0.5 text-[11px]">
          <button
            onClick={() => setMetricMode('avg_ms')}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              metricMode === 'avg_ms' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            均值 (avg ms)
          </button>
          <button
            onClick={() => setMetricMode('p95_ms')}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              metricMode === 'p95_ms' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            长尾抖动 (P95 ms)
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[520px_1fr]">
        {/* Left: SVG Scaling Curve Chart */}
        <div className="rounded-lg border border-slate-800/90 bg-[#0a0e15] p-3">
          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-auto w-full overflow-visible">
            {/* Horizontal grid lines */}
            {yTicks.map((tick, i) => {
              const y = yForMs(tick);
              return (
                <g key={i}>
                  <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#1e293b" strokeWidth={1} />
                  <text x={padL - 6} y={y + 3.5} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
                    {tick.toFixed(1)}
                  </text>
                </g>
              );
            })}

            {/* 2.0 ms Mobile AI Frame Budget Line */}
            <line
              x1={padL}
              y1={budgetY}
              x2={svgW - padR}
              y2={budgetY}
              stroke="#fb7185"
              strokeWidth={1.3}
              strokeDasharray="5 4"
            />
            <text x={svgW - padR - 4} y={budgetY - 5} textAnchor="end" className="fill-rose-400 font-mono text-[9.5px]">
              2.0 ms 移动端 AI 预算红线
            </text>

            {/* X-axis Tier Labels */}
            {tiers.map((cnt, idx) => {
              const x = xForIdx(idx);
              return (
                <g key={cnt}>
                  <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#172033" strokeWidth={1} />
                  <text x={x} y={svgH - 10} textAnchor="middle" className="fill-slate-400 font-mono text-[10px]">
                    {cnt} 人
                  </text>
                </g>
              );
            })}

            {/* Algorithm Scaling Curves */}
            {benchedTechs.map((tech, sIdx) => {
              const pts = tech.static_analysis?.cpu_benchmark?.tiers ?? [];
              const color = CPU_SERIES_COLORS[sIdx % CPU_SERIES_COLORS.length];
              const poly = pts
                .map((p, idx) => `${xForIdx(idx).toFixed(1)},${yForMs(metricMode === 'avg_ms' ? p.avg_ms : p.p95_ms).toFixed(1)}`)
                .join(' ');
              return (
                <g key={tech.id}>
                  <polyline fill="none" stroke={color} strokeWidth={2.2} points={poly} />
                  {pts.map((p, idx) => {
                    const val = metricMode === 'avg_ms' ? p.avg_ms : p.p95_ms;
                    return (
                      <circle
                        key={p.agent_count}
                        cx={xForIdx(idx)}
                        cy={yForMs(val)}
                        r={3.5}
                        fill={color}
                        stroke="#0a0e15"
                        strokeWidth={1.2}
                      >
                        <title>{`${tech.title} @ ${p.agent_count}人: ${val.toFixed(3)} ms`}</title>
                      </circle>
                    );
                  })}
                </g>
              );
            })}
          </svg>

          {/* Compact Series Legend */}
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
            {benchedTechs.map((tech, sIdx) => (
              <button
                key={tech.id}
                onClick={() => onInspectSingle(tech.id)}
                className="inline-flex items-center gap-1.5 text-slate-300 transition hover:text-cyan-300"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: CPU_SERIES_COLORS[sIdx % CPU_SERIES_COLORS.length] }}
                />
                <span className="truncate max-w-[140px]">{tech.title.split(' (')[0]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Right: Structured CPU Benchmark Scaling Matrix */}
        <div className="flex flex-col justify-between gap-2 overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0a0e15] p-3">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] text-slate-400">
                <th className="py-1.5 pr-2 font-sans">算法方案</th>
                {tiers.map((cnt) => (
                  <th key={cnt} className="px-2 py-1.5 text-right">
                    {cnt}人
                  </th>
                ))}
                <th className="px-2 py-1.5 text-right">μs/人@500</th>
                <th className="px-2 py-1.5 text-center font-sans">GC / 并行度</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {benchedTechs.map((tech, sIdx) => {
                const pts = tech.static_analysis?.cpu_benchmark?.tiers ?? [];
                const cpuProf = tech.cost_profile.cpu_profile;
                const p500 = pts.find((p) => p.agent_count === 500) ?? pts[pts.length - 1];
                const color = CPU_SERIES_COLORS[sIdx % CPU_SERIES_COLORS.length];

                return (
                  <tr
                    key={tech.id}
                    onClick={() => onInspectSingle(tech.id)}
                    className="cursor-pointer transition hover:bg-slate-800/40"
                  >
                    <td className="py-2 pr-2 font-sans text-xs font-medium text-slate-100">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                        <span>{tech.title.split(' (')[0]}</span>
                      </span>
                    </td>
                    {pts.map((p) => {
                      const val = metricMode === 'avg_ms' ? p.avg_ms : p.p95_ms;
                      const cls =
                        val <= 0.6
                          ? 'text-emerald-300'
                          : val <= 2.0
                            ? 'text-cyan-300'
                            : val <= 5.0
                              ? 'text-amber-300'
                              : 'text-rose-400 font-semibold';
                      return (
                        <td key={p.agent_count} className={`px-2 py-2 text-right ${cls}`}>
                          {val.toFixed(2)}ms
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-right text-slate-300">{p500?.us_per_agent.toFixed(2)}</td>
                    <td className="px-2 py-2 text-center font-sans text-[10px]">
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-300">
                        {cpuProf?.gc_alloc_per_frame_bytes ?? 0}B
                      </span>
                      {cpuProf && (
                        <span className="ml-1 text-slate-400">{formatMtLabel(cpuProf.multithreading_friendly)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="rounded-md border border-slate-800/80 bg-[#0d131f] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-400">
            <strong className="text-emerald-300">实测结论：</strong>
            {firstBench.mobile_budget_note} 同等 10% 分帧重规划下，<strong>NavMesh+漏斗</strong> 比 64² 网格 A* 快约 <strong>35×</strong>；全员每帧更新下，<strong>Flow Field</strong> 500 人仅 <strong>0.23 ms</strong>，而 <strong>Context Steering / ORCA</strong> 500 人约 <strong>1.0–1.1 ms</strong>（且可无锁并入多核 Burst）。
          </div>
        </div>
      </div>
    </section>
  );
}

export const ComparisonMatrix: React.FC<ComparisonMatrixProps> = ({
  categories,
  techniques,
  selectedCompareIds,
  onToggleCompare,
  onInspectSingle,
  onLaunchCompare,
}) => {
  const [categoryFilter, setCategoryFilter] = React.useState<string>(categories[0]?.id ?? 'all');
  const [apiFilter, setApiFilter] = React.useState<string>('all');
  const [mobileFilter, setMobileFilter] = React.useState<string>('all');
  const [searchQuery, setSearchQuery] = React.useState('');

  const filtered = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return techniques.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (apiFilter !== 'all') {
        if (apiFilter === 'GLES2' && t.backend.min_api !== 'GLES2') return false;
        if (apiFilter === 'GLES3' && !['GLES2', 'GLES3'].includes(t.backend.min_api)) return false;
        if (apiFilter === 'NEXTGEN' && !['GLES3.1_Compute', 'WebGPU_Vulkan_Metal', 'DX12_MeshShader'].includes(t.backend.min_api))
          return false;
      }
      if (mobileFilter !== 'all' && t.mobile.suitability !== (mobileFilter as MobileSuitability)) return false;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.title_en} ${t.summary} ${t.tags.join(' ')} ${t.tradeoffs.gains} ${t.tradeoffs.sacrifices}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [techniques, categoryFilter, apiFilter, mobileFilter, searchQuery]);

  const activeCategory = categories.find((c) => c.id === (categoryFilter === 'all' ? categories[0]?.id : categoryFilter));
  const quickCompares = activeCategory ? (CATEGORY_QUICK_COMPARES[activeCategory.id] ?? []) : [];
  const cpuBenchedTechs = React.useMemo(
    () => filtered.filter((t) => Boolean(t.static_analysis?.cpu_benchmark)),
    [filtered]
  );

  return (
    <div className="mx-auto max-w-[1480px] space-y-5 px-5 py-6">
      {/* Top Category Switcher Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {categories.map((cat) => {
            const count = techniques.filter((t) => t.category === cat.id).length;
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setCategoryFilter(cat.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200 shadow-sm shadow-cyan-500/10'
                    : 'border-slate-800 bg-[#10141e] text-slate-400 hover:border-slate-700 hover:text-slate-100'
                }`}
              >
                <span>{cat.title}</span>
                <span className="font-mono text-[10px] opacity-75">{cat.title_en}</span>
                <span className="rounded-md bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px]">{count}</span>
              </button>
            );
          })}
          <button
            onClick={() => setCategoryFilter('all')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              categoryFilter === 'all'
                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-800 bg-[#10141e] text-slate-400 hover:border-slate-700 hover:text-slate-100'
            }`}
          >
            <span>全部技术面</span>
            <span className="rounded-md bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px]">{techniques.length}</span>
          </button>
        </div>
      </div>

      {/* Category Hero & Quick Decision Guide */}
      {activeCategory && (
        <section className="rounded-xl border border-slate-800/90 bg-gradient-to-br from-[#121723] via-[#101520] to-[#0d111a] p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-3xl space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-cyan-400">
                <Sparkles className="h-3.5 w-3.5" />
                <span>技术面决策基准 · {activeCategory.title_en}</span>
              </div>
              <h2 className="text-xl font-bold text-slate-50">{activeCategory.title}横向对比与选型矩阵</h2>
              <p className="text-sm leading-relaxed text-slate-400">{activeCategory.description}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              {quickCompares.map((qc) => (
                <button
                  key={qc.label}
                  onClick={() => onLaunchCompare(qc.leftId, qc.rightId)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    qc.accent === 'cyan'
                      ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
                      : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20'
                  }`}
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  {qc.label}
                </button>
              ))}
            </div>
          </div>

          {/* Decision Guide Cards */}
          <div className={`mt-4 grid gap-2.5 sm:grid-cols-2 ${activeCategory.decision_guide.length >= 6 ? 'lg:grid-cols-3' : 'lg:grid-cols-5'}`}>
            {activeCategory.decision_guide.map((item) => {
              const target = techniques.find((t) => t.id === item.recommended_id);
              return (
                <button
                  key={item.scenario}
                  onClick={() => target && onInspectSingle(target.id)}
                  className="group rounded-lg border border-slate-800 bg-[#0d111a]/80 p-3 text-left transition hover:border-cyan-500/40 hover:bg-[#131a28]"
                >
                  <div className="text-[11px] font-medium text-slate-400">{item.scenario}</div>
                  <div className="mt-1 flex items-center justify-between text-xs font-semibold text-cyan-300 group-hover:text-cyan-200">
                    <span>{target?.title ?? item.recommended_id}</span>
                    <Eye className="h-3 w-3 opacity-60 transition group-hover:opacity-100" />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{item.reason}</p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter Bar + Compare Action */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#10141e] p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
            <Filter className="h-3.5 w-3.5 text-cyan-400" />
            <span>筛选：</span>
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#0b0e14] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">全部技术面 ({categories.length})</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.title_en})
              </option>
            ))}
          </select>

          <select
            value={apiFilter}
            onChange={(e) => setApiFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#0b0e14] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">全部图形后端</option>
            <option value="GLES2">兼容 GLES 2.0 / WebGL1</option>
            <option value="GLES3">兼容 GLES 3.0 / WebGL2 及以下</option>
            <option value="NEXTGEN">仅现代管线 (Compute / WebGPU / DX12)</option>
          </select>

          <select
            value={mobileFilter}
            onChange={(e) => setMobileFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#0b0e14] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">全部移动端评级</option>
            <option value="recommended">移动端推荐</option>
            <option value="conditional">移动端谨慎</option>
            <option value="avoid">移动端不推荐</option>
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索技巧、标签、取舍..."
              className="w-52 rounded-lg border border-slate-700 bg-[#0b0e14] py-1.5 pr-3 pl-8 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-xs text-slate-400">
            已勾选对比：<strong className="text-cyan-300">{selectedCompareIds.length}/2</strong>
          </span>
          <button
            disabled={selectedCompareIds.length !== 2}
            onClick={() => {
              if (selectedCompareIds.length === 2) {
                onLaunchCompare(selectedCompareIds[0], selectedCompareIds[1]);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            同场景卷帘对比
          </button>
        </div>
      </section>

      {/* CPU Scaling Benchmark Comparison Panel (auto-shown for CPU-heavy domains like Navigation) */}
      {cpuBenchedTechs.length > 0 && (
        <CpuBenchmarkComparisonPanel benchedTechs={cpuBenchedTechs} onInspectSingle={onInspectSingle} />
      )}

      {/* Auto-generated Comparison Matrix Table */}
      <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f131d]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#141a27] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="w-10 px-3 py-3 text-center">对比</th>
                <th className="w-56 px-3 py-3">技巧方案 / 运行形态</th>
                <th className="w-40 px-3 py-3">后端门槛 & 移动端</th>
                <th className="w-56 px-3 py-3">成本账本 & GPU/CPU 基准</th>
                <th className="px-3 py-3">获得了什么 (Gains)</th>
                <th className="px-3 py-3">牺牲了什么 (Sacrifices)</th>
                <th className="w-28 px-3 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filtered.map((tech) => {
                const mobileBadge = getMobileBadgeMeta(tech.mobile.suitability);
                const apiClass = getApiBadgeClass(tech.backend.min_api as MinApi);
                const checked = selectedCompareIds.includes(tech.id);
                const mali = tech.static_analysis?.malioc;
                const cpuProf = tech.cost_profile.cpu_profile;
                const cpuBench = tech.static_analysis?.cpu_benchmark;
                const cpu500 = cpuBench?.tiers.find((p) => p.agent_count === 500);

                return (
                  <tr
                    key={tech.id}
                    className={`transition hover:bg-[#151c2b]/80 ${checked ? 'bg-cyan-500/[0.06]' : ''}`}
                  >
                    <td className="px-3 py-3.5 text-center align-top">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleCompare(tech.id)}
                        aria-label={`勾选对比 ${tech.title}`}
                        className="mt-1 h-4 w-4 cursor-pointer rounded border-slate-600 bg-slate-900 accent-cyan-400"
                      />
                    </td>

                    <td className="px-3 py-3.5 align-top">
                      <div className="font-semibold text-slate-100">{tech.title}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">{tech.id}</div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {tech.demo.mode === 'external-only' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-orange-500/35 bg-orange-500/10 px-1.5 py-0.5 text-[10px] font-medium text-orange-300">
                            <ExternalLink className="h-2.5 w-2.5" />
                            引擎外链方案
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                            WebGL2 实时预览
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="space-y-2 px-3 py-3.5 align-top">
                      <div className="flex flex-wrap gap-1.5">
                        <span className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${apiClass}`}>
                          {tech.backend.min_api}
                        </span>
                        <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${mobileBadge.className}`}>
                          {mobileBadge.label}
                        </span>
                      </div>
                      <div className="text-[11px] leading-snug text-slate-400">
                        依赖：{tech.backend.required_features.join(', ')}
                      </div>
                    </td>

                    <td className="space-y-1.5 px-3 py-3.5 align-top">
                      {cpuProf ? (
                        <>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">CPU 开销：</span>
                            <CostBars level={cpuProf.cpu_level} />
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">复杂度：</span>
                            <span className="font-mono text-[10px] text-cyan-200">{cpuProf.complexity_big_o}</span>
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">热路径 GC / 内存：</span>
                            <span className="font-mono text-[10px] text-emerald-300">
                              {cpuProf.gc_alloc_per_frame_bytes}B · {cpuProf.memory_footprint_kb_at_500}KB
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            并行度：{formatMtLabel(cpuProf.multithreading_friendly)}
                          </div>
                          {cpu500 && (
                            <div
                              className={`mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                cpu500.avg_ms > 2.0
                                  ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/35'
                                  : 'bg-emerald-500/12 text-emerald-300 ring-1 ring-emerald-500/30'
                              }`}
                            >
                              <Activity className="h-3 w-3 shrink-0" />
                              <span>
                                500人: {cpu500.avg_ms.toFixed(2)}ms · P95 {cpu500.p95_ms.toFixed(2)}ms ({cpu500.us_per_agent.toFixed(2)}μs/人)
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">额外 Pass / RT：</span>
                            <span className="font-mono text-slate-200">
                              +{tech.cost_profile.extra_passes} Pass · {tech.cost_profile.render_targets.length} RT
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">ALU：</span>
                            <CostBars level={tech.cost_profile.alu_level} />
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">带宽：</span>
                            <CostBars level={tech.cost_profile.bandwidth_level} />
                          </div>
                          <div className="text-[11px] text-slate-500">
                            采样：{tech.cost_profile.texture_taps_per_pixel}
                          </div>
                          {mali && (
                            <div className={`mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] ${mali.stack_spilling ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/35' : 'bg-slate-800/80 text-cyan-300'}`}>
                              <Cpu className="h-3 w-3 shrink-0" />
                              <span>
                                {mali.gpu}: ALU {mali.longest_path_cycles.arithmetic}c · Tex {mali.longest_path_cycles.texture}c · {mali.work_registers}r
                                {mali.stack_spilling ? ` · SPILL (${mali.longest_path_cycles.load_store}c LS)` : ''}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </td>

                    <td className="px-3 py-3.5 align-top leading-relaxed text-emerald-200/90">
                      {tech.tradeoffs.gains}
                    </td>

                    <td className="px-3 py-3.5 align-top leading-relaxed text-rose-200/85">
                      <div>{tech.tradeoffs.sacrifices}</div>
                      {tech.porting_hazards.length > 0 && (
                        <div className="mt-2 flex items-center gap-1 text-[10px] text-amber-300/80">
                          <ShieldAlert className="h-3 w-3 shrink-0" />
                          <span>{tech.porting_hazards.length} 项跨引擎移植陷阱已标注</span>
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3.5 text-right align-top">
                      <button
                        onClick={() => onInspectSingle(tech.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-100 transition hover:border-cyan-500/50 hover:bg-cyan-500/15 hover:text-cyan-200"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        进入实验室
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                    当前筛选条件下没有匹配的技巧条目。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
