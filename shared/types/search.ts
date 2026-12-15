interface SearchText {
  id: string;
  title: string;
  title_en: string;
  keywords: string[];
}

export type SearchEntry = SearchText & (
  | { kind: 'category' }
  | { kind: 'technique'; parent: string }
  | { kind: 'external'; url: string; parent?: string }
);
