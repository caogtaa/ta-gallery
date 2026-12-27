import React from 'react';
import type { CoverageLayer, CoverageMode } from '@shared/harness/overdraw';
import { ProfileBar } from './ProfileBar';
import {
  ArrowLeftRight,
  Columns2,
  ExternalLink,
  Layers,
  RotateCcw,
  Square,
  AlertTriangle,
} from 'lucide-react';
import { CompareEngine, type CompareLayoutMode, type SceneCameraPreset } from '@shared/harness/compare-engine';
import type {
  CatalogTechnique,
  CategoryMeta,
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
} from '@shared/types/technique';
import { loadTechniqueFactory } from '../registry/demos';
import { useI18n } from '../i18n';
import { scenePresetFor, usesAoi } from '../utils/scene';
import { getApiBadgeClass, getMobileBadgeMeta } from '../utils/badges';
import { ConstraintPanel } from './ConstraintPanel';
import { SpecInspector } from './SpecInspector';

interface LabViewportProps {
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  leftId: string;
  rightId: string;
  layoutMode: CompareLayoutMode;
  constraints: GlobalConstraints;
  onChangeLeftId: (id: string) => void;
  onChangeRightId: (id: string) => void;
  onChangeLayoutMode: (mode: CompareLayoutMode) => void;
  onChangeConstraints: (next: GlobalConstraints) => void;
}

