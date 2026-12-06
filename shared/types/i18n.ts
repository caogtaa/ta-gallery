/** English editorial content for the catalog, kept separate from the Chinese meta.yaml sources. */

export interface EnglishCategoryText {
  title: string;
  description: string;
}

export interface EnglishExternalRepo {
  title: string;
  engine?: string;
  url?: string;
  notes: string;
}

export interface EnglishTechniqueText {
  summary: string;
  mobileTier: string;
  tbdrNotes: string;
  textureTaps: string;
  memoryNotes: string;
  gains: string;
  sacrifices: string;
  bestFor: string;
  avoidWhen: string;
  previewNote?: string;
  externalRepos?: EnglishExternalRepo[];
}

/** Shape of one `content/i18n/en/<category>.json` source file. */
export interface EnglishCategorySourceFile {
  category: EnglishCategoryText;
  techniques: Record<string, EnglishTechniqueText>;
}

/** Shape of the generated `web/src/generated/i18n.json` bundle. */
export interface EnglishCatalog {
  generated_at: string;
  categories: Record<string, EnglishCategoryText>;
  techniques: Record<string, EnglishTechniqueText>;
}
