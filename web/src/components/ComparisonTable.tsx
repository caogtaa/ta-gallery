import React from 'react';
import type { CatalogTechnique, CategoryMeta, MobileSuitability } from '@shared/types/technique';
import { useI18n, type UIKey } from '../i18n';
import { englishCatalog } from '../i18n/content';
import { techOrCoverShot } from '../utils/shots';

interface ComparisonTableProps {
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  selectedCompareIds: string[];
  onToggleCompare: (id: string) => void;
  onInspectSingle: (id: string) => void;
  onOpenGallery: () => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function CostSummary({ tech }: { tech: CatalogTechnique }) {
  const { t } = useI18n();
  const cpu = tech.cost_profile.cpu_profile;
  if (cpu) {
    const p500 = tech.static_analysis?.cpu_benchmark?.tiers.find((p) => p.agent_count === 500);
    return (
      <>
        <div className="text-ink">
          CPU {cpu.complexity_big_o}
          {p500 ? <span className="text-ink-3">{t('table.cpuAgents', { n: 500, ms: p500.avg_ms.toFixed(2) })}</span> : null}
        </div>
        <div className="text-ink-3">
          {t('table.gcFrame', { bytes: cpu.gc_alloc_per_frame_bytes, kb: cpu.memory_footprint_kb_at_500 })}
        </div>
      </>
    );
  }
  const mali = tech.static_analysis?.malioc;
  return (
    <>
      <div className="text-ink">
        +{tech.cost_profile.extra_passes} Pass · {tech.cost_profile.render_targets.length} RT
      </div>
      <div className="text-ink-3">
        {t('table.aluBandwidth', {
          alu: t(`cost.${tech.cost_profile.alu_level}` as UIKey),
          bw: t(`cost.${tech.cost_profile.bandwidth_level}` as UIKey),
        })}
        {mali ? ` · ${mali.longest_path_cycles.arithmetic}c/${mali.longest_path_cycles.texture}t` : ''}
      </div>
    </>
  );
}

function CpuScalePanel({ techs, onInspect }: { techs: CatalogTechnique[]; onInspect: (id: string) => void }) {
  const { t, tech: techText } = useI18n();
  if (techs.length === 0) return null;
  const first = techs[0].static_analysis?.cpu_benchmark;
  if (!first) return null;
  const tiers = first.tiers.map((p) => p.agent_count);
  const max = Math.max(2.6, ...techs.flatMap((t) => (t.static_analysis?.cpu_benchmark?.tiers ?? []).map((p) => p.avg_ms)));

  return (
    <section className="mt-16 border-t border-rule pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[9px] tracking-[0.2em] text-rust uppercase">{t('table.cpuPanelKicker')}</p>
          <h3 className="mt-2 font-display text-2xl font-bold text-ink">{t('table.cpuPanelTitle')}</h3>
        </div>
        <p className="max-w-[30rem] text-[12px] leading-[1.8] text-ink-2">{t('table.cpuPanelLede')}</p>
      </div>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="border-y border-rule font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">
              <th className="py-2 pr-4 font-normal">{t('table.algo')}</th>
              <th className="px-3 py-2 font-normal">{t('table.curve')}</th>
              {tiers.map((tier) => (
                <th key={tier} className="px-2 py-2 text-right font-normal">
                  {t('table.agentsHeader', { n: tier })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule/70">
            {techs.map((tech) => {
              const bench = tech.static_analysis?.cpu_benchmark;
              if (!bench) return null;
              const points = bench.tiers
                .map((p, i) => {
                  const x = (i / Math.max(1, bench.tiers.length - 1)) * 116;
                  const y = 30 - (Math.min(p.avg_ms, max) / max) * 26;
                  return `${x.toFixed(1)},${y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <tr key={tech.id} className="transition hover:bg-paper-2/60">
                  <td className="py-2.5 pr-4">
                    <button onClick={() => onInspect(tech.id)} className="text-left">
                      <span className="block text-[12.5px] font-medium text-ink">{techText(tech).title.split(' (')[0]}</span>
                      <span className="font-mono text-[9px] text-ink-3">
                        {tech.cost_profile.cpu_profile?.gc_alloc_per_frame_bytes ?? 0} B
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2.5">
                    <svg viewBox="0 0 120 34" className="h-8 w-[120px] overflow-visible">
                      <line x1="0" y1={30 - (2 / max) * 26} x2="120" y2={30 - (2 / max) * 26} stroke="#c9bfae" strokeDasharray="3 3" />
                      <polyline fill="none" stroke="#a8431f" strokeWidth="1.8" points={points} />
                      {bench.tiers.map((p, i) => (
                        <circle
                          key={p.agent_count}
                          cx={(i / Math.max(1, bench.tiers.length - 1)) * 116}
                          cy={30 - (Math.min(p.avg_ms, max) / max) * 26}
                          r="2"
                          fill="#a8431f"
                        />
                      ))}
                    </svg>
                  </td>
                  {bench.tiers.map((p) => (
                    <td
                      key={p.agent_count}
                      className={`px-2 py-2.5 text-right font-mono text-[11px] ${
                        p.avg_ms > 2 ? 'text-[#a8431f]' : p.avg_ms > 1 ? 'text-[#8a6a2a]' : 'text-[#4f7a52]'
                      }`}
                    >
                      {p.avg_ms.toFixed(2)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 font-mono text-[9px] tracking-[0.06em] text-ink-3">
        {t('table.benchFoot', {
          runner: first.runner,
          cpu: first.cpu_model,
          iterations: first.iterations_per_tier,
        })}
      </p>
    </section>
  );
}

export const ComparisonTable: React.FC<ComparisonTableProps> = ({
  categories,
  techniques,
  selectedCompareIds,
  onToggleCompare,
  onInspectSingle,
  onOpenGallery,
}) => {
  const { t, category: categoryText, tech: techText } = useI18n();
  const [category, setCategory] = React.useState('all');
  const [query, setQuery] = React.useState('');
  const [apiFilter, setApiFilter] = React.useState('all');
  const [mobileFilter, setMobileFilter] = React.useState('all');

  const mobileMeta = (suitability: MobileSuitability) => {
    if (suitability === 'recommended') return { label: t('dir.recommended'), dot: 'bg-[#4f7a52]' };
    if (suitability === 'conditional') return { label: t('dir.conditional'), dot: 'bg-[#b07a24]' };
    return { label: t('dir.avoid'), dot: 'bg-[#a8431f]' };
  };

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return techniques.filter((tech) => {
      if (category !== 'all' && tech.category !== category) return false;
      if (apiFilter === 'GLES2' && tech.backend.min_api !== 'GLES2') return false;
      if (apiFilter === 'GLES3' && !['GLES2', 'GLES3'].includes(tech.backend.min_api)) return false;
      if (
        apiFilter === 'NEXTGEN' &&
        !['GLES3.1_Compute', 'WebGPU_Vulkan_Metal', 'DX12_MeshShader'].includes(tech.backend.min_api)
      )
        return false;
      if (mobileFilter !== 'all' && tech.mobile.suitability !== mobileFilter) return false;
      if (q) {
        const english = englishCatalog.techniques[tech.id];
        const hay =
          `${tech.id} ${tech.title} ${tech.title_en} ${tech.summary} ${english?.summary ?? ''} ${tech.tags.join(' ')} ${tech.tradeoffs.gains} ${tech.tradeoffs.sacrifices} ${english?.gains ?? ''} ${english?.sacrifices ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [techniques, category, apiFilter, mobileFilter, query]);

  const cpuTechs = React.useMemo(() => filtered.filter((tech) => Boolean(tech.static_analysis?.cpu_benchmark)), [filtered]);

  const apiOptions: Array<[string, string]> = [
    ['all', t('dir.any')],
    ['GLES2', 'GLES 2.0'],
    ['GLES3', 'GLES 3.0'],
    ['NEXTGEN', t('dir.nextgen')],
  ];
  const mobileOptions: Array<[string, string]> = [
    ['all', t('dir.any')],
    ['recommended', t('dir.recommended')],
    ['conditional', t('dir.conditional')],
    ['avoid', t('dir.avoid')],
  ];

  return (
    <div className="mx-auto max-w-[1340px] px-5 py-12 pb-28 sm:px-8 lg:py-16 lg:pb-32">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">{t('table.kicker')}</p>
          <h1 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">{t('table.title')}</h1>
          <p className="mt-3 max-w-[40rem] text-[13px] leading-[1.8] text-ink-2">{t('table.lede')}</p>
        </div>
        <button onClick={onOpenGallery} className="group inline-flex items-center gap-2 text-[12.5px] text-ink-2 hover:text-rust">
          {t('table.back')}
          <span className="transition-transform group-hover:translate-x-0.5" aria-hidden>
            →
          </span>
        </button>
      </div>

      <div className="mt-8 border-y border-rule">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
          <button
            onClick={() => setCategory('all')}
            className={`py-1 text-[12.5px] transition ${category === 'all' ? 'font-medium text-rust' : 'text-ink-2 hover:text-ink'}`}
          >
            {t('dir.all')} <span className="ml-1 font-mono text-[9px] text-ink-3">{techniques.length}</span>
          </button>
          {categories.map((cat) => {
            const count = techniques.filter((tech) => tech.category === cat.id).length;
            return (
              <button
                key={cat.id}
                onClick={() => setCategory(cat.id)}
                className={`py-1 text-[12.5px] transition ${category === cat.id ? 'font-medium text-rust' : 'text-ink-2 hover:text-ink'}`}
              >
                {categoryText(cat).title} <span className="ml-1 font-mono text-[9px] text-ink-3">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-rule/70 py-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex items-center gap-1">
              <span className="mr-1 font-mono text-[9px] tracking-[0.1em] text-ink-3 uppercase">{t('dir.api')}</span>
              {apiOptions.map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => setApiFilter(value)}
                  className={`px-2 py-1 text-[11px] transition ${
                    apiFilter === value ? 'bg-ink text-paper' : 'text-ink-2 hover:bg-ink/5'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <span className="mr-1 font-mono text-[9px] tracking-[0.1em] text-ink-3 uppercase">{t('dir.mobile')}</span>
              {mobileOptions.map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => setMobileFilter(value)}
                  className={`px-2 py-1 text-[11px] transition ${
                    mobileFilter === value ? 'bg-ink text-paper' : 'text-ink-2 hover:bg-ink/5'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex min-w-[13rem] items-center gap-2 border-b border-ink/25 pb-1 focus-within:border-rust">
            <span className="font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">{t('dir.search')}</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('dir.searchPlaceholder')}
              className="w-full bg-transparent text-[12.5px] text-ink placeholder:text-ink-3/70 focus:outline-none"
            />
          </label>
        </div>
      </div>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[1080px] border-collapse text-left text-[12px]">
          <thead>
            <tr className="border-b border-ink/20 font-mono text-[9px] tracking-[0.14em] text-ink-3 uppercase">
              <th className="w-9 py-3 pr-2 text-center font-normal">{t('table.colPick')}</th>
              <th className="py-3 pr-4 font-normal">{t('table.colTech')}</th>
              <th className="w-32 py-3 pr-4 font-normal">{t('table.colBackend')}</th>
              <th className="w-52 py-3 pr-4 font-normal">{t('table.colCost')}</th>
              <th className="py-3 pr-4 font-normal">{t('table.colTradeoffs')}</th>
              <th className="w-20 py-3 text-right font-normal">{t('table.colOpen')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule/70">
            {filtered.map((tech, i) => {
              const mobile = mobileMeta(tech.mobile.suitability);
              const checked = selectedCompareIds.includes(tech.id);
              const text = techText(tech);
              return (
                <tr
                  key={tech.id}
                  onClick={() => onInspectSingle(tech.id)}
                  className={`group cursor-pointer align-top transition hover:bg-paper-2/60 ${checked ? 'bg-rust-soft/45' : ''}`}
                >
                  <td className="py-4 pr-2 text-center">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleCompare(tech.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={t('table.ariaCheck', { title: text.title })}
                      className="h-3.5 w-3.5 accent-[#a8431f]"
                    />
                  </td>
                  <td className="py-4 pr-4">
                    <div className="flex items-start gap-3">
                      <img src={techOrCoverShot(tech)} alt="" loading="lazy" className="h-10 w-16 shrink-0 object-cover" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-[13px] font-medium text-ink group-hover:text-rust">{text.title}</span>
                          {tech.demo.mode === 'external-only' && (
                            <span className="font-mono text-[8.5px] tracking-[0.1em] text-ink-3 uppercase">
                              {t('card.engineOnly')}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[9px] text-ink-3">
                          #{pad2(i + 1)} · {tech.id}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-4 pr-4">
                    <span className="border border-rule px-1.5 py-0.5 font-mono text-[9px] text-ink-2">{tech.backend.min_api}</span>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-ink-3">
                      <span className={`h-1.5 w-1.5 rounded-full ${mobile.dot}`} />
                      {mobile.label}
                    </div>
                  </td>
                  <td className="py-4 pr-4 font-mono text-[10px] leading-relaxed">
                    <CostSummary tech={tech} />
                  </td>
                  <td className="py-4 pr-4">
                    <p className="text-[11.5px] leading-relaxed text-[#3f5f43]">
                      <span className="mr-1 font-mono text-[8.5px] tracking-[0.1em] text-ink-3 uppercase">{t('table.gains')}</span>
                      {text.gains}
                    </p>
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#8a4a37]">
                      <span className="mr-1 font-mono text-[8.5px] tracking-[0.1em] text-ink-3 uppercase">{t('table.cost')}</span>
                      {text.sacrifices}
                    </p>
                  </td>
                  <td className="py-4 text-right">
                    <span className="font-mono text-[11px] text-ink-3 transition group-hover:text-rust" aria-hidden>
                      →
                    </span>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="py-12 text-center font-mono text-[12px] text-ink-3">
                  {t('table.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <CpuScalePanel techs={cpuTechs} onInspect={onInspectSingle} />
    </div>
  );
};