function ExternalOnlyCard({
  tech,
  onSwitchFallback,
  compact = false,
}: {
  tech: CatalogTechnique;
  onSwitchFallback?: (fallbackId: string) => void;
  compact?: boolean;
}) {
  const { t, lang, tech: techText } = useI18n();
  const text = techText(tech);
  const mobileBadge = getMobileBadgeMeta(tech.mobile.suitability, lang);
  return (
    <div
      className={`flex h-full w-full flex-col items-center overflow-y-auto bg-[#12100d]/95 px-5 pt-14 pb-16 text-center backdrop-blur-sm ${
        compact ? 'px-3.5' : 'justify-center'
      }`}
    >
      <div className={`w-full max-w-lg space-y-3 rounded-2xl border border-orange-500/30 bg-[#17150f] text-left shadow-2xl ${compact ? 'p-4' : 'p-6'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold text-orange-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            {t('ext.badge')}
          </span>
          <div className="flex gap-1.5">
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${getApiBadgeClass(tech.backend.min_api)}`}>
              {tech.backend.min_api}
            </span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] ${mobileBadge.className}`}>
              {mobileBadge.label}
            </span>
          </div>
        </div>

        <div>
          <h3 className="text-base font-bold text-slate-50">{text.title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {text.previewNote || text.summary}
          </p>
        </div>

        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#0d0b08] p-3 text-xs">
          <div>
            <span className="font-semibold text-emerald-300">{t('ext.gains')}</span>
            <span className="text-slate-300">{text.gains}</span>
          </div>
          <div>
            <span className="font-semibold text-rose-300">{t('ext.sacrifice')}</span>
            <span className="text-slate-300">{text.sacrifices}</span>
          </div>
        </div>

        {text.externalRepos.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {t('ext.repos')}
            </div>
            {text.externalRepos.map((repo) => (
              <a
                key={repo.url}
                href={repo.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-[#0d0b08] p-2.5 text-xs transition hover:border-cyan-500/40"
              >
                <div>
                  <div className="font-medium text-cyan-300">
                    [{repo.engine}] {repo.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{repo.notes}</div>
                </div>
                <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              </a>
            ))}
          </div>
        )}

        {tech.tradeoffs.fallback_to && onSwitchFallback && (
          <button
            onClick={() => onSwitchFallback(tech.tradeoffs.fallback_to!)}
            className="w-full rounded-lg bg-cyan-500/15 py-2 text-xs font-semibold text-cyan-200 ring-1 ring-cyan-500/40 transition hover:bg-cyan-500/25"
          >
            {t('ext.switch', { id: tech.tradeoffs.fallback_to })}
          </button>
        )}
      </div>
    </div>
  );
}

function DiagnosticOverlay({ data, right, paired }: {
  data: RuntimeStats['diagnostic'];
  right?: boolean;
  paired: boolean;
}) {
  if (!data) return null;
  const peak = Math.max(0.001, ...(data.rows ?? []).map(row => row.ms ?? 0));
  return (
    <div className={`pointer-events-none absolute top-3 z-20 rounded-lg border border-white/15 bg-slate-950/85 p-3 text-xs text-slate-100 ${right ? 'right-3 sm:top-36' : 'left-3 sm:top-14'} ${paired ? 'max-w-[46%]' : 'max-w-[90%]'}`}>
      <strong className="text-cyan-200">{data.title}</strong>
      {data.rows?.map(({label, ms}) => (
        <div key={label} className="relative mt-1.5 flex justify-between gap-4 py-0.5 text-[11px]">
          <span className="absolute inset-y-0 left-0 bg-cyan-400/15" style={{width: (ms ?? 0) * 100 / peak + '%'}} />
          <span>{label}</span>
          <span className="font-mono">{ms === null ? '—' : ms.toFixed(3) + ' ms'}</span>
        </div>
      ))}
      <div className="mt-1 max-w-56 text-[11px] leading-relaxed text-slate-300">{data.hint}</div>
    </div>
  );
}

export const LabViewport: React.FC<LabViewportProps> = ({
  categories,
  techniques,
  leftId,
  rightId,
  layoutMode,
  constraints,
  onChangeLeftId,
  onChangeRightId,
  onChangeLayoutMode,
  onChangeConstraints,
}) => {
  const { t, lang, category: categoryText, tech: techText } = useI18n();
  const [core, setCore] = React.useState(false);
  const [mode, setMode] = React.useState<CoverageMode>('off');
  const [layer, setLayer] = React.useState<CoverageLayer>('depth');
  const canvasHostRef = React.useRef<HTMLDivElement | null>(null);
  const engineRef = React.useRef<CompareEngine | null>(null);
  const leftRuntimeRef = React.useRef<TechniqueRuntime | null>(null);
  const rightRuntimeRef = React.useRef<TechniqueRuntime | null>(null);

  const [splitRatio, setSplitRatio] = React.useState(0.5);
  const [leftControls, setLeftControls] = React.useState<TechniqueControlDef[]>([]);
  const [leftParams, setLeftParams] = React.useState<Record<string, number | boolean | string>>({});
  const [rightControls, setRightControls] = React.useState<TechniqueControlDef[]>([]);
  const [rightParams, setRightParams] = React.useState<Record<string, number | boolean | string>>({});
  const [leftStats, setLeftStats] = React.useState<RuntimeStats | null>(null);
  const [rightStats, setRightStats] = React.useState<RuntimeStats | null>(null);
  const [fps, setFps] = React.useState(60);

  const leftTech = techniques.find((t) => t.id === leftId) ?? techniques[0];
  const rightTech = techniques.find((t) => t.id === rightId) ?? techniques[Math.min(1, techniques.length - 1)];
  const isComparing = layoutMode !== 'single';
  const baseScene = scenePresetFor(leftTech.demo.scene, leftTech.id, isComparing ? rightTech.id : '');
  const [fogShot, setFogShot] = React.useState<'fog-near' | 'fog-valley' | 'fog-far'>('fog-valley');
  const [hideFog, setHideFog] = React.useState(false);
  const grove = baseScene === 'fog-valley' && [leftTech, ...(isComparing ? [rightTech] : [])].every(
    tech => tech.demo.mode !== 'external-only' && tech.id !== 'fog/tiled-spheres'
  );
  const [gardenShot, setGardenShot] = React.useState<'ink-garden' | 'ink-pier' | 'ink-plum' | 'ink-lake' | 'ink-tower'>('ink-garden');
  const activeScene = baseScene === 'ink-garden' ? gardenShot : grove ? fogShot : baseScene;
  const lastSceneRef = React.useRef<SceneCameraPreset | null>(null);

  // Initialize single CompareEngine once
  React.useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    const engine = new CompareEngine(host, constraints, {
      onStats: (l, r, nextFps) => {
        setLeftStats(l);
        setRightStats(r);
        setFps(nextFps);
      },
    });
    engine.setCameraPreset(activeScene, true);
    lastSceneRef.current = activeScene;
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
      leftRuntimeRef.current = null;
      rightRuntimeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    engineRef.current?.setProfiling(core, mode, layer);
  }, [core, mode, layer]);

  // Switch camera preset whenever the active testbed scene changes (shadow-gym <-> fog-valley)
  React.useEffect(() => {
    if (lastSceneRef.current !== activeScene) {
      lastSceneRef.current = activeScene;
      engineRef.current?.setCameraPreset(activeScene, true);
    }
  }, [activeScene]);

  // Sync constraints, layout mode, and split ratio to engine
  React.useEffect(() => {
    engineRef.current?.setConstraints({ ...constraints, hideFog: grove && hideFog });
  }, [constraints, grove, hideFog]);

  React.useEffect(() => {
    engineRef.current?.setLayoutMode(layoutMode);
  }, [layoutMode]);

  React.useEffect(() => {
    engineRef.current?.setSplitRatio(splitRatio);
  }, [splitRatio]);

  // Load left & right runtimes dynamically when selected IDs or layout mode change
  React.useEffect(() => {
    let cancelled = false;

    async function mountRuntimes() {
      const valley = baseScene === 'fog-basin' ? 'basin' : 'grove';
      const [leftFactory, rightFactory] = await Promise.all([
        loadTechniqueFactory(leftId, valley),
        isComparing ? loadTechniqueFactory(rightId, valley) : Promise.resolve(null),
      ]);
      if (cancelled || !engineRef.current) return;

      const nextLeft = leftFactory ? leftFactory() : null;
      const nextRight = isComparing && rightFactory ? rightFactory() : null;

      leftRuntimeRef.current = nextLeft;
      rightRuntimeRef.current = nextRight;

      setLeftControls(nextLeft ? nextLeft.getControls() : []);
      setLeftParams(nextLeft ? nextLeft.getParams() : {});
      setRightControls(nextRight ? nextRight.getControls() : []);
      setRightParams(nextRight ? nextRight.getParams() : {});

      setLeftStats(null);
      setRightStats(null);
      engineRef.current.setRuntimes(nextLeft, nextRight);
    }

    mountRuntimes();
    return () => {
      cancelled = true;
    };
  }, [leftId, rightId, isComparing, baseScene]);

  const changeParam = (side: 'left' | 'right', key: string, value: number | boolean | string) => {
    engineRef.current?.resetSamples();
    const group = leftControls.find(control => control.key === key)?.syncGroup;
    const linked = isComparing && group && rightControls.some(control => control.key === key && control.syncGroup === group);
    if (side === 'left' || linked) {
      leftRuntimeRef.current?.setParam(key, value);
      setLeftParams(prev => ({ ...prev, [key]: value }));
    }
    if (side === 'right' || linked) {
      rightRuntimeRef.current?.setParam(key, value);
      setRightParams(prev => ({ ...prev, [key]: value }));
    }
  };

  // Drag handler for Split Curtain divider
  const startSplitDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const host = canvasHostRef.current;
    if (!host) return;

    const onMove = (ev: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      const next = (ev.clientX - rect.left) / Math.max(rect.width, 1);
      setSplitRatio(Math.min(0.95, Math.max(0.05, next)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="flex flex-col">
      {/* Main Interactive Lab Grid */}
      <div className="grid min-h-[600px] grid-cols-1 lg:grid-cols-[1fr_320px]">
        {/* Left: Viewport Column */}
        <div className="flex flex-col bg-[#0d0b08]">
          {/* Viewport Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-[#1a1712] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-800 bg-[#0d0b08] p-0.5 text-xs">
                <button
                  onClick={() => onChangeLayoutMode('single')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    layoutMode === 'single' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Square className="h-3 w-3" />
                  {t('lab.single')}
                </button>
                <button
                  onClick={() => onChangeLayoutMode('split')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    layoutMode === 'split' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  {t('lab.split')}
                </button>
                <button
                  onClick={() => onChangeLayoutMode('side-by-side')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    layoutMode === 'side-by-side' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  {t('lab.sbs')}
                </button>
              </div>

              {/* Technique A selector (grouped by category) */}
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                  {isComparing ? 'A' : t('lab.technique')}
                </span>
                <select
                  value={leftId}
                  onChange={(e) => onChangeLeftId(e.target.value)}
                  aria-label={t('lab.selectA')}
                  className="max-w-[70vw] rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none sm:max-w-none"
                >
                  {categories.map((cat) => (
                    <optgroup key={cat.id} label={`${categoryText(cat).title} (${lang === 'en' ? cat.title : cat.title_en})`}>
                      {techniques
                        .filter((tech) => tech.category === cat.id)
                        .map((tech) => (
                          <option key={tech.id} value={tech.id}>
                            {techText(tech).title} ({tech.backend.min_api})
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              {/* Technique B selector (scoped to same scene for seamless A/B comparison) */}
              {isComparing && (
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-300">
                    B
                  </span>
                  <select
                    value={rightId}
                    onChange={(e) => onChangeRightId(e.target.value)}
                    aria-label={t('lab.selectB')}
                    className="max-w-[70vw] rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none sm:max-w-none"
                  >
                    {techniques
                      .filter((tech) => tech.demo.scene === leftTech.demo.scene)
                      .map((tech) => (
                        <option key={tech.id} value={tech.id}>
                          {techText(tech).title} ({tech.backend.min_api})
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden font-mono text-[11px] text-slate-500 sm:inline">
                {t('lab.fps', { n: fps })}
              </span>
              {baseScene === 'ink-garden' && (
                <div className="flex gap-1 text-xs" role="group" aria-label={lang === 'en' ? 'Garden view' : '园林机位'}>
                  {(['ink-garden', 'ink-pier', 'ink-plum', 'ink-lake', 'ink-tower'] as const).map((shot, i) => (
                    <button key={shot} aria-pressed={shot === gardenShot}
                      onClick={() => shot === gardenShot ? engineRef.current?.resetCamera() : setGardenShot(shot)}
                      className="rounded border border-white/15 px-2 py-1 text-slate-300 hover:text-white aria-pressed:bg-cyan-900 aria-pressed:text-cyan-100">
                      {(lang === 'en' ? ['Garden', 'Pier', 'Plum', 'Lake', 'Tower'] : ['全园', '码头', '竹梅', '内湖', '北阁'])[i]}
                    </button>
                  ))}
                </div>
              )}
              {grove && (
                <div className="flex gap-1 text-xs" role="group" aria-label={lang === 'en' ? 'Fog view' : '雾效机位'}>
                  {(['fog-far', 'fog-valley', 'fog-near'] as const).map((shot, i) => (
                    <button key={shot} aria-pressed={shot === fogShot}
                      onClick={() => shot === fogShot ? engineRef.current?.resetCamera() : setFogShot(shot)}
                      className="rounded border border-white/15 px-2 py-1 text-slate-300 hover:text-white aria-pressed:bg-cyan-900 aria-pressed:text-cyan-100">
                      {(lang === 'en' ? ['Far', 'Mid', 'Near'] : ['远', '中', '近'])[i]}
                    </button>
                  ))}
                  <button aria-pressed={!hideFog} onClick={() => setHideFog(value => !value)}
                    className="whitespace-nowrap rounded border border-white/15 px-2 py-1 text-slate-300 aria-pressed:text-cyan-200">
                    {lang === 'en' ? (hideFog ? 'Fog off' : 'Fog on') : (hideFog ? '无雾' : '有雾')}
                  </button>
                </div>
              )}
              {activeScene === 'npr-portrait' && (
                <button
                  onClick={() => engineRef.current?.frameFullPortrait()}
                  className="rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1 text-xs text-slate-300 hover:border-cyan-500/50"
                >
                  {lang === 'en' ? 'Full body' : '全身视角'}
                </button>
              )}
              <button
                onClick={() => engineRef.current?.resetCamera()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1 text-xs text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200"
              >
                <RotateCcw className="h-3 w-3" />
                {t('lab.reset')}
              </button>
            </div>
          </div>

          <ProfileBar
            sides={[
              { tech: leftTech, stats: leftStats },
              ...(isComparing ? [{ tech: rightTech, stats: rightStats }] : []),
            ]}
            core={core}
            onCore={setCore}
            mode={mode}
            onMode={setMode}
            layer={layer}
            onLayer={setLayer}
          />
          {/* 3D WebGL Canvas Stage */}
          <div className="relative min-h-[420px] w-full flex-1 overflow-hidden bg-[#17150f]">
            <div ref={canvasHostRef} className={activeScene === 'pixel-ruins' || activeScene === 'pixel-campfire' || activeScene === 'force-field-fire' || activeScene === 'contour-ripples' || activeScene === 'voxel-particles' || activeScene === 'black-hole' || activeScene === 'splat-relight' || activeScene === 'thin-film-chrome' || activeScene === 'print-studio' || activeScene === 'wet-foam' || activeScene === 'groom-fur' ? 'absolute inset-0' : 'h-full w-full'} />
            {activeScene === 'print-studio' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB drag to shift Risograph ink drums or move Copperplate loupe · Hold RMB to orbit · Try Split View between both prints'
                    : '左键拖动偏移孔版油墨滚筒或启用铜版放大镜 · 按住右键旋转视角 · 支持与卷帘对比模式无缝对齐'}
                </span>
              </div>
            )}
            {activeScene === 'thin-film-chrome' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-cyan-100/95">
                  {lang === 'en'
                    ? 'LMB drag to rotate procedural studio & ripple film · Hold RMB to orbit · Compare Physical Airy vs Cosine on right'
                    : '左键拖动旋转程序化影棚并激起膜厚涟漪 · 按住右键旋转视角 · 右侧可对比物理 Airy 与艺术余弦模型'}
                </span>
              </div>
            )}
            {activeScene === 'force-field-fire' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB drag to move shield or aim flame jet · Hold RMB to orbit · Switch debug views on right'
                    : '左键拖动移动护盾或瞄准火焰喷流 · 按住右键旋转视角 · 右侧可切换 3D 光照与切面视图'}
                </span>
              </div>
            )}
            {activeScene === 'contour-ripples' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB click for sonar pulse or drag to merge SDF contours · Hold RMB to orbit · Compare 9-Tap vs 1-Tap Mip on right'
                    : '左键点击释放声呐脉冲或拖动融合等高线 · 按住右键旋转视角 · 右侧可对比 9-Tap 与 1-Tap Mip 伪影'}
                </span>
              </div>
            )}
            {activeScene === 'voxel-particles' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-cyan-100/95">
                  {lang === 'en'
                    ? 'LMB drag to vortex/repulse 96K-262K voxelized particles · Hold RMB to orbit · Compare Trilinear ON vs OFF on right'
                    : '左键拖动施加漩涡/冲击力场搅动体素化粒子云 · 按住右键旋转视角 · 右侧可一键分屏对比三线性自阴影开关'}
                </span>
              </div>
            )}
            {activeScene === 'vat-legion' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-fuchsia-100/95">
                  {lang === 'en'
                    ? 'LMB click floor to fire radial shockwave (triggers RBD shatter inside 1 DrawCall) · Hold RMB + WASD to swoop down into the 10K legion · Inspect VAT Atlas on right'
                    : '左键点击地面激发冲击波（单 DrawCall 内跨片段切播刚体瓦解）· 按住右键+WASD 俯冲检视个体动画 · 右侧可查看 RGBA16F VAT 图集与万级压测'}
                </span>
              </div>
            )}
            {activeScene === 'jfa-water' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-cyan-100/95">
                  {lang === 'en'
                    ? 'LMB drag on water to move the tilted cube and merge JFA shoreline waves · Hold RMB to orbit · Compare JFA Exact vs Mip Approx on right'
                    : '左键点击/拖动水面移动方块，实时融合与分裂 JFA 岸线水波 · 按住右键环绕视角 · 右侧可分屏对比 JFA 精确欧氏 SDF 与 Mip 近似'}
                </span>
              </div>
            )}
            {activeScene === 'biolum-bay' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-cyan-100/95">
                  {lang === 'en'
                    ? 'LMB drag across the night sea to stir glowing Blue Tears swirls · Hold RMB + WASD to cruise the bay · Inspect Biolum vs White Foam split on right'
                    : '左键在夜海划水实时激起蓝眼泪荧光漩涡 · 按住右键+WASD 巡游海湾 · 右侧可分屏对比荧光尾流与日间白沫、开尔文 19.47° 尾波夹角'}
                </span>
              </div>
            )}
            {activeScene === 'tarot-card' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-fuchsia-100/95">
                  {lang === 'en'
                    ? 'LMB click/drag on the card to shake & swirl viscous glitter · Hold RMB to orbit 360° & inspect acrylic depth / tarot backplate · Switch 3 cards & gravity on right'
                    : '左键轻点或拖动卡面摇晃搅动黏性流沙闪粉 · 按住右键 360° 环绕观察厚亚克力折射边与背面 · 右侧可切换 3 套塔罗卡面与倒置重力'}
                </span>
              </div>
            )}
            {activeScene === 'ice-glass-lab' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-cyan-100/95">
                  {lang === 'en'
                    ? 'LMB drag to move the glowing orange & violet light orbs behind the parallax ice & wired glass · Hold RMB to orbit · Toggle Ice Focus / Wired Glass / Fluted Ribs on right'
                    : '左键拖动背后炽橙与紫蓝彩光球穿过冰晶与夹丝玻璃 · 按住右键环绕观察 4 层冰裂视差 · 右侧可切换单品特写、长虹压花波纹与 Mip 磨砂分屏'}
                </span>
              </div>
            )}
            {activeScene === 'skin-hair-studio' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB drag to orbit the warm key light across skin & hair · Hold RMB + wheel to zoom macro pores · Compare 5S SSSSS ON vs OFF & Dual Hair Lobes on right'
                    : '左键拖动实时旋转暖金主光观察皮肤 5S 次表面透红与发丝双高光扫动 · 按住右键+滚轮拉近微距看毛孔 · 右侧可分屏对比 5S 开关与红移热图'}
                </span>
              </div>
            )}
            {activeScene === 'silk-cocoon' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB click/drag to nudge or swing the suspended silk cocoon on its pendulum threads · Hold RMB to orbit backlit glow · Switch Single / Cluster & Bare Shell split on right'
                    : '左键轻点或拖动推晃悬丝蚕茧并观察阻尼回摆 · 按住右键 360° 观察逆光薄壳透射与飞散游丝 · 右侧可切换单茧/群茧及裸茧分屏对比'}
                </span>
              </div>
            )}
            {activeScene === 'sakura-paint' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-rose-100/95">
                  {lang === 'en'
                    ? 'LMB drag on the moving 3D Kitsune to paint glowing runes in UV space · Hold RMB to orbit · Compare UV Seam Padding ON vs OFF on right'
                    : '左键直接在旋转的 3D 灵狐表面画符彩绘 · 按住右键 360° 环绕观察背面接缝 · 右侧可切换 2D UV 图集与接缝扩边分屏对比'}
                </span>
              </div>
            )}
            {activeScene === 'slime-garden' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-emerald-100/95">
                  {lang === 'en'
                    ? 'LMB click slime to bounce/squish · LMB drag courtyard to stretch Smooth-Min bridges & collect Golden Dews · Hold RMB to orbit · Switch Soda Soft Mode & Split view on right'
                    : '左键轻点史莱姆触发弹跳挤压 · 左键拖动庭院牵引拉丝融合并收集金露 · 按住右键环绕视角 · 右侧可切换汽水软弹模式与折射分屏对比'}
                </span>
              </div>
            )}
            {activeScene === 'nimbus-cloud' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-sky-100/95">
                  {lang === 'en'
                    ? 'Hold LMB to turbo-boost wind plume · Hold RMB to orbit 360° around cloud · Switch Hover / Flight / Studio & SDF Core on right'
                    : '长按左键加速腾云与拉丝尾迹 · 按住右键 360° 环绕观察逆光银边 · 右侧可切换悬停/腾云、山岚/纯色与 SDF 骨架诊断'}
                </span>
              </div>
            )}
            {activeScene === 'rain-glass' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-cyan-100/95">
                  {lang === 'en'
                    ? 'LMB drag to wipe condensation fog (re-condenses over time) · Hold RMB to pan exterior neon parallax · Inspect Focus LOD & Layers on right'
                    : '左键拖动擦拭车窗雾气（随后缓慢回凝）· 按住右键微调窗外霓虹视差 · 右侧可切换雨夜街景与光学焦面热图'}
                </span>
              </div>
            )}
            {activeScene === 'black-hole' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB click to trigger plasma flare & polar jets · Hold RMB to orbit grazing / equatorial / polar views · Inspect lensing split on right'
                    : '左键点击激发吸积盘耀斑与极区青蓝喷流 · 按住右键环绕掠影/赤道/俯瞰视角 · 右侧可分屏对比引力偏折开关与步数热图'}
                </span>
              </div>
            )}
            {activeScene === 'splat-relight' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/90 px-3 py-1 text-xs text-amber-100/95">
                  {lang === 'en'
                    ? 'LMB click/drag on any splat surface to move point lantern · Hold RMB to orbit · Split Relit vs Baked SH on right'
                    : '左键点击/拖动高斯表面放置动态点光源 · 按住右键旋转视角 · 右侧可分屏对比动态重光照与静态烘焙 3DGS'}
                </span>
              </div>
            )}
            {activeScene === 'fog-basin' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/95 px-3 py-1 text-xs text-amber-100">
                  {!constraints.animate
                    ? (lang === 'en' ? 'Resume animation to stir the mist' : '继续播放动画即可扰动雾气')
                    : (lang === 'en' ? 'Move to guide · Tap to disperse · Right-drag to look' : '移动引导棱晶 · 点按震散雾气 · 右键拖动转向')}
                </span>
              </div>
            )}

            {/* External-only Overlay for Single Mode */}
            {layoutMode === 'single' && leftTech.demo.mode === 'external-only' && (
              <div className="absolute inset-0 z-20">
                <ExternalOnlyCard tech={leftTech} onSwitchFallback={(fb) => onChangeLeftId(fb)} />
              </div>
            )}

            {/* External-only Half Overlays in Split / Side-by-Side */}
            {isComparing && leftTech.demo.mode === 'external-only' && (
              <div
                className="absolute inset-y-0 left-0 z-20 overflow-hidden border-r border-slate-800"
                style={{ width: layoutMode === 'split' ? `${splitRatio * 100}%` : '50%' }}
              >
                <ExternalOnlyCard tech={leftTech} compact onSwitchFallback={(fb) => onChangeLeftId(fb)} />
              </div>
            )}
            {isComparing && rightTech.demo.mode === 'external-only' && (
              <div
                className="absolute inset-y-0 right-0 z-20 overflow-hidden border-l border-slate-800"
                style={{ width: layoutMode === 'split' ? `${(1 - splitRatio) * 100}%` : '50%' }}
              >
                <ExternalOnlyCard tech={rightTech} compact onSwitchFallback={(fb) => onChangeRightId(fb)} />
              </div>
            )}

            {/* Split Curtain Draggable Divider */}
            {layoutMode === 'split' && (
              <div
                onPointerDown={startSplitDrag}
                style={{ left: `${splitRatio * 100}%` }}
                className="group absolute inset-y-0 z-30 -ml-3 flex w-6 cursor-ew-resize items-center justify-center select-none"
                title={t('lab.dragTitle')}
              >
                <div className="h-full w-[2px] bg-cyan-400/90 shadow-[0_0_12px_rgba(217,152,99,0.85)]" />
                <div className="absolute flex items-center gap-0.5 rounded-full border border-cyan-300/80 bg-[#0d0b08]/95 px-2 py-1 text-[10px] font-semibold text-cyan-200 shadow-lg transition group-hover:scale-105">
                  <ArrowLeftRight className="h-3 w-3" />
                </div>
              </div>
            )}

            {/* Side-by-Side Center Divider */}
            {layoutMode === 'side-by-side' && (
              <div className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-[1px] bg-slate-700/90" />
            )}

            <div className={`pointer-events-none absolute right-3 z-10 select-none rounded-lg border border-white/10 bg-[#0d0b08]/80 px-2.5 py-1.5 text-xs leading-5 text-slate-100 shadow-sm [@media(pointer:coarse)]:hidden ${isComparing ? 'top-14' : 'top-3'}`}>
              <div className="font-semibold text-cyan-200">{lang === 'en' ? 'Hold RMB · Drag to look' : '按住右键 · 拖动转向'}</div>
              <div>{lang === 'en' ? 'WASD move · Q/E down/up · Shift boost' : 'WASD 移动 · Q 下降 / E 上升 · Shift 加速'}</div>
              <div className="text-slate-300">{lang === 'en' ? 'Middle drag to pan · Scroll to zoom' : '中键拖动平移 · 滚轮缩放'}</div>
            </div>
            {/* Top Corner Floating Labels */}
            <DiagnosticOverlay data={leftStats?.diagnostic} paired={isComparing} />
            {isComparing && <DiagnosticOverlay data={rightStats?.diagnostic} paired right />}
            <div className="pointer-events-none absolute top-3 left-3 z-20 hidden max-w-[calc(50%-1.25rem)] items-center gap-2 rounded-lg border border-cyan-500/30 bg-[#0d0b08]/85 px-2.5 py-1 text-xs backdrop-blur-md sm:flex">
              <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-400" />
              <span className="min-w-0 truncate font-semibold text-slate-100">
                {isComparing ? `A · ${techText(leftTech).title}` : techText(leftTech).title}
              </span>
              <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${getApiBadgeClass(leftTech.backend.min_api)}`}>
                {leftTech.backend.min_api}
              </span>
            </div>

            {isComparing && (
              <div className="pointer-events-none absolute top-3 right-3 z-20 hidden max-w-[calc(50%-1.25rem)] items-center gap-2 rounded-lg border border-indigo-500/30 bg-[#0d0b08]/85 px-2.5 py-1 text-xs backdrop-blur-md sm:flex">
                <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-400" />
                <span className="min-w-0 truncate font-semibold text-slate-100">B · {techText(rightTech).title}</span>
                <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${getApiBadgeClass(rightTech.backend.min_api)}`}>
                  {rightTech.backend.min_api}
                </span>
              </div>
            )}

            <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-end gap-2">
              {leftStats?.note && layoutMode === 'single' && (
                <div className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d0b08]/85 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur-md xl:flex">
                  <Layers className="h-3 w-3 text-cyan-400" />
                  <span>{leftStats.note}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Hardware Constraints & Technique Params */}
        <ConstraintPanel
          onLoadPortrait={usesAoi(leftId) || (isComparing && usesAoi(rightId)) ? files => {
            leftRuntimeRef.current?.loadLocalFiles?.(files);
            rightRuntimeRef.current?.loadLocalFiles?.(files);
          } : undefined}
          activeScene={activeScene}
          constraints={constraints}
          onChangeConstraints={onChangeConstraints}
          leftTitle={techText(leftTech).title}
          leftControls={leftControls}
          leftParams={leftParams}
          onLeftParamChange={(key, value) => changeParam('left', key, value)}
          showRight={isComparing}
          rightTitle={techText(rightTech).title}
          rightControls={rightControls}
          rightParams={rightParams}
          onRightParamChange={(key, value) => changeParam('right', key, value)}
        />
      </div>

      {/* Bottom Knowledge Drawer: Spec + Core GLSL + Mali-G78 + AI Porting Prompt */}
      <SpecInspector leftTech={leftTech} rightTech={isComparing ? rightTech : null} isComparing={isComparing} />
    </div>
  );
};
