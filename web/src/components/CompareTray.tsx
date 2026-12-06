import type { CatalogTechnique } from '@shared/types/technique';
import { useI18n } from '../i18n';
import { techOrCoverShot } from '../utils/shots';

export function CompareTray({
  techniques,
  selectedCompareIds,
  onToggleCompare,
  onLaunchCompare,
}: {
  techniques: CatalogTechnique[];
  selectedCompareIds: string[];
  onToggleCompare: (id: string) => void;
  onLaunchCompare: (leftId: string, rightId: string) => void;
}) {
  const { t, tech: techText } = useI18n();

  if (selectedCompareIds.length === 0) return null;
  const chosen = selectedCompareIds
    .map((id) => techniques.find((tech) => tech.id === id))
    .filter(Boolean) as CatalogTechnique[];

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-[#fbf8f1]/95 px-4 py-3 shadow-[0_-18px_40px_-30px_rgba(26,24,21,0.6)] backdrop-blur">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-3 gap-y-2">
        <span className="w-full shrink-0 font-mono text-[9px] tracking-[0.16em] text-ink-3 uppercase sm:w-auto">
          {t('tray.label', { n: chosen.length })}
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {chosen.map((tech, i) => {
            const text = techText(tech);
            return (
              <span key={tech.id} className="flex min-w-0 flex-1 items-center gap-2 border border-rule bg-paper px-1.5 py-1 sm:flex-none">
                <img src={techOrCoverShot(tech)} alt="" className="h-7 w-11 shrink-0 object-cover" />
                <span className="hidden max-w-[9rem] truncate text-[11px] text-ink sm:block">{text.title}</span>
                <span className="font-mono text-[9px] text-rust">{i === 0 ? 'A' : 'B'}</span>
                <button
                  onClick={() => onToggleCompare(tech.id)}
                  aria-label={t('tray.remove', { title: text.title })}
                  className="px-0.5 text-[13px] leading-none text-ink-3 hover:text-rust"
                >
                  ×
                </button>
              </span>
            );
          })}
          {chosen.length === 1 && (
            <span className="hidden border border-dashed border-rule px-3 py-2 font-mono text-[9px] tracking-[0.08em] text-ink-3 uppercase sm:inline">
              {t('tray.addAnother')}
            </span>
          )}
        </div>
        <button
          disabled={chosen.length !== 2}
          onClick={() => chosen.length === 2 && onLaunchCompare(chosen[0].id, chosen[1].id)}
          className="inline-flex h-9 shrink-0 items-center gap-2 bg-ink px-4 text-[12px] font-medium text-paper transition hover:bg-rust disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-ink-3"
        >
          {t('tray.start')} <span aria-hidden>→</span>
        </button>
      </div>
    </div>
  );
}
