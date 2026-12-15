import React from 'react';
import { ArrowRight, ArrowUpRight, Globe, Layers, Search, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { searchById, searchGallery } from '../utils/search';
import { techOrCoverShot } from '../utils/shots';
import type { CatalogTechnique } from '@shared/types/technique';

interface Props {
  techniques: CatalogTechnique[];
  onInspectSingle: (id: string) => void;
  onJumpToCategory: (id: string) => void;
}

const suggestions = ['foliage/round-tuft-grass', 'sky-clouds', 'shader01'].flatMap(id => {
  const entry = searchById.get(id);
  return entry ? [{entry, keywords: entry.keywords}] : [];
});

export function GallerySearch({techniques, onInspectSingle, onJumpToCategory}: Props) {
  const {t, lang} = useI18n();
  const [query, setQuery] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const shots = React.useMemo(() => new Map(techniques.map(tech => [tech.id, techOrCoverShot(tech)])), [techniques]);
  const results = React.useMemo(() => query.trim() ? searchGallery(query) : suggestions, [query]);

  React.useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      input.current?.focus();
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  function reveal() {
    setOpen(true);
    setActive(0);
    // Keep space for suggestions below the input on short screens.
    const box = input.current?.getBoundingClientRect();
    if (box) {
      const space = Math.min(window.innerHeight * .4, 352) + 70;
      const offset = box.top < 120 ? box.top - 120 : Math.max(0, box.bottom + space - window.innerHeight);
      if (offset) window.scrollBy({top: offset, behavior: 'instant'});
    }
  }

  function change(value: string) {
    setQuery(value);
    setActive(0);
    setOpen(true);
    if (list.current) list.current.scrollTop = 0;
  }

  function handleKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      input.current?.blur();
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      list.current?.querySelectorAll<HTMLElement>('[role=option]')[active]?.click();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) return reveal();
      if (!results.length) return;
      const next = (active + (event.key === 'ArrowUp' ? -1 : 1) + results.length) % results.length;
      setActive(next);
      list.current?.children[next]?.scrollIntoView({block: 'nearest'});
    }
  }

  return (
    <div className="relative z-30 mt-6 max-w-[33rem]" role="search"
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <div className="flex h-12 items-center gap-3 border border-ink/40 bg-[#fcfaf5] px-4 focus-within:border-rust focus-within:ring-1 focus-within:ring-rust">
        <Search size={18} aria-hidden className="shrink-0 text-rust" />
        <input ref={input} role="combobox" aria-expanded={open} aria-autocomplete="list"
          aria-controls={open ? id : undefined} aria-activedescendant={open && results[active] ? id+'-'+active : undefined}
          aria-label={t('search.placeholder')} placeholder={t('search.placeholder')} autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base outline-none! placeholder:text-ink-2 sm:text-sm"
          value={query} onFocus={reveal} onChange={e => change(e.target.value)} onKeyDown={handleKey} />
        {query ? (
          <button type="button" aria-label={t('search.clear')} className="p-1 text-ink-2 hover:text-rust"
            onMouseDown={e => e.preventDefault()} onClick={() => { change(''); input.current?.focus(); }}>
            <X size={16} />
          </button>
        ) : <kbd aria-hidden className="hidden border border-rule px-2 font-mono text-xs leading-5 text-ink-3 sm:block">/</kbd>}
      </div>
      {open && (
        <div className="absolute inset-x-0 top-full mt-1 border border-rule bg-[#fcfaf5] shadow-[0_16px_40px_-16px_rgba(26,24,21,.32)]">
          <div role="status" className="border-b border-rule px-4 py-2 text-xs text-ink-2">
            {!query.trim() ? t('search.suggest') : results.length ? t('search.count',{n: results.length}) : t('search.empty')}
          </div>
          <div id={id} ref={list} role="listbox" aria-label={t('search.placeholder')}
            className="max-h-[min(40dvh,22rem)] overflow-y-auto overscroll-contain divide-y divide-rule/60">
            {results.map(({entry, keywords}, i) => {
              const external = entry.kind === 'external';
              const labels = lang === 'en' ? keywords.filter(k => !/\p{Script=Han}/u.test(k)) : keywords;
              const attrs = {
                id: id+'-'+i, role: 'option', tabIndex: -1, 'aria-selected': i===active,
                className: 'flex w-full items-center gap-3 px-4 py-3 text-left ' + (active===i ? 'bg-rust-soft' : 'hover:bg-paper'),
                onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
              };
              const content = <>
                {external ? <Globe size={18} className="shrink-0 text-rust" aria-hidden /> :
                  entry.kind==='category' ? <Layers size={18} className="shrink-0 text-ink-2" aria-hidden /> :
                  <img className="hidden h-8 w-11 shrink-0 object-cover sm:block" alt="" loading="lazy" src={shots.get(entry.id)} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{lang==='zh' ? entry.title : entry.title_en}</span>
                  <span className="mt-0.5 block truncate text-xs text-ink-2">
                    {external && new URL(entry.url).hostname + ' · '}{labels.slice(0,4).join(' · ')}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[11px] text-rust">
                  {t(`search.${entry.kind}`)}
                  {external ? <ArrowUpRight size={15} aria-hidden /> : <ArrowRight size={15} aria-hidden />}
                </span>
              </>;
              return external ? (
                <a key={entry.id} {...attrs} href={entry.url} target="_blank" rel="noopener noreferrer">{content}</a>
              ) : (
                <button key={entry.id} {...attrs} type="button" onClick={() => {
                  input.current?.blur();
                  if (entry.kind === 'category') onJumpToCategory(entry.id);
                  else onInspectSingle(entry.id);
                }}>{content}</button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
