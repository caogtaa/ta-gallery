export type Lang = 'zh' | 'en';

export const LANG_STORAGE_KEY = 'tagallery.lang';

export const isLang = (value: string | null): value is Lang => value === 'zh' || value === 'en';
