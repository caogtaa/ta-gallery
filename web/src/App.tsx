import React from 'react';
import catalogJson from './generated/catalog.json';
import { DEFAULT_CONSTRAINTS, SCENE_DEFAULT_LIGHTING } from '@shared/harness/constraints';
import type { CompareLayoutMode } from '@shared/harness/compare-engine';
import type { CatalogData, GlobalConstraints } from '@shared/types/technique';
import { CaptureStage } from './components/CaptureStage';
import { ComparisonTable } from './components/ComparisonTable';
import { CompareTray } from './components/CompareTray';
import { HomeGallery } from './components/HomeGallery';
import { LabViewport } from './components/LabViewport';
import { useI18n } from './i18n';

const catalog = catalogJson as unknown as CatalogData;

type AppView = 'home' | 'table' | 'lab';

const initialParams = new URLSearchParams(window.location.search);
for (const key of ['tech', 'right']) {
  if (initialParams.get(key) === 'npr/color-ink') initialParams.set(key, 'showcases/color-ink');
}

function findDefaultPartner(techId: string): string {
  const tech = catalog.techniques.find((t) => t.id === techId);
  if (!tech) return catalog.techniques[0]?.id ?? techId;
  if (tech.tradeoffs.upgrade_to) {
    const up = catalog.techniques.find((t) => t.id === tech.tradeoffs.upgrade_to && t.demo.mode !== 'external-only');
    if (up) return up.id;
  }
  if (tech.tradeoffs.fallback_to) {
    const fb = catalog.techniques.find((t) => t.id === tech.tradeoffs.fallback_to);
    if (fb) return fb.id;
  }
  const sibling = catalog.techniques.find((t) => t.demo.scene === tech.demo.scene && t.id !== tech.id);
  return sibling?.id ?? techId;
}

function initialView(): AppView {
  const view = initialParams.get('view');
  if (view === 'lab' || view === 'table') return view;
  return 'home';
}

function initialLayoutMode(): CompareLayoutMode {
  const mode = initialParams.get('mode');
  if (mode === 'single' || mode === 'split' || mode === 'side-by-side') return mode;
  if (initialParams.get('tech') === 'showcases/color-ink' && !initialParams.has('right')) return 'single';
  return 'split';
}

const captureTechId = initialParams.get('capture') ? initialParams.get('tech') : null;
const captureTech = captureTechId ? catalog.techniques.find((t) => t.id === captureTechId) : null;

