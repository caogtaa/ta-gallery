import { useState } from 'react';
import type { FrameProfile } from '@shared/types/technique';

export function DrawEvents({ profile: p, en, id }: { profile: FrameProfile; en: boolean; id: string }) {
  const [open, setOpen] = useState(false);
  const [saved, pin] = useState<FrameProfile>();
  const frame = saved ?? p;
  const events = frame.events;
  const change = (p.events?.length ?? 0) - (events?.length ?? 0);
  const delta = (p.textureBytes ?? 0) - (frame.textureBytes ?? 0);
  const changed =
    open && saved
      ? (p.events?.filter((e, i) => JSON.stringify(e) !== JSON.stringify(events?.[i])).length ?? 0)
      : 0;
  if (!events) return null;
  function download() {
    const rows = [
      [
        'Pass',
        'Target',
        'Size',
        'Object',
        'Shader',
        'Instances',
        'Triangles',
        'ZTest',
        'ZWrite',
        'Blend',
        'Textures',
      ],
      ...events!.map((e) => [
        e.pass,
        e.target,
        e.size,
        e.object,
        e.shader,
        e.instances,
        e.triangles,
        e.test,
        e.write,
        e.blend,
        e.textures,
      ]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((x) => {
            const v = String(x);
            return '"' + (/^[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    link.download = id.replace('/', '-') + '-' + (frame.coreOnly ? 'core' : 'full') + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <details
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="relative border-t border-white/10 px-4 text-slate-300"
    >
      <summary className="cursor-pointer py-1 text-cyan-200">
        {en ? 'Draw events' : '绘制事件'} · {id} · {events.length}{' '}
        {saved ? (en ? '(snapshot)' : '（快照）') : ''}
      </summary>
      {open && (
        <div className="mb-2 max-h-56 overflow-auto">
          <div className="flex items-center gap-3 py-1">
            <button className="text-amber-200" onClick={() => pin(saved ? undefined : p)}>
              {saved ? (en ? 'Live' : '恢复实时') : en ? 'Freeze list' : '冻结列表'}
            </button>
            <button className="text-cyan-200" onClick={download}>
              {en ? 'Export CSV' : '导出 CSV'}
            </button>
            <span>
              {en ? 'Sampled texture storage (estimate)' : '采样纹理容量估算'}{' '}
              {((frame.textureBytes ?? 0) / 1048576).toFixed(2)} MiB {frame.unknownTextures ? ' + ?' : ''}
            </span>
          </div>
          {saved && (
            <div className="pb-2 text-amber-200">
              {en ? 'Live vs snapshot' : '实时相对快照'} · {en ? 'Events' : '事件数'} {change >= 0 ? '+' : ''}
              {change} · {en ? 'Changed rows (by order)' : '按顺序变化的行'} {changed + Math.max(0, -change)} ·{' '}
              {en ? 'Texture estimate' : '纹理估算'} {delta >= 0 ? '+' : ''}
              {Math.abs(delta) < 1024
                ? delta + ' B'
                : Math.abs(delta) < 1048576
                  ? (delta / 1024).toFixed(2) + ' KiB'
                  : (delta / 1048576).toFixed(2) + ' MiB'}
            </div>
          )}
          <table className="w-full whitespace-nowrap text-left font-mono text-[10px]">
            <thead className="sticky top-0 bg-slate-800">
              <tr>
                {[
                  'Pass',
                  'RT',
                  'Size',
                  'Object',
                  'Shader',
                  'Inst',
                  'Tri',
                  'Z test/write',
                  'Blend',
                  'Textures',
                ].map((t) => (
                  <th key={t} className="pr-3">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map((e, i) => (
                <tr key={i} className="border-t border-white/5">
                  {[
                    e.pass,
                    e.target,
                    e.size,
                    e.object,
                    e.shader,
                    e.instances,
                    e.triangles,
                    e.test + '/' + e.write,
                    e.blend,
                    e.textures,
                  ].map((v, k) => (
                    <td key={k} className="pr-3">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
