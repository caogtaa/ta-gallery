import React from 'react';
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
import { scenePresetFor } from '../utils/scene';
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
    <div className={`pointer-events-none absolute top-3 z-20 rounded-lg border border-white/15 bg-slate-950/85 p-3 text-xs text-slate-100 sm:top-14 ${right ? 'right-3' : 'left-3'} ${paired ? 'max-w-[46%]' : 'max-w-[90%]'}`}>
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

function StatsBadgeStrip({
  label,
  tech,
  stats,
  accent,
}: {
  label?: string;
  tech: CatalogTechnique;
  stats: RuntimeStats | null;
  accent: 'cyan' | 'indigo';
}) {
  const { t, tech: techText } = useI18n();
  const mali = tech.static_analysis?.malioc;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-800/90 bg-[#0d0b08]/90 px-3 py-1.5 text-[11px] backdrop-blur-md">
      {label && (
        <span className={`font-semibold ${accent === 'cyan' ? 'text-cyan-300' : 'text-indigo-300'}`}>
          {label}
        </span>
      )}
      <span className="font-medium text-slate-100">{techText(tech).title}</span>
      {stats ? (
        stats.cpuStepMs !== undefined ? (
          <>
            <span className="font-mono text-slate-400">
              CPU{' '}
              <strong
                className={
                  stats.cpuStepMs <= 1.2
                    ? 'text-emerald-300'
                    : stats.cpuStepMs <= 2.0
                      ? 'text-amber-300'
                      : 'text-rose-300'
                }
              >
                {stats.cpuStepMs.toFixed(2)} ms/f
              </strong>
            </span>
            {stats.cpuP95Ms !== undefined && (
              <span className="font-mono text-slate-400">
                P95 <strong className="text-slate-200">{stats.cpuP95Ms.toFixed(2)} ms</strong>
              </span>
            )}
            {stats.activeAgents !== undefined && (
              <span className="font-mono text-slate-400">
                {t('stats.agents')} <strong className="text-cyan-300">{stats.activeAgents}</strong>
              </span>
            )}
            {stats.cpuOpsLabel && (
              <span className="font-mono text-slate-400">
                {t('stats.load')} <strong className="text-indigo-300">{stats.cpuOpsLabel}</strong>
              </span>
            )}
          </>
        ) : (
          <>
            <span className="font-mono text-slate-400">
              Pass <strong className="text-slate-200">{stats.passes}</strong>
            </span>
            <span className="font-mono text-slate-400">
              DC <strong className="text-slate-200">{stats.drawCalls}</strong>
            </span>
            <span className="font-mono text-slate-400">
              {t('stats.rtBandwidth')}{' '}
              <strong className={stats.estimatedRtBandwidthMb > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                {stats.estimatedRtBandwidthMb.toFixed(2)} MB/f
              </strong>
            </span>
            {stats.shadowMapRes && (
              <span className="font-mono text-slate-400">
                SM <strong className="text-cyan-300">{stats.shadowMapRes}²</strong>
              </span>
            )}
          </>
        )
      ) : (
        <span className="font-mono text-orange-300">{t('stats.external')}</span>
      )}
      {mali && (
        <span className="font-mono text-slate-400">
          G78: <strong className="text-cyan-300">{mali.longest_path_cycles.arithmetic}c/{mali.longest_path_cycles.texture}t</strong>
        </span>
      )}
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
  const activeScene = scenePresetFor(leftTech.demo.scene, leftTech.id, isComparing ? rightTech.id : '');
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

  // Switch camera preset whenever the active testbed scene changes (shadow-gym <-> fog-valley)
  React.useEffect(() => {
    if (lastSceneRef.current !== activeScene) {
      lastSceneRef.current = activeScene;
      engineRef.current?.setCameraPreset(activeScene, true);
    }
  }, [activeScene]);

  // Sync constraints, layout mode, and split ratio to engine
  React.useEffect(() => {
    engineRef.current?.setConstraints(constraints);
  }, [constraints]);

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
      const [leftFactory, rightFactory] = await Promise.all([
        loadTechniqueFactory(leftId),
        isComparing ? loadTechniqueFactory(rightId) : Promise.resolve(null),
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

      engineRef.current.setRuntimes(nextLeft, nextRight);
    }

    mountRuntimes();
    return () => {
      cancelled = true;
    };
  }, [leftId, rightId, isComparing]);

  const changeParam = (side: 'left' | 'right', key: string, value: number | boolean | string) => {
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

          {/* 3D WebGL Canvas Stage */}
          <div className="relative min-h-[420px] w-full flex-1 overflow-hidden bg-[#17150f]">
            <div ref={canvasHostRef} className="h-full w-full" />
            {activeScene === 'fog-basin' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center xl:bottom-14">
                <span className="rounded-lg bg-[#0d0b08]/95 px-3 py-1 text-xs text-amber-100">
                  {!constraints.animate
                    ? (lang === 'en' ? 'Resume animation to stir the mist' : '继续播放动画即可扰动雾气')
                    : (lang === 'en' ? 'Move to guide · Tap to disperse · Drag to orbit' : '移动引导棱晶 · 点按震散雾气 · 拖动旋转视角')}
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

            {/* Bottom Architectural Cost HUD (desktop; the side panel repeats the numbers on small screens) */}
            <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 hidden flex-wrap items-end justify-between gap-2 xl:flex">
              <div className="flex flex-wrap gap-2">
                <StatsBadgeStrip label={isComparing ? 'A' : undefined} tech={leftTech} stats={leftStats} accent="cyan" />
                {isComparing && (
                  <StatsBadgeStrip label="B" tech={rightTech} stats={rightStats} accent="indigo" />
                )}
              </div>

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
          onLoadPortrait={leftId === 'npr/face-shadow-lab' || (isComparing && rightId === 'npr/face-shadow-lab') ? files => {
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