function SiteHeader({ view, onNavigate }: { view: AppView; onNavigate: (next: AppView) => void }) {
  const { t, lang, setLang } = useI18n();
  const isLab = view === 'lab';
  const nav = [
    { id: 'home' as const, label: t('nav.home') },
    { id: 'table' as const, label: t('nav.table') },
    { id: 'lab' as const, label: t('nav.lab') },
  ];

  return (
    <header
      className={`sticky top-0 z-40 border-b backdrop-blur-md ${
        isLab ? 'border-white/10 bg-[#141311]/95 text-[#f2ead9]' : 'border-rule bg-paper/92 text-ink'
      }`}
    >
      <div className="mx-auto flex max-w-[1340px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-2.5 sm:px-8">
        <button onClick={() => onNavigate('home')} className="group flex items-center gap-3 text-left">
          <span className="flex h-8 w-8 items-center justify-center bg-rust font-display text-[13px] font-black tracking-tight text-paper">
            TA
          </span>
          <span>
            <span className="flex items-baseline gap-2">
              <span className="font-display text-[15px] leading-none font-bold tracking-tight">TA Gallery</span>
              <span className={`font-mono text-[8.5px] tracking-[0.16em] uppercase ${isLab ? 'text-white/45' : 'text-ink-3'}`}>
                {t('brand.sub')}
              </span>
            </span>
            <span className={`mt-0.5 block font-mono text-[8.5px] tracking-[0.1em] uppercase ${isLab ? 'text-white/35' : 'text-ink-3'}`}>
              {t('brand.stats')}
            </span>
          </span>
        </button>

        <nav className="order-3 flex w-full items-center gap-5 overflow-x-auto sm:order-none sm:w-auto">
          {nav.map((item) => (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={`relative shrink-0 py-1.5 text-[12.5px] transition ${
                view === item.id
                  ? isLab
                    ? 'text-[#e8b48f]'
                    : 'text-rust'
                  : isLab
                    ? 'text-white/55 hover:text-white'
                    : 'text-ink-2 hover:text-ink'
              }`}
            >
              {item.label}
              {view === item.id && <span className="absolute inset-x-0 -bottom-[3px] h-px bg-current" />}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <p className={`hidden text-right font-mono text-[9px] leading-relaxed tracking-[0.08em] md:block ${isLab ? 'text-white/35' : 'text-ink-3'}`}>
            {isLab ? t('header.noteLab') : t('header.noteHome')}
          </p>
          <button
            onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}
            aria-label={t('lang.aria')}
            className={`shrink-0 border px-2 py-1 font-mono text-[9px] tracking-[0.14em] uppercase transition ${
              isLab
                ? 'border-white/20 text-white/70 hover:border-[#e8b48f] hover:text-[#e8b48f]'
                : 'border-rule text-ink-2 hover:border-rust hover:text-rust'
            }`}
          >
            {lang === 'en' ? t('lang.switchToZh') : t('lang.switchToEn')}
          </button>
        </div>
      </div>
    </header>
  );
}

function SiteFooter({ onNavigate }: { onNavigate: (next: AppView) => void }) {
  const { t } = useI18n();
  return (
    <footer className="border-t border-rule bg-paper pb-24 sm:pb-16">
      <div className="mx-auto grid max-w-[1340px] gap-8 px-5 py-10 sm:px-8 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="flex items-center gap-3">
            <span className="flex h-7 w-7 items-center justify-center bg-rust font-display text-[11px] font-black text-paper">TA</span>
            <span className="font-display text-[14px] font-bold text-ink">TA Gallery</span>
          </div>
          <p className="mt-4 max-w-[26rem] text-[12px] leading-[1.8] text-ink-2">{t('footer.intro')}</p>
        </div>

        <div className="lg:col-span-3">
          <p className="font-mono text-[9px] tracking-[0.18em] text-ink-3 uppercase">{t('footer.browse')}</p>
          <div className="mt-3 flex flex-col items-start gap-2 text-[12px] text-ink-2">
            <button onClick={() => onNavigate('home')} className="hover:text-rust">
              {t('footer.link.gallery')}
            </button>
            <button onClick={() => onNavigate('table')} className="hover:text-rust">
              {t('footer.link.table')}
            </button>
            <button onClick={() => onNavigate('lab')} className="hover:text-rust">
              {t('footer.link.lab')}
            </button>
          </div>
        </div>

        <div className="lg:col-span-4">
          <p className="font-mono text-[9px] tracking-[0.18em] text-ink-3 uppercase">{t('footer.notes')}</p>
          <p className="mt-3 font-mono text-[10px] leading-[1.9] text-ink-3">
            {t('footer.builtWith')}
            <br />
            {t('footer.shotsNote')}
            <br />
            {t('footer.mobileNote')}
          </p>
        </div>
      </div>
      <div className="border-t border-rule/70">
        <div className="mx-auto flex max-w-[1340px] flex-wrap items-center justify-between gap-2 px-5 py-4 font-mono text-[9px] tracking-[0.08em] text-ink-3 sm:px-8">
          <span>{t('footer.copyright')}</span>
          <span>{t('footer.shotsLine')}</span>
        </div>
      </div>
    </footer>
  );
}

export function App() {
  const [view, setView] = React.useState<AppView>(initialView);
  const [selectedCompareIds, setSelectedCompareIds] = React.useState<string[]>([]);

  const [leftId, setLeftId] = React.useState<string>(initialParams.get('tech') ?? 'shadows/pcf-shadow');
  const [rightId, setRightId] = React.useState<string>(
    initialParams.get('right') ?? findDefaultPartner(initialParams.get('tech') ?? 'shadows/pcf-shadow')
  );
  const [layoutMode, setLayoutMode] = React.useState<CompareLayoutMode>(initialLayoutMode);
  const [constraints, setConstraints] = React.useState<GlobalConstraints>(() => {
    // Opening a lab URL should use the same lighting as navigating from the gallery.
    const scene = catalog.techniques.find(t => t.id === leftId)?.demo.scene;
    return { ...DEFAULT_CONSTRAINTS, ...(scene ? SCENE_DEFAULT_LIGHTING[scene] : {}) };
  });

  const applySceneLightingIfChanged = React.useCallback((prevTechId: string, nextTechId: string) => {
    const prevScene = catalog.techniques.find((t) => t.id === prevTechId)?.demo.scene;
    const nextScene = catalog.techniques.find((t) => t.id === nextTechId)?.demo.scene;
    if (nextScene && nextScene !== prevScene) {
      const preset = SCENE_DEFAULT_LIGHTING[nextScene];
      if (preset) {
        setConstraints((curr) => ({ ...curr, ...preset }));
      }
    }
  }, []);

  const handleChangeLeftId = (nextId: string) => {
    applySceneLightingIfChanged(leftId, nextId);
    const nextScene = catalog.techniques.find((t) => t.id === nextId)?.demo.scene;
    const rightScene = catalog.techniques.find((t) => t.id === rightId)?.demo.scene;
    setLeftId(nextId);
    if (nextScene && rightScene && nextScene !== rightScene) {
      setRightId(findDefaultPartner(nextId));
    }
  };

  const handleToggleCompare = (id: string) => {
    const clickedScene = catalog.techniques.find((t) => t.id === id)?.demo.scene;
    setSelectedCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      const sameScenePrev = prev.filter(
        (existingId) => catalog.techniques.find((t) => t.id === existingId)?.demo.scene === clickedScene
      );
      if (sameScenePrev.length >= 2) return [sameScenePrev[1], id];
      return [...sameScenePrev, id];
    });
  };

  const handleInspectSingle = (id: string) => {
    applySceneLightingIfChanged(leftId, id);
    const nextScene = catalog.techniques.find((t) => t.id === id)?.demo.scene;
    const rightScene = catalog.techniques.find((t) => t.id === rightId)?.demo.scene;
    setLeftId(id);
    if (nextScene && rightScene && nextScene !== rightScene) {
      setRightId(findDefaultPartner(id));
    }
    setLayoutMode('single');
    setView('lab');
  };

  const handleLaunchCompare = (a: string, b: string) => {
    applySceneLightingIfChanged(leftId, a);
    setLeftId(a);
    setRightId(b);
    setLayoutMode('split');
    setView('lab');
  };

  // Keep the URL shareable and make the capture route deterministic.
  React.useEffect(() => {
    if (captureTechId) return;
    const url = new URL(window.location.href);
    if (view === 'home') url.searchParams.delete('view');
    else url.searchParams.set('view', view);

    if (view === 'lab') {
      url.searchParams.set('tech', leftId);
      if (rightId !== findDefaultPartner(leftId)) url.searchParams.set('right', rightId);
      else url.searchParams.delete('right');
      if (layoutMode === 'split' && leftId !== 'showcases/color-ink') url.searchParams.delete('mode');
      else url.searchParams.set('mode', layoutMode);
    } else {
      url.searchParams.delete('tech');
      url.searchParams.delete('right');
      url.searchParams.delete('mode');
    }
    window.history.replaceState(null, '', url);
  }, [view, leftId, rightId, layoutMode]);

  React.useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [view]);

  if (captureTech) {
    return <CaptureStage tech={captureTech} />;
  }

  const isLab = view === 'lab';

  return (
    <div className={`min-h-screen overflow-x-clip font-sans ${isLab ? 'bg-[#0d0b08] text-slate-100' : 'bg-paper text-ink'}`}>
      <SiteHeader view={view} onNavigate={setView} />

      <main>
        {view === 'home' && (
          <HomeGallery
            categories={catalog.categories}
            techniques={catalog.techniques}
            selectedCompareIds={selectedCompareIds}
            onToggleCompare={handleToggleCompare}
            onInspectSingle={handleInspectSingle}
            onLaunchCompare={handleLaunchCompare}
            onOpenTable={() => setView('table')}
          />
        )}

        {view === 'table' && (
          <ComparisonTable
            categories={catalog.categories}
            techniques={catalog.techniques}
            selectedCompareIds={selectedCompareIds}
            onToggleCompare={handleToggleCompare}
            onInspectSingle={handleInspectSingle}
            onOpenGallery={() => setView('home')}
          />
        )}

        {view === 'lab' && (
          <LabViewport
            categories={catalog.categories}
            techniques={catalog.techniques}
            leftId={leftId}
            rightId={rightId}
            layoutMode={layoutMode}
            constraints={constraints}
            onChangeLeftId={handleChangeLeftId}
            onChangeRightId={setRightId}
            onChangeLayoutMode={setLayoutMode}
            onChangeConstraints={setConstraints}
          />
        )}
      </main>

      {!isLab && <SiteFooter onNavigate={setView} />}

      {!isLab && (
        <CompareTray
          techniques={catalog.techniques}
          selectedCompareIds={selectedCompareIds}
          onToggleCompare={handleToggleCompare}
          onLaunchCompare={handleLaunchCompare}
        />
      )}
    </div>
  );
}
export default App;
