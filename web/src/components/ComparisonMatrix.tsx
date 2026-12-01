import React from 'react';
import { ArrowRightLeft, Cpu, Eye, ExternalLink, Filter, Search, ShieldAlert, Sparkles } from 'lucide-react';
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
    { label: '角色与油画：Anime NPR vs Kuwahara', leftId: 'npr/anime-character-npr', rightId: 'npr/kuwahara-painterly', accent: 'indigo' },
    { label: '光照对比：MatCap vs Cel Ramp', leftId: 'npr/matcap-stylized', rightId: 'npr/cel-toon-ramp', accent: 'cyan' },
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
};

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
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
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

      {/* Auto-generated Comparison Matrix Table */}
      <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f131d]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#141a27] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="w-10 px-3 py-3 text-center">对比</th>
                <th className="w-56 px-3 py-3">技巧方案 / 运行形态</th>
                <th className="w-40 px-3 py-3">后端门槛 & 移动端</th>
                <th className="w-52 px-3 py-3">成本账本 & Mali-G78</th>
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
