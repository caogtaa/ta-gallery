import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import YAML from 'yaml';
import type { CategoryMeta, TechniqueMeta } from '../shared/types/technique.ts';
import type { EnglishCategorySourceFile, EnglishTechniqueText } from '../shared/types/i18n.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CATEGORIES_DIR = path.join(ROOT, 'categories');
const SHARED_ASSETS_DIR = path.join(ROOT, 'shared', 'assets');
const I18N_DIR = path.join(ROOT, 'content', 'i18n', 'en');

const ENGLISH_TECHNIQUE_FIELDS: Array<keyof EnglishTechniqueText> = [
  'summary',
  'mobileTier',
  'tbdrNotes',
  'textureTaps',
  'memoryNotes',
  'gains',
  'sacrifices',
  'bestFor',
  'avoidWhen',
];

const MIB = 1024 * 1024;
const MAX_TECHNIQUE_BINARY_BYTES = 2 * MIB;
const MAX_SHARED_ASSETS_BYTES = 16 * MIB;
const TEXT_EXTENSIONS = new Set(['.yaml', '.yml', '.md', '.glsl', '.wgsl', '.hlsl', '.txt', '.ts', '.tsx', '.cs', '.json']);

function getDirBinarySize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += getDirBinarySize(fullPath);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTENSIONS.has(ext)) {
        total += fs.statSync(fullPath).size;
      }
    }
  }
  return total;
}

