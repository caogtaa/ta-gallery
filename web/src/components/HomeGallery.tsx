import React from 'react';
import type { CatalogTechnique, CategoryMeta, MobileSuitability } from '@shared/types/technique';
import { useI18n } from '../i18n';
import { GallerySearch } from './GallerySearch';
import { englishCatalog } from '../i18n/content';
import {
  CATEGORY_BLURB,
  CATEGORY_BLURB_EN,
  CATEGORY_QUICK_COMPARES,
  CATEGORY_SHORT_EN,
  CURATED_COMPARES,
  localizedCompare,
  localizedQuickCompareLabel,
  type CuratedCompare,
} from '../utils/curation';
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

function Hero({
  techniques,
  onInspectSingle,
  onJumpToCategory,
  onLaunchCompare,
}: {
  techniques: CatalogTechnique[];
  onInspectSingle: (id: string) => void;
  onJumpToCategory: (id: string) => void;
  onLaunchCompare: (leftId: string, rightId: string) => void;
}) {
  const { t, tech } = useI18n();
  const favourite = techById(techniques, 'sky-clouds/rayleigh-mie-sky');
  const second = techById(techniques, 'npr/anime-character-npr');
  const third = techById(techniques, 'water/gerstner-planar-ocean');
  const liveCount = techniques.filter((t) => t.demo.mode !== 'external-only').length;
  const fieldCount = new Set(techniques.map((t) => t.category)).size;

  return (
    <section className="mx-auto max-w-[1340px] px-5 pt-9 pb-14 sm:px-8 lg:pt-14 lg:pb-20">
      <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-8">
        <div className="min-w-0 lg:col-span-6 lg:pt-5">
          <p className="flex items-center gap-3 font-mono text-[10px] tracking-[0.26em] text-rust uppercase">
            <span className="h-1.5 w-1.5 bg-rust" />
            {t('hero.kicker')}
          </p>

          <h1 className="mt-7 font-display text-[clamp(2.55rem,5vw,4.5rem)] leading-[1.08] font-black tracking-[-0.02em] text-ink">
            {t('hero.title1')}
            <br />
            {t('hero.title2')}
            <br />
            <span className="text-rust">{t('hero.title3')}</span>
          </h1>

          <p className="mt-7 max-w-[33rem] text-[15px] leading-[1.85] text-ink-2">
            {t('hero.lede1')}
            <br />
            {t('hero.lede2')}
          </p>

          <GallerySearch techniques={techniques} onInspectSingle={onInspectSingle} onJumpToCategory={onJumpToCategory} />

          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <button
              onClick={() => document.getElementById('fields')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="inline-flex h-11 items-center gap-3 bg-ink px-5 text-[13px] font-medium text-paper transition hover:bg-rust"
            >
              {t('hero.ctaBrowse')}
              <span aria-hidden>↓</span>
            </button>
            <button
              onClick={() => onLaunchCompare('shadows/planar-shadow', 'shadows/pcf-shadow')}
              className="group inline-flex h-11 items-center gap-2 border-b border-ink/30 text-[13px] font-medium text-ink transition hover:border-rust hover:text-rust"
            >
              {t('hero.ctaShadow')}
              <span className="transition-transform group-hover:translate-x-1" aria-hidden>
                →
              </span>
            </button>
          </div>

          <dl className="mt-10 flex flex-wrap items-center gap-x-7 gap-y-2 border-t border-rule pt-4 font-mono text-[10px] tracking-[0.12em] text-ink-3 uppercase">
            <div className="flex items-baseline gap-2">
              <dt>{t('hero.statFields')}</dt>
              <dd className="text-ink">{fieldCount}</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt>{t('hero.statTechniques')}</dt>
              <dd className="text-ink">{techniques.length}</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt>{t('hero.statLive')}</dt>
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
                  alt={tech(favourite).title}
                  className="aspect-[16/10] w-full object-cover transition duration-700 group-hover:scale-[1.025]"
                />
                <span className="absolute top-2 left-2 bg-paper/92 px-2.5 py-1.5">
                  <span className="block font-mono text-[8.5px] tracking-[0.18em] text-ink-3 uppercase">
                    {t('hero.plateSkyMeta')}
                  </span>
                  <span className="mt-0.5 block font-display text-[12.5px] leading-tight font-bold text-ink">
                    {t('hero.plateSkyName')}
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
                alt={tech(second).title}
                className="aspect-[4/3] w-full object-cover transition duration-700 group-hover:scale-[1.03]"
              />
              <span className="block px-0.5 pt-2 font-mono text-[9px] tracking-[0.14em] text-ink-3 uppercase">
                {t('hero.plateNprMeta')}
              </span>
              <span className="block px-0.5 font-display text-[12.5px] leading-tight font-bold text-ink">
                {t('hero.plateNprName')}
              </span>
            </button>
          )}

          {third && (
            <button
              onClick={() => onInspectSingle(third.id)}
              className="group absolute right-2 bottom-0 z-20 w-[38%] rotate-[-2deg] border border-rule bg-[#fbf8f1] p-2 text-left shadow-[0_18px_38px_-22px_rgba(26,24,21,0.75)] transition duration-500 hover:rotate-0"
            >
              <img
                src={techShot(third.id)}
                alt={tech(third).title}
                className="aspect-square w-full object-cover transition duration-700 group-hover:scale-[1.03]"
              />
              <span className="block px-0.5 pt-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-3 uppercase">
                {t('hero.plateWaterMeta')}
              </span>
              <span className="block px-0.5 font-display text-[12.5px] leading-tight font-bold text-ink">
                {t('hero.plateWaterName')}
              </span>
            </button>
          )}

          <p className="absolute bottom-[-1.9rem] left-0 font-mono text-[9px] tracking-[0.16em] text-ink-3 uppercase">
            {t('hero.plateNote')}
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
  const { t, lang, category } = useI18n();
  const [activeId, setActiveId] = React.useState(categories[0]?.id ?? '');
  const active = categories.find((c) => c.id === activeId) ?? categories[0];
  const activeTechs = techniques.filter((t) => t.category === active?.id);
  const quick = CATEGORY_QUICK_COMPARES[active?.id ?? ''] ?? [];
  const blurb = lang === 'en' ? CATEGORY_BLURB_EN : CATEGORY_BLURB;

  return (
    <section id="fields" className="scroll-mt-20 border-t border-rule bg-[#f7f3ea]">
      <div className="mx-auto max-w-[1340px] px-5 py-16 sm:px-8 lg:py-24">
        <div className="grid gap-10 lg:grid-cols-12 lg:gap-8">
          <div className="lg:col-span-4">
            <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">{t('fields.kicker')}</p>
            <h2 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">
              {t('fields.title1')}
              <br />
              {t('fields.title2')}
            </h2>
            <p className="mt-5 max-w-[19rem] text-sm leading-[1.9] text-ink-2">{t('fields.lede')}</p>
          </div>

          <div className="grid gap-8 lg:col-span-8 lg:grid-cols-[1.08fr_0.92fr]">
            <ul className="divide-y divide-rule border-y border-rule">
              {categories.map((cat, i) => {
                const count = techniques.filter((t) => t.category === cat.id).length;
                const isActive = cat.id === active?.id;
                const text = category(cat);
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
                        <span
                          className={`block leading-tight transition ${lang === 'en' ? 'text-[14px]' : 'truncate font-display text-[17px]'} ${isActive ? 'text-rust' : 'text-ink'}`}
                        >
                          {text.title}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[9px] tracking-[0.1em] text-ink-3 uppercase">
                          {lang === 'en' ? cat.title : (CATEGORY_SHORT_EN[cat.id] ?? cat.title_en)}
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
                    alt={category(active).title}
                    className="animate-plate-in aspect-[16/11] w-full object-cover"
                  />
                  <div className="px-2 pt-4 pb-3">
                    <p className="font-mono text-[9px] tracking-[0.18em] text-ink-3 uppercase">
                      {lang === 'en' ? active.title : active.title_en}
                    </p>
                    <h3 className="mt-1.5 font-display text-2xl font-bold text-ink">{category(active).title}</h3>
                    <p className="mt-2 text-[13px] leading-[1.8] text-ink-2">
                      {blurb[active.id] ?? category(active).description}
                    </p>

                    <div className="mt-4 space-y-1.5">
                      {quick.slice(0, 2).map((q) => (
                        <button
                          key={q.label}
                          onClick={() => onLaunchCompare(q.leftId, q.rightId)}
                          className="group flex w-full items-center justify-between gap-3 border-b border-rule/80 pb-1.5 text-left text-[12px] text-ink-2 transition hover:border-rust hover:text-rust"
                        >
                          <span>{localizedQuickCompareLabel(q, lang)}</span>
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
                        {t('fields.filter', { n: activeTechs.length })}
                      </button>
                      <button
                        onClick={() => activeTechs[0] && onInspectSingle(activeTechs[0].id)}
                        className="text-[12px] text-ink-3 hover:text-ink"
                      >
                        {t('fields.peek')}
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
  const { t, lang, tech } = useI18n();
  const view = localizedCompare(compare, lang);
  const left = techById(techniques, view.leftId);
  const right = techById(techniques, view.rightId);
  if (!left || !right) return null;

  return (
    <article className="group">
      <button
        onClick={() => onLaunchCompare(view.leftId, view.rightId)}
        className="relative block w-full overflow-hidden border border-rule bg-ink text-left"
      >
        <div className={`relative ${size === 'large' ? 'aspect-[16/8.4]' : 'aspect-[16/9]'}`}>
          <img src={techShot(left.id)} alt={tech(left).title} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
          <img
            src={techShot(right.id)}
            alt={tech(right).title}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition-[clip-path] duration-700 ease-out [clip-path:inset(0_0_0_50%)] group-hover:[clip-path:inset(0_0_0_58%)]"
          />
          <span className="absolute inset-y-0 left-1/2 w-px bg-paper/80 mix-blend-difference transition-[left] duration-700 group-hover:left-[58%]" />

          <span className="absolute top-3 left-3 bg-paper/92 px-2 py-1 font-mono text-[9px] tracking-[0.14em] text-ink uppercase backdrop-blur">
            A · {view.leftLabel}
          </span>
          <span className="absolute top-3 right-3 bg-ink/75 px-2 py-1 font-mono text-[9px] tracking-[0.14em] text-paper uppercase backdrop-blur">
            B · {view.rightLabel}
          </span>

          <span className="absolute right-3 bottom-3 flex items-center gap-2 bg-paper/92 px-2.5 py-1.5 font-mono text-[9px] tracking-[0.12em] text-ink uppercase opacity-0 transition group-hover:opacity-100">
            {t('pairs.openWipe')} <span aria-hidden>→</span>
          </span>
        </div>
      </button>

      <div className="mt-3 flex items-baseline justify-between gap-4">
        <div>
          <p className="font-mono text-[9px] tracking-[0.18em] text-rust uppercase">{view.kicker}</p>
          <h3 className={`mt-1 font-display font-bold text-ink ${size === 'large' ? 'text-[26px]' : 'text-[19px]'}`}>
            {view.title}
          </h3>
        </div>
        <span className="shrink-0 font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">{t('pairs.drag')}</span>
      </div>
      <p className={`mt-2 leading-[1.8] text-ink-2 ${size === 'large' ? 'max-w-[38rem] text-[13.5px]' : 'text-[12.5px]'}`}>
        {view.note}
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
  const { t } = useI18n();
  return (
    <section id="pairs" className="scroll-mt-20 border-t border-rule">
      <div className="mx-auto max-w-[1340px] px-5 py-16 sm:px-8 lg:py-24">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">{t('pairs.kicker')}</p>
            <h2 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">
              {t('pairs.title')}
            </h2>
          </div>
          <p className="max-w-[22rem] text-[13px] leading-[1.8] text-ink-2">{t('pairs.lede')}</p>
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
  const { t, lang, tech: techText } = useI18n();
  const external = tech.demo.mode === 'external-only';
  const text = techText(tech);
  const mobileLabel =
    tech.mobile.suitability === 'recommended'
      ? t('card.mobileOk')
      : tech.mobile.suitability === 'conditional'
        ? t('card.mobileCareful')
        : t('card.mobileHeavy');

  const cpu = tech.cost_profile.cpu_profile;
  let metrics: string;
  if (cpu) {
    const p500 = tech.static_analysis?.cpu_benchmark?.tiers.find((p) => p.agent_count === 500);
    metrics = p500
      ? t('card.cpuLine', { ms: p500.avg_ms.toFixed(2), bytes: cpu.gc_alloc_per_frame_bytes })
      : t('card.cpuLineShort', { bigO: cpu.complexity_big_o, bytes: cpu.gc_alloc_per_frame_bytes });
  } else {
    const mali = tech.static_analysis?.malioc;
    metrics = mali
      ? t('card.gpuLineMali', {
          passes: tech.cost_profile.extra_passes,
          rts: tech.cost_profile.render_targets.length,
          alu: mali.longest_path_cycles.arithmetic,
        })
      : t('card.gpuLine', {
          passes: tech.cost_profile.extra_passes,
          rts: tech.cost_profile.render_targets.length,
        });
  }

  return (
    <article className="group relative">
      <button
        onClick={() => onInspectSingle(tech.id)}
        className="block w-full text-left"
        aria-label={t('card.viewTech', { title: text.title })}
      >
        <div className="relative overflow-hidden border border-rule bg-ink/5">
          <img
            src={techOrCoverShot(tech)}
            alt={text.title}
            loading="lazy"
            className={`aspect-[16/10] w-full object-cover transition duration-700 group-hover:scale-[1.03] ${
              external ? 'opacity-70 saturate-[0.35]' : ''
            }`}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#17140f]/60 via-transparent to-transparent opacity-0 transition duration-500 group-hover:opacity-100" />
          <span className="pointer-events-none absolute bottom-3 left-3 font-mono text-[9px] tracking-[0.16em] text-paper uppercase opacity-0 transition delay-75 duration-300 group-hover:opacity-100">
            {external ? t('card.openExternal') : t('card.openLive')} <span aria-hidden>→</span>
          </span>
          {external && (
            <span className="absolute top-2 left-2 border border-paper/35 bg-ink/70 px-1.5 py-0.5 font-mono text-[8.5px] tracking-[0.14em] text-paper/90 uppercase">
              {t('card.engineOnly')}
            </span>
          )}
        </div>
      </button>

      <button
        onClick={() => onToggleCompare(tech.id)}
        aria-pressed={Boolean(selected)}
        aria-label={
          selected
            ? t('card.removeCompare', { title: text.title })
            : t('card.addCompareAria', { title: text.title })
        }
        className={`absolute top-2 right-2 z-10 inline-flex h-7 items-center gap-1 border px-2 font-mono text-[9px] tracking-[0.1em] uppercase transition ${
          selected
            ? 'border-rust bg-rust text-paper'
            : 'border-ink/20 bg-paper/90 text-ink-2 backdrop-blur hover:border-rust hover:text-rust'
        }`}
      >
        {selected ? t('card.selected', { letter: selected }) : t('card.addCompare')}
      </button>

      <div className="mt-3 flex items-center justify-between gap-3 font-mono text-[9px] tracking-[0.12em] text-ink-3 uppercase">
        <span>#{pad2(index + 1)}</span>
        <span className="truncate">
          {tech.backend.min_api} / {mobileLabel}
        </span>
      </div>

      <h3 className="mt-1.5 font-display text-[19px] leading-[1.35] font-bold text-ink transition group-hover:text-rust">
        {text.title}
      </h3>
      <p className="mt-1 font-mono text-[9px] tracking-[0.08em] text-ink-3 uppercase">
        {lang === 'en' ? tech.title : tech.title_en}
      </p>
      <p className="mt-2 line-clamp-2 text-[12.5px] leading-[1.75] text-ink-2">{text.summary}</p>
      <p className="mt-2.5 font-mono text-[9.5px] tracking-[0.04em] text-ink-3">{metrics}</p>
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
  const { t, category: categoryText } = useI18n();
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
        const english = englishCatalog.techniques[t.id];
        const hay =
          `${t.id} ${t.title} ${t.title_en} ${t.summary} ${english?.summary ?? ''} ${t.tags.join(' ')} ${t.tradeoffs.gains} ${t.tradeoffs.sacrifices} ${english?.gains ?? ''} ${english?.sacrifices ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [techniques, category, apiFilter, mobileFilter, query]);

  const activeCategory = categories.find((c) => c.id === category);
  const gles2Count = techniques.filter((t) => t.backend.min_api === 'GLES2').length;
  const hasFilter = apiFilter !== 'all' || mobileFilter !== 'all';
  const heading = activeCategory ? categoryText(activeCategory).title : t('dir.titleAll');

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
    <section ref={sectionRef} id="directory" className="scroll-mt-20 border-t border-rule bg-[#f7f3ea]">
      <div className="mx-auto max-w-[1340px] px-5 py-16 sm:px-8 lg:py-24">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="font-mono text-[10px] tracking-[0.24em] text-rust uppercase">{t('dir.kicker')}</p>
            <h2 className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] leading-[1.2] font-black text-ink">
              {heading}
              <span className="ml-3 align-middle font-mono text-[12px] font-normal tracking-[0.1em] text-ink-3">
                {t('dir.count', { n: filtered.length })}
              </span>
            </h2>
          </div>
          <button onClick={onOpenTable} className="group inline-flex items-center gap-2 text-[12.5px] text-ink-2 hover:text-rust">
            {t('dir.openTable')}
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
              {t('dir.all')} <span className="ml-1 font-mono text-[9px] text-ink-3">{techniques.length}</span>
            </button>
            {categories.map((cat) => {
              const count = techniques.filter((t) => t.category === cat.id).length;
              return (
                <button
                  key={cat.id}
                  onClick={() => onChangeCategory(cat.id)}
                  className={`py-1 text-[12.5px] transition ${category === cat.id ? 'font-medium text-rust' : 'text-ink-2 hover:text-ink'}`}
                >
                  {categoryText(cat).title} <span className="ml-1 font-mono text-[9px] text-ink-3">{count}</span>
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
                {t('dir.filterToggle')}
                {hasFilter && <span className="h-1.5 w-1.5 bg-rust" />}
              </summary>
              <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 pb-1">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 font-mono text-[9px] text-ink-3 uppercase">{t('dir.api')}</span>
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
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 font-mono text-[9px] text-ink-3 uppercase">{t('dir.mobile')}</span>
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
                <span className="font-mono text-[9px] text-ink-3">{t('dir.gles2Count', { n: gles2Count })}</span>
              </div>
            </details>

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
          <p className="mt-12 border-t border-rule pt-8 font-mono text-[12px] text-ink-3">{t('dir.empty')}</p>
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
  const [directoryKey, resetDirectory] = React.useReducer(n => n + 1, 0);
  const directoryRef = React.useRef<HTMLElement | null>(null);

  const jumpToCategory = (categoryId: string) => {
    setDirCategory(categoryId);
    requestAnimationFrame(() => {
      directoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="pb-24">
      <Hero
        techniques={techniques}
        onInspectSingle={onInspectSingle}
        onJumpToCategory={id => { resetDirectory(); jumpToCategory(id); }}
        onLaunchCompare={onLaunchCompare}
      />
      <CategoryIndex
        categories={categories}
        techniques={techniques}
        onInspectSingle={onInspectSingle}
        onLaunchCompare={onLaunchCompare}
        onJumpToCategory={jumpToCategory}
      />
      <CuratedComparisons techniques={techniques} onLaunchCompare={onLaunchCompare} />
      <TechniqueDirectory
        key={directoryKey}
        categories={categories}
        techniques={techniques}
        selectedCompareIds={selectedCompareIds}
        onToggleCompare={onToggleCompare}
        onInspectSingle={onInspectSingle}
        onOpenTable={onOpenTable}
        category={dirCategory}
        onChangeCategory={setDirCategory}
        sectionRef={directoryRef}
      />
    </div>
  );
};
