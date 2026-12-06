import React from 'react';
import type { CatalogTechnique, CategoryMeta, MobileSuitability } from '@shared/types/technique';
import { CATEGORY_BLURB, CATEGORY_QUICK_COMPARES, CATEGORY_SHORT_EN, CURATED_COMPARES, type CuratedCompare } from '../utils/curation';
import { coverShot, techOrCoverShot, techShot } from '../utils/shots';

interface HomeGalleryProps {
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  selectedCompareIds: string[];
  onToggleCompare: (id: string) => void;
  onInspectSingle: (id: string) => void;
  onLaunchCompare: (leftId: string, rightId: string) => void;
  onOpenTable: () => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function techById(techniques: CatalogTechnique[], id: string): CatalogTechnique | undefined {
  return techniques.find((t) => t.id === id);
}

function mobileShort(suitability: MobileSuitability): string {
  return suitability === 'recommended' ? '移动端 OK' : suitability === 'conditional' ? '移动端谨慎' : '移动端吃力';
}

function metricLine(tech: CatalogTechnique): string {
  const cpu = tech.cost_profile.cpu_profile;
  if (cpu) {
    const p500 = tech.static_analysis?.cpu_benchmark?.tiers.find((p) => p.agent_count === 500);
    return p500
      ? `500 人 ${p500.avg_ms.toFixed(2)} ms · GC ${cpu.gc_alloc_per_frame_bytes} B`
      : `${cpu.complexity_big_o} · GC ${cpu.gc_alloc_per_frame_bytes} B`;
  }
  const mali = tech.static_analysis?.malioc;
  const base = `+${tech.cost_profile.extra_passes} Pass · ${tech.cost_profile.render_targets.length} RT`;
  return mali ? `${base} · ALU ${mali.longest_path_cycles.arithmetic}c` : base;
}

function Hero({
  techniques,
  onInspectSingle,
  onLaunchCompare,
}: {
  techniques: CatalogTechnique[];
  onInspectSingle: (id: string) => void;
  onLaunchCompare: (leftId: string, rightId: string) => void;
}) {
  const favourite = techById(techniques, 'sky-clouds/rayleigh-mie-sky');
  const second = techById(techniques, 'npr/anime-character-npr');
  const third = techById(techniques, 'water/gerstner-planar-ocean');
  const liveCount = techniques.filter((t) => t.demo.mode !== 'external-only').length;

  return (
    <section className="mx-auto max-w-[1340px] px-5 pt-9 pb-14 sm:px-8 lg:pt-14 lg:pb-20">
      <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-8">
        <div className="lg:col-span-6 lg:pt-5">
          <p className="flex items-center gap-3 font-mono text-[10px] tracking-[0.26em] text-rust uppercase">
            <span className="h-1.5 w-1.5 bg-rust" />
            技术美术 · 选型图鉴 / Vol.01
          </p>

          <h1 className="mt-7 font-display text-[clamp(2.55rem,5vw,4.5rem)] leading-[1.08] font-black tracking-[-0.02em] text-ink">
            同一个场景，
            <br />
            把渲染技巧
            <br />
            <span className="text-rust">摆在一起看。</span>
          </h1>

          <p className="mt-7 max-w-[33rem] text-[15px] leading-[1.85] text-ink-2">
            10 个技术面，61 个方案。它们共用同一套测试场、同一束光、同一个相机。
            <br />
            贵在哪里、省在哪里，不用读参数表，拖一下卷帘就知道了。
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <button
              onClick={() => document.getElementById('fields')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="inline-flex h-11 items-center gap-3 bg-ink px-5 text-[13px] font-medium text-paper transition hover:bg-rust"
            >
              从技术面开始逛
              <span aria-hidden>↓</span>
            </button>
            <button
              onClick={() => onLaunchCompare('shadows/planar-shadow', 'shadows/pcf-shadow')}
              className="group inline-flex h-11 items-center gap-2 border-b border-ink/30 text-[13px] font-medium text-ink transition hover:border-rust hover:text-rust"
            >
              先看阴影的两代做法
              <span className="transition-transform group-hover:translate-x-1" aria-hidden>
                →
              </span>
            </button>
          </div>

          <dl className="mt-10 flex flex-wrap items-center gap-x-7 gap-y-2 border-t border-rule pt-4 font-mono text-[10px] tracking-[0.12em] text-ink-3 uppercase">
            <div className="flex items-baseline gap-2">
              <dt>技术面</dt>
              <dd className="text-ink">10</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt>技巧</dt>
              <dd className="text-ink">61</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt>浏览器可跑</dt>
              <dd className="text-ink">{liveCount}</dd>
            </div>
          </dl>
        </div>

        <div className="relative min-h-[380px] sm:min-h-[460px] lg:col-span-6 lg:min-h-[540px]">
          {favourite && (
            <button
              onClick={() => onInspectSingle(favourite.id)}
              className="group absolute top-0 right-1.5 w-[86%] -rotate-[1.2deg] border border-rule bg-[#fbf8f1] p-2.5 text-left shadow-[0_26px_60px_-38px_rgba(26,24,21,0.7)] transition duration-500 hover:rotate-0 hover:shadow-[0_30px_70px_-35px_rgba(26,24,21,0.6)]"
            >
              <div className="relative overflow-hidden">
                <img
                  src={coverShot('sky-clouds')}
                  alt={favourite.title}
                  className="aspect-[16/10] w-full object-cover transition duration-700 group-hover:scale-[1.025]"
                />
                <span className="absolute top-2 left-2 bg-paper/92 px-2.5 py-1.5">
                  <span className="block font-mono text-[8.5px] tracking-[0.18em] text-ink-3 uppercase">
                    Plate 07 / Sky · 实时截帧
                  </span>
                  <span className="mt-0.5 block font-display text-[12.5px] leading-tight font-bold text-ink">
                    Rayleigh–Mie 大气
                  </span>
                </span>
              </div>
            </button>
          )}

          {second && (
            <button
              onClick={() => onInspectSingle(second.id)}
              className="group absolute bottom-3 left-0 z-10 w-[46%] rotate-[2.2deg] border border-rule bg-[#fbf8f1] p-2 text-left shadow-[0_20px_44px_-28px_rgba(26,24,21,0.7)] transition duration-500 hover:rotate-0"
            >
              <img
                src={techShot(second.id)}
                alt={second.title}
                className="aspect-[4/3] w-full object-cover transition duration-700 group-hover:scale-[1.03]"
              />
              <span className="block px-0.5 pt-2 font-mono text-[9px] tracking-[0.14em] text-ink-3 uppercase">
                Plate 05 / NPR
              </span>
              <span className="block px-0.5 font-display text-[12.5px] leading-tight font-bold text-ink">二次元角色增强</span>
            </button>
          )}

          {third && (
            <button
              onClick={() => onInspectSingle(third.id)}
              className="group absolute right-2 bottom-0 z-20 w-[38%] rotate-[-2deg] border border-rule bg-[#fbf8f1] p-2 text-left shadow-[0_18px_38px_-22px_rgba(26,24,21,0.75)] transition duration-500 hover:rotate-0"
            >
              <img
                src={techShot(third.id)}
                alt={third.title}
                className="aspect-square w-full object-cover transition duration-700 group-hover:scale-[1.03]"
              />
              <span className="block px-0.5 pt-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-3 uppercase">
                Plate 10 / Water
              </span>
              <span className="block px-0.5 font-display text-[12.5px] leading-tight font-bold text-ink">Gerstner 海浪</span>
            </button>
          )}

          <p className="absolute bottom-[-1.9rem] left-0 font-mono text-[9px] tracking-[0.16em] text-ink-3 uppercase">
            全部来自浏览器里的实时 Demo，不是概念图。
          </p>
        </div>
      </div>
    </section>
  );
}

function CategoryIndex({
  categories,
  techniques,
  onInspectSingle,
  onLaunchCompare,
  onJumpToCategory,
}: {
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  onInspectSingle: (id: string) => void;
  onLaunchCompare: (leftId: string, rightId: string) => void;
  onJumpToCategory: (categoryId: string) => void;
}) {
  const [activeId, setActiveId] = React.useState(categories[0]?.id ?? '');
  const active = categories.find((c) => c.id === activeId) ?? categories[0];
  const activeTechs = techniques.filter((t) => t.category === active?.id);
  const quick = CATEGORY_QUICK_COMPARES[active?.id ?? ''] ?? [];

  return (
    <section id="fields" className="scroll-mt-20 border-t border-rule bg-[#f7f3ea]">
      <div className="mx-auto max-w-[1340px] px-5 py-16 sm:px-8 lg:py-24">
        <div className="grid gap-10 lg:grid-cols-12 lg:gap-8">
          <div className="lg:col-span-4">
            <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">01 / Fields</p>
            <h2 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">
              从一个
              <br />
              技术面开始。
            </h2>
            <p className="mt-5 max-w-[19rem] text-sm leading-[1.9] text-ink-2">
              每一组都共用一套场景。先看整体风格，再挑两个方案并排比较，比读十页特性列表快。
            </p>
          </div>

          <div className="grid gap-8 lg:col-span-8 lg:grid-cols-[1.08fr_0.92fr]">
            <ul className="divide-y divide-rule border-y border-rule">
              {categories.map((cat, i) => {
                const count = techniques.filter((t) => t.category === cat.id).length;
                const isActive = cat.id === active?.id;
                return (
                  <li key={cat.id}>
                    <button
                      onClick={() => onJumpToCategory(cat.id)}
                      onMouseEnter={() => setActiveId(cat.id)}
                      onFocus={() => setActiveId(cat.id)}
                      className="group grid w-full grid-cols-[2rem_3.4rem_1fr_auto] items-center gap-3 py-2.5 text-left"
                    >
                      <span className={`font-mono text-[10px] ${isActive ? 'text-rust' : 'text-ink-3'}`}>{pad2(i + 1)}</span>
                      <span className="h-10 w-[3.4rem] overflow-hidden bg-ink/5">
                        <img
                          src={coverShot(cat.id)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover opacity-80 transition duration-500 group-hover:scale-110 group-hover:opacity-100"
                        />
                      </span>
                      <span className="min-w-0">
                        <span className={`block truncate font-display text-[17px] leading-tight transition ${isActive ? 'text-rust' : 'text-ink'}`}>
                          {cat.title}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[9px] tracking-[0.1em] text-ink-3 uppercase">
                          {CATEGORY_SHORT_EN[cat.id] ?? cat.title_en}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-ink-3">{count}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {active && (
              <div className="hidden self-start lg:sticky lg:top-24 lg:block">
                <div className="border border-rule bg-[#fbf8f1] p-2">
                  <img
                    key={active.id}
                    src={coverShot(active.id)}
                    alt={active.title}
                    className="animate-plate-in aspect-[16/11] w-full object-cover"
                  />
                  <div className="px-2 pt-4 pb-3">
                    <p className="font-mono text-[9px] tracking-[0.18em] text-ink-3 uppercase">{active.title_en}</p>
                    <h3 className="mt-1.5 font-display text-2xl font-bold text-ink">{active.title}</h3>
                    <p className="mt-2 text-[13px] leading-[1.8] text-ink-2">{CATEGORY_BLURB[active.id] ?? active.description}</p>

                    <div className="mt-4 space-y-1.5">
                      {quick.slice(0, 2).map((q) => (
                        <button
                          key={q.label}
                          onClick={() => onLaunchCompare(q.leftId, q.rightId)}
                          className="group flex w-full items-center justify-between gap-3 border-b border-rule/80 pb-1.5 text-left text-[12px] text-ink-2 transition hover:border-rust hover:text-rust"
                        >
                          <span>{q.label}</span>
                          <span className="font-mono text-[10px] opacity-60 transition group-hover:translate-x-0.5 group-hover:opacity-100" aria-hidden>
                            →
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <button
                        onClick={() => onJumpToCategory(active.id)}
                        className="text-[12px] font-medium text-rust hover:underline"
                      >
                        筛出这 {activeTechs.length} 个 →
                      </button>
                      <button
                        onClick={() => activeTechs[0] && onInspectSingle(activeTechs[0].id)}
                        className="text-[12px] text-ink-3 hover:text-ink"
                      >
                        先看一个
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function ComparePlate({
  compare,
  techniques,
  size,
  onLaunchCompare,
}: {
  compare: CuratedCompare;
  techniques: CatalogTechnique[];
  size: 'large' | 'small';
  onLaunchCompare: (leftId: string, rightId: string) => void;
}) {
  const left = techById(techniques, compare.leftId);
  const right = techById(techniques, compare.rightId);
  if (!left || !right) return null;

  return (
    <article className="group">
      <button
        onClick={() => onLaunchCompare(compare.leftId, compare.rightId)}
        className="relative block w-full overflow-hidden border border-rule bg-ink text-left"
      >
        <div className={`relative ${size === 'large' ? 'aspect-[16/8.4]' : 'aspect-[16/9]'}`}>
          <img src={techShot(left.id)} alt={left.title} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
          <img
            src={techShot(right.id)}
            alt={right.title}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition-[clip-path] duration-700 ease-out [clip-path:inset(0_0_0_50%)] group-hover:[clip-path:inset(0_0_0_58%)]"
          />
          <span className="absolute inset-y-0 left-1/2 w-px bg-paper/80 mix-blend-difference transition-[left] duration-700 group-hover:left-[58%]" />

          <span className="absolute top-3 left-3 bg-paper/92 px-2 py-1 font-mono text-[9px] tracking-[0.14em] text-ink uppercase backdrop-blur">
            A · {compare.leftLabel}
          </span>
          <span className="absolute top-3 right-3 bg-ink/75 px-2 py-1 font-mono text-[9px] tracking-[0.14em] text-paper uppercase backdrop-blur">
            B · {compare.rightLabel}
          </span>

          <span className="absolute right-3 bottom-3 flex items-center gap-2 bg-paper/92 px-2.5 py-1.5 font-mono text-[9px] tracking-[0.12em] text-ink uppercase opacity-0 transition group-hover:opacity-100">
            打开卷帘对比 <span aria-hidden>→</span>
          </span>
        </div>
      </button>

      <div className="mt-3 flex items-baseline justify-between gap-4">
        <div>
          <p className="font-mono text-[9px] tracking-[0.18em] text-rust uppercase">{compare.kicker}</p>
          <h3 className={`mt-1 font-display font-bold text-ink ${size === 'large' ? 'text-[26px]' : 'text-[19px]'}`}>
            {compare.title}
          </h3>
        </div>
        <span className="shrink-0 font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">拖一下 ↘</span>
      </div>
      <p className={`mt-2 leading-[1.8] text-ink-2 ${size === 'large' ? 'max-w-[38rem] text-[13.5px]' : 'text-[12.5px]'}`}>
        {compare.note}
      </p>
    </article>
  );
}

function CuratedComparisons({
  techniques,
  onLaunchCompare,
}: {
  techniques: CatalogTechnique[];
  onLaunchCompare: (leftId: string, rightId: string) => void;
}) {
  return (
    <section id="pairs" className="scroll-mt-20 border-t border-rule">
      <div className="mx-auto max-w-[1340px] px-5 py-16 sm:px-8 lg:py-24">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">02 / Pairs</p>
            <h2 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">
              三组值得亲手拖一下的对比
            </h2>
          </div>
          <p className="max-w-[22rem] text-[13px] leading-[1.8] text-ink-2">
            左右画面来自同一个相机。鼠标移上去，卷帘会自己往右偏一点；点开可以自己拖。
          </p>
        </div>

        <div className="mt-10 grid gap-x-7 gap-y-10 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <ComparePlate compare={CURATED_COMPARES[0]} techniques={techniques} size="large" onLaunchCompare={onLaunchCompare} />
          </div>
          <div className="grid gap-10 lg:col-span-4">
            {CURATED_COMPARES.slice(1).map((c) => (
              <ComparePlate key={c.id} compare={c} techniques={techniques} size="small" onLaunchCompare={onLaunchCompare} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function TechniqueCard({
  tech,
  index,
  selected,
  onToggleCompare,
  onInspectSingle,
}: {
  tech: CatalogTechnique;
  index: number;
  selected: 'A' | 'B' | null;
  onToggleCompare: (id: string) => void;
  onInspectSingle: (id: string) => void;
}) {
  const external = tech.demo.mode === 'external-only';

  return (
    <article className="group relative">
      <button onClick={() => onInspectSingle(tech.id)} className="block w-full text-left" aria-label={`查看 ${tech.title}`}>
        <div className="relative overflow-hidden border border-rule bg-ink/5">
          <img
            src={techOrCoverShot(tech)}
            alt={tech.title}
            loading="lazy"
            className={`aspect-[16/10] w-full object-cover transition duration-700 group-hover:scale-[1.03] ${
              external ? 'opacity-70 saturate-[0.35]' : ''
            }`}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#17140f]/60 via-transparent to-transparent opacity-0 transition duration-500 group-hover:opacity-100" />
          <span className="pointer-events-none absolute bottom-3 left-3 font-mono text-[9px] tracking-[0.16em] text-paper uppercase opacity-0 transition delay-75 duration-300 group-hover:opacity-100">
            {external ? '引擎专属方案 · 查看说明' : '打开实时 Demo'} <span aria-hidden>→</span>
          </span>
          {external && (
            <span className="absolute top-2 left-2 border border-paper/35 bg-ink/70 px-1.5 py-0.5 font-mono text-[8.5px] tracking-[0.14em] text-paper/90 uppercase">
              Engine only
            </span>
          )}
        </div>
      </button>

      <button
        onClick={() => onToggleCompare(tech.id)}
        aria-pressed={Boolean(selected)}
        aria-label={selected ? `取消对比 ${tech.title}` : `加入对比 ${tech.title}`}
        className={`absolute top-2 right-2 z-10 inline-flex h-7 items-center gap-1 border px-2 font-mono text-[9px] tracking-[0.1em] uppercase transition ${
          selected
            ? 'border-rust bg-rust text-paper'
            : 'border-ink/20 bg-paper/90 text-ink-2 backdrop-blur hover:border-rust hover:text-rust'
        }`}
      >
        {selected ? `${selected} 已选` : '＋ 对比'}
      </button>

      <div className="mt-3 flex items-center justify-between gap-3 font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">
        <span>#{pad2(index + 1)}</span>
        <span className="truncate">
          {tech.backend.min_api} / {mobileShort(tech.mobile.suitability)}
        </span>
      </div>

      <h3 className="mt-1.5 font-display text-[19px] leading-[1.35] font-bold text-ink transition group-hover:text-rust">
        {tech.title}
      </h3>
      <p className="mt-1 font-mono text-[9px] tracking-[0.08em] text-ink-3 uppercase">{tech.title_en}</p>
      <p className="mt-2 line-clamp-2 text-[12.5px] leading-[1.75] text-ink-2">{tech.summary}</p>
      <p className="mt-2.5 font-mono text-[9.5px] tracking-[0.04em] text-ink-3">{metricLine(tech)}</p>
    </article>
  );
}

function TechniqueDirectory({
  categories,
  techniques,
  selectedCompareIds,
  onToggleCompare,
  onInspectSingle,
  onOpenTable,
  category,
  onChangeCategory,
  sectionRef,
}: {
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  selectedCompareIds: string[];
  onToggleCompare: (id: string) => void;
  onInspectSingle: (id: string) => void;
  onOpenTable: () => void;
  category: string;
  onChangeCategory: (id: string) => void;
  sectionRef: React.RefObject<HTMLElement | null>;
}) {
  const [query, setQuery] = React.useState('');
  const [apiFilter, setApiFilter] = React.useState('all');
  const [mobileFilter, setMobileFilter] = React.useState('all');

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return techniques.filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (apiFilter !== 'all') {
        if (apiFilter === 'GLES2' && t.backend.min_api !== 'GLES2') return false;
        if (apiFilter === 'GLES3' && !['GLES2', 'GLES3'].includes(t.backend.min_api)) return false;
        if (
          apiFilter === 'NEXTGEN' &&
          !['GLES3.1_Compute', 'WebGPU_Vulkan_Metal', 'DX12_MeshShader'].includes(t.backend.min_api)
        )
          return false;
      }
      if (mobileFilter !== 'all' && t.mobile.suitability !== (mobileFilter as MobileSuitability)) return false;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.title_en} ${t.summary} ${t.tags.join(' ')} ${t.tradeoffs.gains} ${t.tradeoffs.sacrifices}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [techniques, category, apiFilter, mobileFilter, query]);

  const activeCategory = categories.find((c) => c.id === category);
  const gles2Count = techniques.filter((t) => t.backend.min_api === 'GLES2').length;
  const hasFilter = apiFilter !== 'all' || mobileFilter !== 'all';

  return (
    <section ref={sectionRef} id="directory" className="scroll-mt-20 border-t border-rule bg-[#f7f3ea]">
      <div className="mx-auto max-w-[1340px] px-5 py-16 sm:px-8 lg:py-24">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">03 / Index</p>
            <h2 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">
              {activeCategory ? activeCategory.title : '全部技巧'}
              <span className="ml-3 align-middle font-mono text-[12px] font-normal tracking-[0.1em] text-ink-3">
                {filtered.length} 个
              </span>
            </h2>
          </div>
          <button onClick={onOpenTable} className="group inline-flex items-center gap-2 text-[12.5px] text-ink-2 hover:text-rust">
            更喜欢看表？打开完整对比表
            <span className="transition-transform group-hover:translate-x-0.5" aria-hidden>
              →
            </span>
          </button>
        </div>

        <div className="mt-8 border-y border-rule">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
            <button
              onClick={() => onChangeCategory('all')}
              className={`py-1 text-[12.5px] transition ${category === 'all' ? 'font-medium text-rust' : 'text-ink-2 hover:text-ink'}`}
            >
              全部 <span className="ml-1 font-mono text-[9px] text-ink-3">{techniques.length}</span>
            </button>
            {categories.map((cat) => {
              const count = techniques.filter((t) => t.category === cat.id).length;
              return (
                <button
                  key={cat.id}
                  onClick={() => onChangeCategory(cat.id)}
                  className={`py-1 text-[12.5px] transition ${category === cat.id ? 'font-medium text-rust' : 'text-ink-2 hover:text-ink'}`}
                >
                  {cat.title} <span className="ml-1 font-mono text-[9px] text-ink-3">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-rule/70 py-3">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 font-mono text-[10px] tracking-[0.14em] text-ink-2 uppercase select-none hover:text-rust">
                <span className="inline-block transition group-open:rotate-90" aria-hidden>
                  +
                </span>
                按后端 / 移动端筛选
                {hasFilter && <span className="h-1.5 w-1.5 bg-rust" />}
              </summary>
              <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 pb-1">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 font-mono text-[9px] text-ink-3 uppercase">API</span>
                  {[
                    ['all', '不限'],
                    ['GLES2', 'GLES 2.0'],
                    ['GLES3', 'GLES 3.0'],
                    ['NEXTGEN', '现代管线'],
                  ].map(([value, label]) => (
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
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 font-mono text-[9px] text-ink-3 uppercase">移动端</span>
                  {[
                    ['all', '不限'],
                    ['recommended', '推荐'],
                    ['conditional', '谨慎'],
                    ['avoid', '吃力'],
                  ].map(([value, label]) => (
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
                <span className="font-mono text-[9px] text-ink-3">其中 {gles2Count} 个兼容 GLES 2.0</span>
              </div>
            </details>

            <label className="flex min-w-[13rem] items-center gap-2 border-b border-ink/25 pb-1 focus-within:border-rust">
              <span className="font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">Search</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="技巧、标签、取舍…"
                className="w-full bg-transparent text-[12.5px] text-ink placeholder:text-ink-3/70 focus:outline-none"
              />
            </label>
          </div>
        </div>

        <div className="mt-10 grid gap-x-7 gap-y-11 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((tech, i) => {
            const selectedIndex = selectedCompareIds.indexOf(tech.id);
            const selected = selectedIndex === 0 ? 'A' : selectedIndex === 1 ? 'B' : null;
            return (
              <TechniqueCard
                key={tech.id}
                tech={tech}
                index={i}
                selected={selected}
                onToggleCompare={onToggleCompare}
                onInspectSingle={onInspectSingle}
              />
            );
          })}
        </div>

        {filtered.length === 0 && (
          <p className="mt-12 border-t border-rule pt-8 font-mono text-[12px] text-ink-3">
            没有匹配项。试试清空搜索，或换一个技术面。
          </p>
        )}
      </div>
    </section>
  );
}

export const HomeGallery: React.FC<HomeGalleryProps> = ({
  categories,
  techniques,
  selectedCompareIds,
  onToggleCompare,
  onInspectSingle,
  onLaunchCompare,
  onOpenTable,
}) => {
  const [dirCategory, setDirCategory] = React.useState<string>('all');
  const directoryRef = React.useRef<HTMLElement | null>(null);

  const jumpToCategory = (categoryId: string) => {
    setDirCategory(categoryId);
    requestAnimationFrame(() => {
      directoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="pb-24">
      <Hero techniques={techniques} onInspectSingle={onInspectSingle} onLaunchCompare={onLaunchCompare} />
      <CategoryIndex
        categories={categories}
        techniques={techniques}
        onInspectSingle={onInspectSingle}
        onLaunchCompare={onLaunchCompare}
        onJumpToCategory={jumpToCategory}
      />
      <CuratedComparisons techniques={techniques} onLaunchCompare={onLaunchCompare} />
      <TechniqueDirectory
        categories={categories}
        techniques={techniques}
        selectedCompareIds={selectedCompareIds}
        onToggleCompare={onToggleCompare}
        onInspectSingle={onInspectSingle}
        onOpenTable={onOpenTable}
        category={dirCategory}
        onChangeCategory={setDirCategory}
        sectionRef={directoryRef}
      />    </div>
  );
};