function main() {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const categorySchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'category.schema.json'), 'utf8'));
  const techniqueSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'technique.schema.json'), 'utf8'));

  const validateCategory = ajv.compile<CategoryMeta>(categorySchema);
  const validateTechnique = ajv.compile<TechniqueMeta>(techniqueSchema);

  const errors: string[] = [];
  const allTechniques = new Map<string, TechniqueMeta>();
  const allCategories = new Set<string>();

  if (!fs.existsSync(CATEGORIES_DIR)) {
    console.error('[validate] Missing categories/ directory.');
    process.exit(1);
  }

  const categoryDirs = fs
    .readdirSync(CATEGORIES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  if (categoryDirs.length === 0) {
    errors.push('No categories found under categories/.');
  }

  for (const catName of categoryDirs) {
    const catDir = path.join(CATEGORIES_DIR, catName);
    const catYamlPath = path.join(catDir, '_category.yaml');

    if (!fs.existsSync(catYamlPath)) {
      errors.push(`Category "${catName}" is missing _category.yaml`);
      continue;
    }

    let catMeta: CategoryMeta;
    try {
      catMeta = YAML.parse(fs.readFileSync(catYamlPath, 'utf8')) as CategoryMeta;
    } catch (err) {
      errors.push(`Failed to parse ${catYamlPath}: ${(err as Error).message}`);
      continue;
    }

    if (!validateCategory(catMeta)) {
      errors.push(`Invalid ${catYamlPath}: ${ajv.errorsText(validateCategory.errors)}`);
      continue;
    }

    if (catMeta.id !== catName) {
      errors.push(`Category id "${catMeta.id}" does not match folder name "${catName}"`);
    }
    allCategories.add(catMeta.id);

    const techDirs = fs
      .readdirSync(catDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);

    for (const techName of techDirs) {
      const techDir = path.join(catDir, techName);
      const expectedId = `${catName}/${techName}`;
      const metaPath = path.join(techDir, 'meta.yaml');
      const specPath = path.join(techDir, 'spec.md');
      const coreDir = path.join(techDir, 'core');

      if (!fs.existsSync(metaPath)) {
        errors.push(`[${expectedId}] Missing meta.yaml`);
        continue;
      }
      if (!fs.existsSync(specPath) || fs.statSync(specPath).size === 0) {
        errors.push(`[${expectedId}] Missing or empty spec.md`);
      }
      if (!fs.existsSync(coreDir) || fs.readdirSync(coreDir).length === 0) {
        errors.push(`[${expectedId}] Missing or empty core/ directory`);
      }

      let meta: TechniqueMeta;
      try {
        meta = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as TechniqueMeta;
      } catch (err) {
        errors.push(`[${expectedId}] Failed to parse meta.yaml: ${(err as Error).message}`);
        continue;
      }

      if (!validateTechnique(meta)) {
        errors.push(`[${expectedId}] Invalid meta.yaml: ${ajv.errorsText(validateTechnique.errors)}`);
        continue;
      }

      if (meta.id !== expectedId) {
        errors.push(`[${expectedId}] meta.id "${meta.id}" must match "${expectedId}"`);
      }
      if (meta.category !== catName) {
        errors.push(`[${expectedId}] meta.category "${meta.category}" must match "${catName}"`);
      }

      if (meta.demo.mode !== 'external-only') {
        if (!meta.demo.entry) {
          errors.push(`[${expectedId}] demo.entry is required when demo.mode is "${meta.demo.mode}"`);
        } else {
          const entryPath = path.resolve(techDir, meta.demo.entry);
          if (!fs.existsSync(entryPath)) {
            errors.push(`[${expectedId}] demo.entry file not found: ${meta.demo.entry}`);
          }
        }
      }

      const binBytes = getDirBinarySize(techDir);
      if (binBytes > MAX_TECHNIQUE_BINARY_BYTES) {
        errors.push(
          `[${expectedId}] Binary assets size (${binBytes} bytes) exceeds ${MAX_TECHNIQUE_BINARY_BYTES / MIB} MiB cap.`
        );
      }

      allTechniques.set(meta.id, meta);
    }
  }

  // Validate cross-references
  for (const [id, meta] of allTechniques.entries()) {
    if (meta.tradeoffs.fallback_to && !allTechniques.has(meta.tradeoffs.fallback_to)) {
      errors.push(`[${id}] tradeoffs.fallback_to references unknown id "${meta.tradeoffs.fallback_to}"`);
    }
    if (meta.tradeoffs.upgrade_to && !allTechniques.has(meta.tradeoffs.upgrade_to)) {
      errors.push(`[${id}] tradeoffs.upgrade_to references unknown id "${meta.tradeoffs.upgrade_to}"`);
    }
  }

  // Validate English editorial coverage (content/i18n/en/*.json)
  if (!fs.existsSync(I18N_DIR)) {
    errors.push('Missing content/i18n/en/ directory — the English edition has no content.');
  } else {
    const englishFiles = new Map<string, EnglishCategorySourceFile>();
    for (const filename of fs.readdirSync(I18N_DIR).filter((f) => f.endsWith('.json'))) {
      const categoryId = filename.replace(/\.json$/, '');
      try {
        englishFiles.set(
          categoryId,
          JSON.parse(fs.readFileSync(path.join(I18N_DIR, filename), 'utf8')) as EnglishCategorySourceFile
        );
      } catch (err) {
        errors.push(`Failed to parse content/i18n/en/${filename}: ${(err as Error).message}`);
      }
    }

    for (const categoryId of allCategories) {
      const source = englishFiles.get(categoryId);
      if (!source) {
        errors.push(`[i18n] Missing content/i18n/en/${categoryId}.json`);
        continue;
      }
      if (!source.category?.title?.trim()) {
        errors.push(`[i18n] ${categoryId}.json is missing category.title`);
      }
      if (!source.category?.description?.trim()) {
        errors.push(`[i18n] ${categoryId}.json is missing category.description`);
      }
    }

    for (const [id, meta] of allTechniques.entries()) {
      const source = englishFiles.get(meta.category);
      const entry = source?.techniques?.[id];
      if (!entry) {
        errors.push(`[i18n] Missing English entry for technique "${id}" in ${meta.category}.json`);
        continue;
      }
      for (const field of ENGLISH_TECHNIQUE_FIELDS) {
        const value = entry[field];
        if (typeof value !== 'string' || value.trim().length === 0) {
          errors.push(`[i18n] "${id}" is missing non-empty field "${field}"`);
        }
      }
      if (meta.demo.preview_note && !entry.previewNote?.trim()) {
        errors.push(`[i18n] "${id}" has a demo.preview_note but no English previewNote`);
      }
      if (meta.demo.external_repos.length > 0) {
        if (!entry.externalRepos || entry.externalRepos.length !== meta.demo.external_repos.length) {
          errors.push(
            `[i18n] "${id}" must provide ${meta.demo.external_repos.length} English externalRepos entries`
          );
        } else {
          entry.externalRepos.forEach((repo, index) => {
            if (!repo.title?.trim() || !repo.notes?.trim()) {
              errors.push(`[i18n] "${id}" externalRepos[${index}] needs non-empty title and notes`);
            }
          });
        }
      }
    }

    // Flag orphan English entries that no longer match a catalog technique.
    for (const [categoryId, source] of englishFiles.entries()) {
      for (const id of Object.keys(source.techniques ?? {})) {
        if (!allTechniques.has(id)) {
          errors.push(`[i18n] ${categoryId}.json contains orphan technique "${id}"`);
        }
      }
    }
  }

  // Validate shared assets cap
  const sharedBytes = getDirBinarySize(SHARED_ASSETS_DIR);
  if (sharedBytes > MAX_SHARED_ASSETS_BYTES) {
    errors.push(
      `shared/assets binary size (${sharedBytes} bytes) exceeds ${MAX_SHARED_ASSETS_BYTES / MIB} MiB cap.`
    );
  }

  if (errors.length > 0) {
    console.error(`\n[validate] FAILED with ${errors.length} error(s):`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `[validate] OK — ${allCategories.size} category(ies), ${allTechniques.size} technique(s), shared assets ${(sharedBytes / MIB).toFixed(2)} / ${MAX_SHARED_ASSETS_BYTES / MIB} MiB.`
  );
}

main();
