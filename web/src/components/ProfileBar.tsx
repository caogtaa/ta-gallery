import type { CoverageMode } from '@shared/harness/overdraw';
import type { CatalogTechnique, RuntimeStats } from '@shared/types/technique';
import { useI18n } from '../i18n';

type Side = { tech: CatalogTechnique; stats: RuntimeStats | null };
interface Props {
  sides: Side[];
  core: boolean;
  mode: CoverageMode;
  onCore(value: boolean): void;
  onMode(mode: CoverageMode): void;
}

function Readout({ side, label, sampling }: { side: Side; label: string; sampling: boolean }) {
  const { lang } = useI18n();
  const en = lang === 'en';
  const { tech, stats } = side;
  if (tech.demo.mode === 'external-only') return null;
  const p = stats?.profile;
  const fill = p?.fill;
  const gpu = !p?.timerSupported
    ? en
      ? 'Unavailable'
      : '不支持计时'
    : p.gpuMs === null
      ? '…'
      : p.gpuMs.toFixed(2) + ' ms';
  return (
    <div className="flex h-9 items-center gap-x-2.5 overflow-x-auto whitespace-nowrap px-4 font-mono [scrollbar-width:thin] text-[11px] text-slate-400 [&_b]:font-medium [&_b]:text-slate-100">
      {label && <span className={label === 'A' ? 'text-cyan-300' : 'text-indigo-300'}>{label}</span>}
      {p && stats ? (
        <>
          <span
            className="text-cyan-300"
            title={(p.native ? 'timestamp-query' : 'EXT_disjoint_timer_query_webgl2') + ' · ≤30 samples'}
          >
            GPU Frame Time <strong>{gpu}</strong>
            {p.native ? ' · WebGPU' : ''}
          </span>
          <span className={p.coreOnly ? 'text-amber-300' : 'text-slate-400'}>
            {p.coreOnly
              ? p.frozenInputs
                ? en
                  ? 'Core · frozen inputs'
                  : '核心 · 输入冻结'
                : en
                  ? 'Core'
                  : '仅核心'
              : p.canIsolate
                ? en
                  ? 'Full scene'
                  : '完整场景'
                : en
                  ? 'Full · inseparable'
                  : '完整 · 无独立辅助层'}
          </span>
          <span>
            Pass <b>{stats.passes}</b>
          </span>
          <span>
            DC <b>{stats.drawCalls}</b>
          </span>
          <span>
            Tri <b>{stats.triangles.toLocaleString()}</b>
          </span>
          <span
            title={
              en ? 'Unique sampled textures including RT attachments' : '去重采样纹理，括号内为其中的 RT 附件'
            }
          >
            {en ? 'Textures' : '纹理'} <b>{p.textures}</b> ({p.sampledTargets} RT)
          </span>
          <span title={en ? 'Render targets read or written this frame' : '本帧读写的独立目标'}>
            RT <b>{stats.activeRtCount}</b>
          </span>
          {!p.frozenInputs && (
            <span>
              {en ? 'RT est.' : 'RT 估算'} <b>{stats.estimatedRtBandwidthMb.toFixed(2)}</b> MiB/f
            </span>
          )}
          {stats.shadowMapRes && (
            <span>
              SM <b>{stats.shadowMapRes}²</b>
            </span>
          )}
          {sampling &&
            (fill ? (
              <>
                <span>
                  {en ? 'Coverage' : '覆盖率'} <b>{(100 * fill.coverage).toFixed(1)}%</b>
                </span>
                <span>
                  {en ? 'Fill' : '填充'}{' '}
                  <b>
                    {fill.saturated ? '≥' : ''}
                    {fill.layers.toFixed(2)}×
                  </b>{' '}
                  · {fill.saturated ? '≥' : ''}
                  {((p.pixels * fill.layers) / 1e6).toFixed(2)} MP/f
                </span>
                <span>
                  {en ? 'Peak' : '峰值'}{' '}
                  <b>
                    {fill.peak}
                    {fill.saturated ? '+' : ''}×
                  </b>
                </span>
              </>
            ) : (
              <span>{en ? 'Sampling…' : '采样中…'}</span>
            ))}
        </>
      ) : (
        <span>{en?'Collecting frame…':'采样中…'}</span>
      )}
      {stats?.cpuStepMs !== undefined && (
        <span>
          CPU <b>{stats.cpuStepMs.toFixed(2)} ms</b> · P95 {stats.cpuP95Ms?.toFixed(2) ?? '—'} ms ·{' '}
          {stats.activeAgents} {en ? 'agents' : '智能体'} · {stats.cpuOpsLabel}
        </span>
      )}
    </div>
  );
}

