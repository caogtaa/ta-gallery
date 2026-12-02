import React from 'react';
import { Bot, Cpu, FlaskConical, LayoutGrid } from 'lucide-react';
import catalogJson from './generated/catalog.json';
import { DEFAULT_CONSTRAINTS, SCENE_DEFAULT_LIGHTING } from '@shared/harness/constraints';
import type { CompareLayoutMode } from '@shared/harness/compare-engine';
import type { CatalogData, GlobalConstraints } from '@shared/types/technique';
import { ComparisonMatrix } from './components/ComparisonMatrix';
import { LabViewport } from './components/LabViewport';

const catalog = catalogJson as unknown as CatalogData;

type AppView = 'matrix' | 'lab';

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

export function App() {
  const [view, setView] = React.useState<AppView>('matrix');
  const [selectedCompareIds, setSelectedCompareIds] = React.useState<string[]>([
    'shadows/planar-shadow',
    'shadows/pcf-shadow',
  ]);

  const [leftId, setLeftId] = React.useState<string>('shadows/pcf-shadow');
  const [rightId, setRightId] = React.useState<string>('shadows/pcss-shadow');
  const [layoutMode, setLayoutMode] = React.useState<CompareLayoutMode>('split');
  const [constraints, setConstraints] = React.useState<GlobalConstraints>(DEFAULT_CONSTRAINTS);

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

  const maliBenchCount = catalog.techniques.filter((t) => Boolean(t.static_analysis?.malioc)).length;
  const cpuBenchCount = catalog.techniques.filter((t) => Boolean(t.static_analysis?.cpu_benchmark)).length;

  return (
    <div className="min-h-screen bg-[#0b0e14] text-slate-100">
      {/* Top Studio Header */}
      <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-[#0b0e14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 to-indigo-500 font-mono text-xs font-black text-slate-950 shadow-lg shadow-cyan-500/20">
              TA
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-slate-50">TA Gallery</h1>
                <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                  {catalog.categories.length} 技术面 · {catalog.techniques.length} 技巧
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                实用渲染技巧选型基准 · 同场景卷帘对比 · AI Agent 跨引擎移植协议
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-xl border border-slate-800 bg-[#10141e] p-1">
            <button
              onClick={() => setView('matrix')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                view === 'matrix'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              横向对比矩阵
            </button>
            <button
              onClick={() => setView('lab')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                view === 'lab'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              交互对比实验室
            </button>
          </nav>

          <div className="hidden items-center gap-3 text-[11px] text-slate-400 md:flex">
            <span className="inline-flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              Mali-G78: {maliBenchCount} · CPU基准: {cpuBenchCount}
            </span>
            <span className="inline-flex items-center gap-1">
              <Bot className="h-3.5 w-3.5 text-indigo-400" />
              Agent Skill: Unity URP / Burst Ready
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main>
        {view === 'matrix' ? (
          <ComparisonMatrix
            categories={catalog.categories}
            techniques={catalog.techniques}
            selectedCompareIds={selectedCompareIds}
            onToggleCompare={handleToggleCompare}
            onInspectSingle={handleInspectSingle}
            onLaunchCompare={handleLaunchCompare}
          />
        ) : (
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
    </div>
  );
}
export default App;
