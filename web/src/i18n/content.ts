import type { EnglishCatalog } from '@shared/types/i18n';
import type { CatalogTechnique, CategoryMeta } from '@shared/types/technique';
import type { Lang } from './lang';
import englishJson from '../generated/i18n.json';

export const englishCatalog = englishJson as unknown as EnglishCatalog;

export interface ExternalRepoView {
  title: string;
  engine?: string;
  url?: string;
  notes: string;
}

export interface TechniqueTextView {
  title: string;
  summary: string;
  mobileTier: string;
  tbdrNotes: string;
  textureTaps: string;
  memoryNotes: string;
  gains: string;
  sacrifices: string;
  bestFor: string;
  avoidWhen: string;
  previewNote: string;
  externalRepos: ExternalRepoView[];
}

export function categoryText(
  category: CategoryMeta,
  lang: Lang
): { title: string; description: string } {
  if (lang === 'en') {
    const english = englishCatalog.categories[category.id];
    return {
      title: english?.title || category.title_en || category.title,
      description: english?.description || category.description,
    };
  }
  return { title: category.title, description: category.description };
}

export function techniqueText(tech: CatalogTechnique, lang: Lang): TechniqueTextView {
  if (lang === 'en') {
    const english = englishCatalog.techniques[tech.id];
    return {
      title: tech.title_en || tech.title,
      summary: english?.summary || tech.summary,
      mobileTier: english?.mobileTier || tech.mobile.tier_guidance,
      tbdrNotes: english?.tbdrNotes || tech.mobile.tbdr_notes,
      textureTaps: english?.textureTaps || tech.cost_profile.texture_taps_per_pixel,
      memoryNotes: english?.memoryNotes || tech.cost_profile.memory_notes || '',
      gains: english?.gains || tech.tradeoffs.gains,
      sacrifices: english?.sacrifices || tech.tradeoffs.sacrifices,
      bestFor: english?.bestFor || tech.tradeoffs.best_for,
      avoidWhen: english?.avoidWhen || tech.tradeoffs.avoid_when,
      previewNote: english?.previewNote || tech.demo.preview_note || '',
      externalRepos: (english?.externalRepos ?? tech.demo.external_repos).map((repo) => ({
        title: repo.title,
        engine: repo.engine,
        url: repo.url,
        notes: repo.notes,
      })),
    };
  }

  return {
    title: tech.title,
    summary: tech.summary,
    mobileTier: tech.mobile.tier_guidance,
    tbdrNotes: tech.mobile.tbdr_notes,
    textureTaps: tech.cost_profile.texture_taps_per_pixel,
    memoryNotes: tech.cost_profile.memory_notes ?? '',
    gains: tech.tradeoffs.gains,
    sacrifices: tech.tradeoffs.sacrifices,
    bestFor: tech.tradeoffs.best_for,
    avoidWhen: tech.tradeoffs.avoid_when,
    previewNote: tech.demo.preview_note ?? '',
    externalRepos: tech.demo.external_repos.map((repo) => ({
      title: repo.title,
      engine: repo.engine,
      url: repo.url,
      notes: repo.notes,
    })),
  };
}