export function ProfileBar({ sides, core, mode, onCore, onMode }: Props) {
  const en = useI18n().lang === 'en';
  const available = sides.some((s) => s.stats?.profile);
  const canIsolate = sides.some((s) => s.stats?.profile?.canIsolate);
  if (sides.every((s) => s.tech.demo.mode === 'external-only')) return null;
  const button =
    'rounded px-2 py-1 disabled:opacity-40 aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-200 hover:bg-white/5';
  return (
    <div className="min-w-0 shrink-0 border-b border-white/10 bg-[#121316] text-[11px] text-slate-300">
      <div className="flex flex-wrap items-center gap-1 px-3 pt-1.5">
        <button
          className={button}
          disabled={!canIsolate && !core}
          aria-pressed={core}
          onClick={() => onCore(!core)}
        >
          {en ? 'Core only' : '仅核心效果'}
        </button>
        <span className="mx-1 h-3 border-l border-white/20" />
        {(['off', 'sample', 'heat'] as const).map((key, i) => (
          <button
            key={key}
            className={button}
            disabled={!available && key !== 'off'}
            aria-pressed={key === mode}
            onClick={() => onMode(key)}
          >
            {(en ? ['Render', 'Fill rate', 'Overdraw'] : ['正常渲染', '屏幕填充率', 'Overdraw 热力图'])[i]}
          </button>
        ))}
        {mode === 'heat' &&
          ['1', '2', '3–4', '5–8', '9+'].map((v, i) => (
            <span key={v} className="ml-2 inline-flex items-center gap-1 font-mono">
              <i
                className="h-2 w-2 rounded-sm"
                style={{ background: ['#1f5ed6', '#0dccC4', '#d4e847', '#ff7d14', '#ff1f4a'][i] }}
              />
              {v}×
            </span>
          ))}
        <details className="group relative ml-auto text-slate-400">
          <summary className="cursor-pointer px-2 hover:text-white">{en ? 'Counters' : '统计口径'}</summary>
          <div className="absolute right-0 z-40 mt-2 w-[min(340px,80vw)] space-y-2 rounded-lg border border-white/15 bg-[#191b21] p-4 leading-relaxed text-slate-300 shadow-xl">
            <p>
              {en
                ? 'GPU Frame Time averages up to 30 valid timer queries per view, including offscreen work. Disjoint samples are discarded. No CPU substitution.'
                : 'GPU Frame Time 为每侧最近最多 30 次有效计时的均值，包含离屏绘制。丢弃计时异常的样本，扩展不可用时不以 CPU 耗时代替。'}
            </p>
            <p>
              {en
                ? 'WebGL Pass counts Three render submissions. Textures include sampled RT attachments. RT counts distinct read/write targets. Bandwidth is the demo estimate.'
                : 'WebGL 的 Pass 统计 Three 渲染提交。纹理按采样对象去重，含括号中的 RT 附件。RT 按本帧读写的离屏目标去重。带宽沿用案例公式估算。'}
            </p>
            {sides.some((s) => s.stats?.profile?.native) && (
              <p>
                {en
                  ? 'WebGPU counts native compute and render passes, color and depth attachments, excluding the WebGL presentation copy. GPU time spans the first through last native pass.'
                  : 'WebGPU 统计原生计算和渲染 Pass，颜色与深度附件分别计数。计时从首个原生 Pass 到最后一个，不含 WebGL 展示拷贝。'}
              </p>
            )}
            <p>
              {en
                ? 'Core hides tagged props. Effects needing scene color or depth capture inputs once. Switch back to refresh.'
                : '仅核心效果会隐藏标记的场景物件。依赖颜色或深度的案例保留首帧输入，切换回完整场景可刷新。'}
            </p>
            <p>
              {en
                ? 'Screen replay excludes offscreen passes and depth rejection. Coverage counts touched pixels. Fill counts all layers per viewport pixel, capped at 16. Sampling affects FPS, outside GPU timing.'
                : '仅对屏幕颜色绘制做低分辨率重绘，保留 discard，忽略深度遮挡和离屏绘制。覆盖率为触及的像素占比，填充为每屏幕像素平均层数，16 层封顶。调试重绘影响 FPS，位于 GPU 计时区间外。'}
            </p>
          </div>
        </details>
      </div>
      {sides.map((side, i) => (
        <Readout
          key={i}
          side={side}
          label={sides.length === 1 ? '' : i ? 'B' : 'A'}
          sampling={mode !== 'off'}
        />
      ))}
    </div>
  );
}
