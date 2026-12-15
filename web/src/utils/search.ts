import index from '../../../agent/search-index.json';
import type { SearchEntry } from '@shared/types/search';

const entries = index as SearchEntry[];
export const searchById = new Map(entries.map(e => [e.id, e]));

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}*]+/gu, '');
}

function fields(entry: SearchEntry) {
  return [entry.title, entry.title_en, ...entry.keywords, entry.id,
    ...(entry.kind === 'external' ? [new URL(entry.url).hostname] : [])];
}

const rows = entries.map(entry => {
  const own = fields(entry);
  const parent = 'parent' in entry && entry.parent ? searchById.get(entry.parent) : undefined;
  const values = parent ? [...own, ...fields(parent)] : own;
  const words = own.flatMap(text => text.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  return {entry, values, words, keys: values.map(normalize), ownCount: own.length};
});

// Tolerate one inserted, deleted, replaced or transposed letter in a word.
// Restrict this to longer Latin words so short tags like GI and AA stay precise.
function nearWord(word: string, query: string) {
  if (Math.abs(word.length - query.length) > 1) return false;
  let i = 0;
  while (i < word.length && word[i] === query[i]) i++;
  if (word.length !== query.length) {
    return word.length > query.length
      ? word.slice(i + 1) === query.slice(i)
      : word.slice(i) === query.slice(i + 1);
  }
  return word.slice(i + 1) === query.slice(i + 1) ||
    (word[i] === query[i + 1] && word[i + 1] === query[i] && word.slice(i + 2) === query.slice(i + 2));
}

// Allow a missing character inside a Chinese phrase, e.g. 体雾 → 体积雾.
function skippedCharacter(key: string, term: string) {
  for (let i = 1; i < term.length; i++) {
    const start = key.indexOf(term.slice(0,i));
    if (start >= 0 && key.startsWith(term.slice(i), start+i+1)) return true;
  }
  return false;
}

export function searchGallery(query: string) {
  const terms = [...new Set(query.trim().split(/\s+/).map(normalize).filter(Boolean))];
  if (!terms.length) return [];
  return rows.flatMap(({entry, values, words, keys, ownCount}) => {
    let score = 0;
    const matched = new Set<string>();
    for (const term of terms) {
      let best = 0, hit = -1;
      const chinese = /^\p{Script=Han}{2,12}$/u.test(term);
      for (const [i, key] of keys.entries()) {
        let points = key === term ? 100 : key.startsWith(term) ? 82 : key.includes(term) ? 65 : 0;
        if (!points && chinese && i < ownCount && skippedCharacter(key, term)) points = 40;
        if (!points) continue;
        if (i >= ownCount) points *= .5;
        else if (i < 2) points += 8;
        if (points > best) { best = points; hit = i; }
      }
      if (!best && /^[a-z]{4,}$/.test(term) && words.some(word => nearWord(word,term))) best = 36;
      if (!best) return [];
      score += best;
      if (entry.keywords.includes(values[hit])) matched.add(values[hit]);
    }
    const keywords = [...new Set([...matched, ...entry.keywords])];
    return [{entry, keywords, score}];
  }).sort((a,b) => b.score - a.score);
}
