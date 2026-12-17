import fs from 'node:fs';
import { shaderHash } from './shader-source.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import search from '../content/search.json';
import type { SearchEntry } from '../shared/types/search.ts';
import type {
  CatalogData,
  CatalogTechnique,
  CategoryMeta,
  CoreShaderFile,
  MaliocMetrics,
  TechniqueMeta,
} from '../shared/types/technique.ts';
import type { EnglishCatalog, EnglishCategorySourceFile } from '../shared/types/i18n.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CATEGORIES_DIR = path.join(ROOT, 'categories');
const PORTING_DIR = path.join(ROOT, 'porting-guides');
const I18N_DIR = path.join(ROOT, 'content', 'i18n', 'en');
const AGENT_INDEX_PATH = path.join(ROOT, 'agent', 'index.json');
const SEARCH_INDEX_PATH = path.join(ROOT, 'agent', 'search-index.json');
const WEB_CATALOG_PATH = path.join(ROOT, 'web', 'src', 'generated', 'catalog.json');
const WEB_I18N_PATH = path.join(ROOT, 'web', 'src', 'generated', 'i18n.json');

function detectShaderLanguage(filename: string): CoreShaderFile['language'] {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.glsl') || lower.endsWith('.vert') || lower.endsWith('.frag')) return 'glsl';
  if (lower.endsWith('.wgsl')) return 'wgsl';
  if (lower.endsWith('.hlsl') || lower.endsWith('.hlsl.txt')) return 'hlsl';
  if (lower.endsWith('.ts') || lower.endsWith('.ts.txt')) return 'ts';
  if (lower.endsWith('.cs') || lower.endsWith('.cs.txt')) return 'cs';
  return 'txt';
}

