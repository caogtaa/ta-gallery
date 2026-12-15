import React from 'react';
import { marked } from 'marked';
import { Bot, Check, Code2, Copy, Cpu, FileText, ShieldAlert } from 'lucide-react';
import type { CatalogTechnique } from '@shared/types/technique';
import { useI18n } from '../i18n';
import { buildAgentPortingPrompt, getApiBadgeClass, getMobileBadgeMeta } from '../utils/badges';

interface SpecInspectorProps {
  leftTech: CatalogTechnique;
  rightTech?: CatalogTechnique | null;
  isComparing: boolean;
}

type InspectorTab = 'spec' | 'core' | 'mobile' | 'agent';

export const SpecInspector: React.FC<SpecInspectorProps> = ({ leftTech, rightTech, isComparing }) => {
  const { t, lang, tech: techText } = useI18n();
  const [inspectSide, setInspectSide] = React.useState<'left' | 'right'>('left');
  const [tab, setTab] = React.useState<InspectorTab>('spec');
  const [activeFileIdx, setActiveFileIdx] = React.useState(0);
  const [targetEngine, setTargetEngine] = React.useState<'unity-urp' | 'ue5' | 'godot4'>('unity-urp');
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isComparing || !rightTech) setInspectSide('left');
  }, [isComparing, rightTech]);

  const activeTech = inspectSide === 'right' && rightTech ? rightTech : leftTech;
  const activeText = techText(activeTech);

  React.useEffect(() => {
    setActiveFileIdx(0);
  }, [activeTech.id]);

  const specHtml = React.useMemo(() => {
    return marked.parse(activeTech.spec_markdown, { async: false }) as string;
  }, [activeTech.spec_markdown]);

  const promptText = React.useMemo(
    () => buildAgentPortingPrompt(activeTech, targetEngine, lang),
    [activeTech, targetEngine, lang]
  );

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard API fallback ignored safely
    }
  };

  const activeCoreFile = activeTech.core_files[activeFileIdx] ?? activeTech.core_files[0];
  const mobileBadge = getMobileBadgeMeta(activeTech.mobile.suitability, lang);
  const [shader, setShader] = React.useState('');
  const reports = activeTech.shaderReports ?? [];
  const preferred = activeTech.static_analysis?.malioc;
  const mali =
    reports.find((m) => m.shader_file === shader) ??
    reports.find((m) => m.shader_file === preferred?.shader_file) ??
    reports.find((m) => m.shader_file.includes('.frag.')) ??
    reports[0] ??
    (activeTech.shaderReports ? undefined : preferred);
  const cpuProf = activeTech.cost_profile.cpu_profile;
  const cpuBench = activeTech.static_analysis?.cpu_benchmark;
  const isCpuTech = Boolean(cpuProf || cpuBench);

  return (
    <section className="border-t border-slate-800 bg-[#12100d]">
      {/* Tab Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#1a1712] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'spec', label: t('spec.tabSpec'), icon: FileText },
            {
              id: 'core',
              label: `${isCpuTech ? t('spec.tabCore') : t('spec.tabShader')} (${activeTech.core_files.length})`,
              icon: Code2,
            },
            { id: 'mobile', label: isCpuTech ? t('spec.tabMobileCpu') : t('spec.tabMobileGpu'), icon: Cpu },
            { id: 'agent', label: t('spec.tabAgent'), icon: Bot },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as InspectorTab)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/40'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {isComparing && rightTech && (
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0d0b08] p-0.5 text-xs">
            <button
              onClick={() => setInspectSide('left')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                inspectSide === 'left' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t('spec.reviewA', { title: techText(leftTech).title })}
            </button>
            <button
              onClick={() => setInspectSide('right')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                inspectSide === 'right' ? 'bg-indigo-500/20 text-indigo-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t('spec.reviewB', { title: techText(rightTech).title })}
            </button>
          </div>
        )}
      </div>

      {/* Tab Body */}
      <div className="mx-auto max-w-[1440px] p-5">
        {tab === 'spec' && (
          <div className="max-w-4xl">
            {lang === 'en' && (
              <p className="mb-4 border-l-2 border-amber-500/60 bg-amber-500/[0.07] px-3 py-2 text-xs leading-relaxed text-amber-200">
                {t('spec.originZh')}
              </p>
            )}
            <div className="ta-prose" dangerouslySetInnerHTML={{ __html: specHtml }} />
          </div>
        )}

        {tab === 'core' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {activeTech.core_files.map((file, idx) => (
                  <button
                    key={file.filename}
                    onClick={() => setActiveFileIdx(idx)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-xs transition ${
                      idx === activeFileIdx
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-[#17150f] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {file.filename}
                  </button>
                ))}
              </div>

              {activeCoreFile && (
                <button
                  onClick={() => copyText('core-code', activeCoreFile.content)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#17150f] px-2.5 py-1 text-xs text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200"
                >
                  {copiedId === 'core-code' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedId === 'core-code' ? t('spec.copyShaderDone') : t('spec.copySource')}</span>
                </button>
              )}
            </div>

            {activeCoreFile && (
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0a0806]">
                <div className="flex items-center justify-between border-b border-slate-800/80 bg-[#1a1712] px-4 py-2 font-mono text-[11px] text-slate-400">
                  <span>
                    {activeTech.paths.core_dir}/{activeCoreFile.filename}
                  </span>
                  <span className="uppercase text-cyan-400">{activeCoreFile.language}</span>
                </div>
                <pre className="max-h-[480px] overflow-auto p-4 font-mono text-xs leading-6 text-slate-200">
                  <code>{activeCoreFile.content}</code>
                </pre>
              </div>
            )}
          </div>
        )}

        {tab === 'mobile' && (
          <div className="grid gap-4 lg:grid-cols-3">
            {/* Mobile & TBDR Assessment */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-[#17150f] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">{t('spec.mobileTitle')}</h3>
                <span className={`rounded border px-2 py-0.5 text-[11px] font-medium ${mobileBadge.className}`}>
                  {mobileBadge.label}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-200">{activeText.mobileTier}</p>
              <div className="rounded-lg border border-slate-800 bg-[#0d0b08] p-3 text-xs leading-relaxed text-slate-400">
                <div className="mb-1 font-semibold text-slate-300">{t('spec.tbdr')}</div>
                {activeText.tbdrNotes}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-[#0d0b08] p-2">
                  <div className="text-slate-500">{t('spec.minApi')}</div>
                  <span className={`mt-1 inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] ${getApiBadgeClass(activeTech.backend.min_api)}`}>
                    {activeTech.backend.min_api}
                  </span>
                </div>
                <div className="rounded-lg bg-[#0d0b08] p-2">
                  <div className="text-slate-500">Overdraw / Early-Z</div>
                  <div className="mt-1 font-mono text-slate-200">
                    {activeTech.mobile.overdraw_risk} / {activeTech.mobile.early_z_impact}
                  </div>
                </div>
              </div>
            </div>

            {/* Mali Offline Compiler OR CPU Benchmark & Multi-Core Evaluation Card */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-[#17150f] p-4">
              {isCpuTech ? (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">{t('spec.cpuTitle')}</h3>
                    <span className="font-mono text-[11px] text-emerald-400">{cpuProf?.gc_alloc_per_frame_bytes ?? 0}B GC</span>
                  </div>

                  {cpuProf && (
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-lg bg-[#0d0b08] p-2">
                        <div className="text-[10px] text-slate-500">{t('spec.complexity')}</div>
                        <div className="mt-0.5 font-mono text-cyan-300">{cpuProf.complexity_big_o}</div>
                      </div>
                      <div className="rounded-lg bg-[#0d0b08] p-2">
                        <div className="text-[10px] text-slate-500">{t('spec.mem500')}</div>
                        <div className="mt-0.5 font-mono text-slate-200">
                          {cpuProf.memory_footprint_kb_at_500} KB · {cpuProf.cache_locality}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[#0d0b08] p-2">
                        <div className="text-[10px] text-slate-500">{t('spec.mt')}</div>
                        <div className="mt-0.5 font-mono text-emerald-300">{cpuProf.multithreading_friendly}</div>
                      </div>
                      <div className="rounded-lg bg-[#0d0b08] p-2">
                        <div className="text-[10px] text-slate-500">{t('spec.determinism')}</div>
                        <div className="mt-0.5 font-mono text-amber-300">{cpuProf.determinism}</div>
                      </div>
                    </div>
                  )}

                  {cpuProf?.unity_burst_speedup_est && (
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-2.5 py-2 text-[11px] text-emerald-200">
                      <strong>{t('spec.burst')}</strong>{cpuProf.unity_burst_speedup_est}
                    </div>
                  )}

                  {cpuBench ? (
                    <div className="space-y-1.5">
                      <div className="font-mono text-[10px] text-slate-400">
                        {t('spec.benchSource', { file: cpuBench.algorithm_file, runner: cpuBench.runner })}
                      </div>
                      <table className="w-full border-collapse rounded-lg bg-[#0d0b08] font-mono text-[11px]">
                        <thead>
                          <tr className="border-b border-slate-800 text-[10px] text-slate-500">
                            <th className="px-2 py-1.5 text-left">{t('spec.scale')}</th>
                            <th className="px-2 py-1.5 text-right">{t('spec.mean')}</th>
                            <th className="px-2 py-1.5 text-right">P95</th>
                            <th className="px-2 py-1.5 text-right">{t('spec.usPerAgent')}</th>
                            <th className="px-2 py-1.5 text-right">{t('spec.opsPerFrame')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {cpuBench.tiers.map((tier) => (
                            <tr key={tier.agent_count}>
                              <td className="px-2 py-1 text-slate-300">{tier.agent_count}</td>
                              <td className={`px-2 py-1 text-right ${tier.avg_ms > 2.0 ? 'text-rose-400 font-semibold' : 'text-emerald-300'}`}>
                                {tier.avg_ms.toFixed(3)}ms
                              </td>
                              <td className="px-2 py-1 text-right text-amber-300">{tier.p95_ms.toFixed(3)}ms</td>
                              <td className="px-2 py-1 text-right text-cyan-300">{tier.us_per_agent.toFixed(2)}</td>
                              <td className="px-2 py-1 text-right text-slate-400">{tier.ops_per_tick}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs leading-relaxed text-slate-500">{t('spec.cpuNoBench')}</p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">{t('spec.maliTitle')}</h3>
                    <span className="font-mono text-[11px] text-cyan-400">{mali ? mali.gpu : 'N/A'}</span>
                  </div>
                  {mali ? (
                    <>
                      {reports.length>1 && (
                        <select className="w-full rounded border border-white/15 bg-[#0d0b08] p-2 font-mono text-xs text-slate-200"
                          aria-label={lang==='en'?'Offline shader':'离线着色器'} value={mali.shader_file}
                          onChange={event=>setShader(event.target.value)}>
                          {reports.map(r=><option key={r.shader_file} value={r.shader_file}>{r.shader_file}</option>)}
                        </select>
                      )}
                      <div className="font-mono text-[11px] text-slate-400">
                        {t('spec.shaderTarget', { file: mali.shader_file, version: mali.compiler_version })}
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-lg bg-[#0d0b08] p-2.5">
                          <div className="text-[10px] text-slate-400">{lang==='en'?'Work registers':'工作寄存器'}</div>
                          <div className="mt-0.5 font-mono text-base font-bold text-cyan-300">{mali.work_registers}</div>
                        </div>
                        <div className="rounded-lg bg-[#0d0b08] p-2.5">
                          <div className="text-[10px] text-slate-500">{t('spec.aluCycles')}</div>
                          <div className="mt-0.5 font-mono text-base font-bold text-amber-300">{mali.longest_path_cycles.arithmetic}</div>
                        </div>
                        <div className="rounded-lg bg-[#0d0b08] p-2.5">
                          <div className="text-[10px] text-slate-500">{t('spec.texCycles')}</div>
                          <div className="mt-0.5 font-mono text-base font-bold text-indigo-300">{mali.longest_path_cycles.texture}</div>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        {[
                          [lang==='en'?'Uniform registers':'Uniform 寄存器',mali.uniform_registers],
                          [lang==='en'?'16-bit arithmetic':'16 位运算占比',mali.fp16_arithmetic==null?'—':mali.fp16_arithmetic+'%'],
                          [lang==='en'?'Thread occupancy':'线程占用率',mali.thread_occupancy==null?'—':mali.thread_occupancy+'%'],
                        ].map(([name,value])=><div key={name} className="rounded-lg bg-[#0d0b08] p-2 text-[10px] text-slate-400">{name}
                          <div className="font-mono text-base font-bold text-cyan-300">{value}</div>
                        </div>)}
                      </div>
                      <p className="text-[11px] text-slate-400">{lang==='en'
                        ? 'Offline estimate for this variant. The compiler reports 16-bit arithmetic share, with no FP16/FP32 register split.'
                        : '当前变体的离线分析。编译器提供 16 位运算占比，未提供 FP16 / FP32 各自的寄存器数量。'}</p>
                      <div className="space-y-1 rounded-lg border border-slate-800 bg-[#0d0b08] p-2.5 font-mono text-[11px] text-slate-300">
                        {mali.stack_spill_bytes!=null && <div>Stack spill · {mali.stack_spill_bytes} B</div>}
                        <div>Bound Pipeline: <span className="text-cyan-300">{mali.longest_path_cycles.bound}</span></div>
                        <div>Load/Store: {mali.longest_path_cycles.load_store}c · Varying: {mali.longest_path_cycles.varying}c</div>
                        <div>
                          {t('spec.stackSpill', { value: mali.stack_spilling ? t('spec.spillYes') : 'No' })} · Late ZS:{' '}
                          {mali.has_late_zs_update ? 'YES' : 'No'}
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs leading-relaxed text-slate-500">
                      {lang === 'en'
                        ? 'Offline reports cover GLSL only. For new or edited shaders run pnpm run bench:malioc --inventory --write and rebuild the catalog.'
                        : '离线报告仅覆盖 GLSL。新增或修改后可运行 pnpm run bench:malioc --inventory --write 并重建索引。'}
                    </p>
                  )}

                  <div className="space-y-1 pt-1">
                    <div className="text-[11px] font-semibold text-slate-300">{t('spec.precision')}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(activeTech.backend.precision).map(([k, v]) => (
                        <span
                          key={k}
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                            v === 'highp'
                              ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          }`}
                        >
                          {k}: {v}
                        </span>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Porting Hazards */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-[#17150f] p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <ShieldAlert className="h-4 w-4" />
                <span>{t('spec.hazards')}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeTech.porting_hazards.map((hz) => (
                  <span
                    key={hz}
                    className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-1 font-mono text-[11px] text-amber-200"
                  >
                    {hz}
                  </span>
                ))}
              </div>
              <div className="space-y-2 border-t border-slate-800 pt-3 text-xs">
                <div>
                  <span className="font-semibold text-emerald-300">{t('spec.bestFor')}</span>
                  <span className="text-slate-300">{activeText.bestFor}</span>
                </div>
                <div>
                  <span className="font-semibold text-rose-300">{t('spec.avoid')}</span>
                  <span className="text-slate-300">{activeText.avoidWhen}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'agent' && (
          <div className="max-w-4xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/[0.06] p-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-cyan-200">{t('spec.agentTitle')}</div>
                <p className="text-xs text-slate-400">{t('spec.agentLede')}</p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={targetEngine}
                  onChange={(e) => setTargetEngine(e.target.value as 'unity-urp' | 'ue5' | 'godot4')}
                  className="rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
                >
                  <option value="unity-urp">{t('spec.engineUnity')}</option>
                  <option value="ue5">{t('spec.engineUe5')}</option>
                  <option value="godot4">{t('spec.engineGodot')}</option>
                </select>
                <button
                  onClick={() => copyText('agent-prompt', promptText)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
                >
                  {copiedId === 'agent-prompt' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedId === 'agent-prompt' ? t('spec.copyPromptDone') : t('spec.copyPrompt')}</span>
                </button>
              </div>
            </div>

            <pre className="whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-[#0a0806] p-4 font-mono text-xs leading-6 text-slate-200">
              <code>{promptText}</code>
            </pre>
          </div>
        )}
      </div>
    </section>
  );
};
