import { DrawEvents } from './DrawEvents';
import type { CoverageLayer, CoverageMode } from '@shared/harness/overdraw';
import type { CatalogTechnique, RuntimeStats } from '@shared/types/technique';
import { useI18n } from '../i18n';

type Side = { tech: CatalogTechnique; stats: RuntimeStats | null };
interface Props {
  sides: Side[];
  core: boolean;
  mode: CoverageMode;
  layer: CoverageLayer;
  onLayer(layer: CoverageLayer): void;
  onCore(value: boolean): void;
  onMode(mode: CoverageMode): void;
}

function Readout({ side, label, layer }: { side: Side; label: string; layer?: CoverageLayer }) {
  const { lang } = useI18n();
  const en = lang === 'en';
  const { tech, stats } = side;
  if (tech.demo.mode === 'external-only') return null;
  const p = stats?.profile;
  const fill = p?.fill?.layer === layer ? p?.fill : undefined;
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
          {layer && (
            <span
              title={
                en
                  ? '1 − depth-tested layers / geometry layers. Estimated from the same frame, without discard.'
                  : '1 − 深度测试层数 / 几何覆盖层数。同帧估算，两者均忽略 discard。'
              }
            >
              {en ? 'Depth rejection (est.)' : '深度剔除估算'}{' '}
              <b>
                {!fill
                  ? '…'
                  : fill.depthSavings === undefined
                    ? '—'
                    : (fill.savingsLowerBound ? '≥' : '') + (100 * fill.depthSavings).toFixed(1) + '%'}
              </b>
            </span>
          )}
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
            {p.textureBytes !== undefined && (
              <span className="ml-2">
                ≈ {(p.textureBytes / 1048576).toFixed(2)} MiB{p.unknownTextures ? ' + ?' : ''}
              </span>
            )}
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
          {layer &&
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
        <span>{en ? 'Collecting frame…' : '采样中…'}</span>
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

export function ProfileBar({ sides, core, mode, layer, onCore, onMode, onLayer }: Props) {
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
        {!sides.some((s) => s.tech.id === 'post-processing/depth-cost') && (
          <a
            href={`?view=lab&mode=single&lang=${en ? 'en' : 'zh'}&tech=post-processing/depth-cost`}
            className="px-2 text-cyan-200 hover:underline"
          >
            {en ? 'Overdraw lab' : 'Overdraw 实验'}
          </a>
        )}
        {mode !== 'off' && (
          <select
            className="ml-1 rounded border border-white/15 bg-[#191b21] px-2 py-1 text-cyan-200"
            aria-label={en ? 'Overdraw metric' : 'Overdraw 统计方式'}
            value={layer}
            onChange={(e) => onLayer(e.target.value as CoverageLayer)}
          >
            <option value="geometry">{en ? 'Geometry' : '几何覆盖'}</option>
            <option value="depth">{en ? 'Depth-tested' : '深度测试'}</option>
            <option value="visible">{en ? 'Visible · discard' : '可见片元 · discard'}</option>
          </select>
        )}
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
            <p>
              {en
                ? 'WebGL event rows are sampled Three submissions. Storage counts unique sampled textures including mip levels. Unknown sizes show + ?. Driver overhead, CPU copies and unsampled attachments are excluded.'
                : '绘制事件按采样帧记录 Three 提交。容量按本帧采样纹理去重并累计 mip，未知项显示 + ?。不含驱动开销、CPU 副本和未采样附件。'}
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
                ? 'Geometry ignores depth and discard. Depth-tested restores depth tests, writes and prepasses, still ignoring discard. Visible also applies discard. Transparent layers and later occluded draws can count.'
                : '几何覆盖忽略深度和 discard。深度测试恢复深度比较、写入及预绘，仍忽略颜色 Pass 的 discard。可见片元再保留 discard，含透明叠层和后来被覆盖的片元。'}
            </p>
            <p>
              {en
                ? 'Estimated rejection = 1 − depth-tested fill / geometry fill. Cutout holes may write depth in this comparison. This does not measure Early-Z or shader invocations. — means no coverage or saturated depth counts.'
                : '深度剔除估算 = 1 − 深度测试填充 / 几何填充。此时裁剪孔洞也可能写深度。结果不等于硬件 Early-Z 命中率或着色器调用次数。无覆盖或深度计数饱和时显示 —。'}
            </p>
            <p>
              {en
                ? 'Screen color draws only. Coverage measures touched pixels. Fill averages layers per viewport pixel, capped at 120. Low-resolution replay affects FPS but runs outside GPU queries.'
                : '只累计屏幕颜色绘制。覆盖率为触及的像素比例，填充为每屏幕像素平均层数，120 层封顶。低分辨率重绘在 GPU 计时区间外，仍会影响 FPS。'}
            </p>
          </div>
        </details>
      </div>
      {sides.map(
        (side, i) =>
          side.stats?.profile?.events && (
            <DrawEvents key={side.tech.id + i} id={side.tech.id} en={en} profile={side.stats.profile} />
          ),
      )}
      {sides.map((side, i) => (
        <Readout
          key={i}
          side={side}
          label={sides.length === 1 ? '' : i ? 'B' : 'A'}
          layer={mode === 'off' ? undefined : layer}
        />
      ))}
    </div>
  );
}