function readPortingGuides() {
  if (!fs.existsSync(PORTING_DIR)) return [];
  return fs
    .readdirSync(PORTING_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((filename) => {
      const fullPath = path.join(PORTING_DIR, filename);
      const content = fs.readFileSync(fullPath, 'utf8');
      const headingMatch = content.match(/^#\s+(.+)$/m);
      return {
        id: filename.replace(/\.md$/, ''),
        title: headingMatch ? headingMatch[1].trim() : filename,
        path: `porting-guides/${filename}`,
      };
    });
}

function readEnglishCatalog(): EnglishCatalog {
  const categories: EnglishCatalog['categories'] = {};
  const techniques: EnglishCatalog['techniques'] = {};

  if (fs.existsSync(I18N_DIR)) {
    const files = fs
      .readdirSync(I18N_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    for (const filename of files) {
      const categoryId = filename.replace(/\.json$/, '');
      const source = JSON.parse(
        fs.readFileSync(path.join(I18N_DIR, filename), 'utf8')
      ) as EnglishCategorySourceFile;
      if (source.category) categories[categoryId] = source.category;
      Object.assign(techniques, source.techniques ?? {});
    }
  }

  return { generated_at: new Date().toISOString(), categories, techniques };
}

function buildSearchIndex(categories: CategoryMeta[], techniques: CatalogTechnique[]) {
  const aliases: Record<string, string[]> = search.aliases;
  const entries: SearchEntry[] = [];
  for (const {id, title, title_en} of categories) {
    entries.push({kind: 'category', id, title, title_en, keywords: aliases[id] ?? [id]});
  }
  for (const {id, title, title_en, category, tags} of techniques) {
    const keywords = [...new Set([...(aliases[id] ?? []), ...tags])];
    entries.push({kind: 'technique', id, parent: category, title, title_en, keywords});
  }
  for (const key of Object.keys(aliases)) {
    if (!entries.some(e => e.id === key)) throw new Error('Unknown search alias target ' + key);
  }
  for (const {lessons, ...site} of search.sites) {
    if (new URL(site.url).protocol !== 'https:') throw new Error('Invalid search URL ' + site.url);
    entries.push({kind: 'external', ...site});
    for (const {slug, ...lesson} of lessons) {
      if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('Invalid lesson slug ' + slug);
      entries.push({
        kind: 'external', id: site.id + '/' + slug, parent: site.id,
        url: new URL('lessons/' + slug + '/', site.url).href, ...lesson,
      });
    }
  }
  if (new Set(entries.map(e => e.id)).size !== entries.length) throw new Error('Duplicate search ID');
  return entries;
}

function compareCategories(a: string, b: string) {
  return Number(a === '3dgs') - Number(b === '3dgs') || a.localeCompare(b);
}

function main() {
  const reports: Record<string, { hash: string; reports: MaliocMetrics[] }> =
    JSON.parse(fs.readFileSync(path.join(ROOT, 'content/shader-metrics.json'), 'utf8'));
  const categories: CategoryMeta[] = [];
  const techniques: CatalogTechnique[] = [];

  const categoryDirs = fs
    .readdirSync(CATEGORIES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(compareCategories);

  for (const catName of categoryDirs) {
    const catDir = path.join(CATEGORIES_DIR, catName);
    const catYamlPath = path.join(catDir, '_category.yaml');
    if (!fs.existsSync(catYamlPath)) continue;

    const catMeta = YAML.parse(fs.readFileSync(catYamlPath, 'utf8')) as CategoryMeta;
    categories.push(catMeta);

    const techDirs = fs
      .readdirSync(catDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const techName of techDirs) {
      const techDir = path.join(catDir, techName);
      const metaPath = path.join(techDir, 'meta.yaml');
      const specPath = path.join(techDir, 'spec.md');
      const coreDir = path.join(techDir, 'core');

      if (!fs.existsSync(metaPath) || !fs.existsSync(specPath)) continue;

      const meta = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as TechniqueMeta;
      const specMarkdown = fs.readFileSync(specPath, 'utf8');

      const coreFiles: CoreShaderFile[] = fs.existsSync(coreDir)
        ? fs
            .readdirSync(coreDir)
            .filter((f) => fs.statSync(path.join(coreDir, f)).isFile())
            .sort()
            .map((filename) => ({
              filename,
              language: detectShaderLanguage(filename),
              content: fs.readFileSync(path.join(coreDir, filename), 'utf8'),
            }))
        : [];

      // Keep the displayed WGSL identical to the composed module sent to WebGPU.
      for (const file of coreFiles) {
        if (file.filename.endsWith('.wgsl') && file.content.startsWith('// @include study.wgsl')) {
          const shared = fs.readFileSync(path.join(ROOT, 'shared/harness/study.wgsl'), 'utf8');
          file.content = shared + '\n' + file.content;
        }
      }
      const relBase = `categories/${catName}/${techName}`;
      techniques.push({
        ...meta,
        shaderReports: coreFiles.flatMap(file => {
          const row = reports[meta.id + '/' + file.filename];
          if (!row) return [];
          const hash = shaderHash(CATEGORIES_DIR, meta.id + '/' + file.filename, file.content);
          return row.hash === hash ? row.reports : [];
        }),
        spec_markdown: specMarkdown,
        core_files: coreFiles,
        paths: {
          meta: `${relBase}/meta.yaml`,
          spec: `${relBase}/spec.md`,
          core_dir: `${relBase}/core`,
          demo: meta.demo.entry ? `${relBase}/${meta.demo.entry.replace(/^\.\//, '')}` : null,
        },
      });
    }
  }

  techniques.sort((a, b) => {
    if (a.category !== b.category) return compareCategories(a.category, b.category);
    return (a.order ?? 999) - (b.order ?? 999) || a.id.localeCompare(b.id);
  });

  const portingGuides = readPortingGuides();
  const generatedAt = new Date().toISOString();

  // 1. Full catalog for static web app
  const webCatalog: CatalogData = {
    generated_at: generatedAt,
    categories,
    techniques,
    porting_guides: portingGuides,
  };
  fs.mkdirSync(path.dirname(WEB_CATALOG_PATH), { recursive: true });
  fs.writeFileSync(WEB_CATALOG_PATH, JSON.stringify(webCatalog, null, 2), 'utf8');

  // 1b. English editorial content bundle (UI copy lives in web/src/i18n)
  const englishCatalog = readEnglishCatalog();
  fs.mkdirSync(path.dirname(WEB_I18N_PATH), { recursive: true });
  fs.writeFileSync(WEB_I18N_PATH, JSON.stringify(englishCatalog, null, 2), 'utf8');

  // 2. Ultra-compact routing index for AI Agents (minimizes token usage)
  const agentIndex = {
    schema_version: '1.0',
    generated_at: generatedAt,
    porting_guides: portingGuides,
    categories: categories.map((c) => ({
      id: c.id,
      title: c.title,
      title_en: c.title_en,
      decision_guide: c.decision_guide,
    })),
    techniques: techniques.map((t) => ({
      id: t.id,
      title: t.title,
      title_en: t.title_en,
      category: t.category,
      tags: t.tags,
      min_api: t.backend.min_api,
      webgl_support: t.backend.webgl_support,
      required_features: t.backend.required_features,
      mobile_suitability: t.mobile.suitability,
      extra_passes: t.cost_profile.extra_passes,
      texture_taps: t.cost_profile.texture_taps_per_pixel,
      alu_level: t.cost_profile.alu_level,
      bandwidth_level: t.cost_profile.bandwidth_level,
      malioc_gpu: t.static_analysis?.malioc?.gpu ?? null,
      malioc_longest_bound: t.static_analysis?.malioc?.longest_path_cycles.bound ?? null,
      cpu_level: t.cost_profile.cpu_profile?.cpu_level ?? null,
      cpu_complexity: t.cost_profile.cpu_profile?.complexity_big_o ?? null,
      gc_alloc_bytes: t.cost_profile.cpu_profile?.gc_alloc_per_frame_bytes ?? null,
      multithreading_friendly: t.cost_profile.cpu_profile?.multithreading_friendly ?? null,
      cpu_bench_500_ms:
        t.static_analysis?.cpu_benchmark?.tiers.find((p) => p.agent_count === 500)?.avg_ms ?? null,
      gains: t.tradeoffs.gains,
      sacrifices: t.tradeoffs.sacrifices,
      fallback_to: t.tradeoffs.fallback_to,
      upgrade_to: t.tradeoffs.upgrade_to,
      porting_hazards: t.porting_hazards,
      demo_mode: t.demo.mode,
      paths: {
        meta: t.paths.meta,
        spec: t.paths.spec,
        core_files: t.core_files.map((f) => `${t.paths.core_dir}/${f.filename}`),
      },
    })),
  };

  fs.mkdirSync(path.dirname(AGENT_INDEX_PATH), { recursive: true });
  const searchEntries = buildSearchIndex(categories, techniques);
  fs.writeFileSync(SEARCH_INDEX_PATH, JSON.stringify(searchEntries, null, 2) + '\n', 'utf8');
  fs.writeFileSync(AGENT_INDEX_PATH, JSON.stringify(agentIndex, null, 2), 'utf8');

  const agentKb = (fs.statSync(AGENT_INDEX_PATH).size / 1024).toFixed(2);
  console.log(
    `[build-index] Generated agent/index.json (${agentKb} KB) and web/src/generated/catalog.json (${techniques.length} techniques).`
  );
}

main();
