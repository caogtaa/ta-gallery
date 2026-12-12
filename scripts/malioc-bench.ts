import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import type { MaliocMetrics, TechniqueMeta } from '../shared/types/technique.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CATEGORIES_DIR = path.join(ROOT, 'categories');

const args = process.argv.slice(2);
const shouldWrite = args.includes('--write');
const gpuFlagIdx = args.indexOf('--core');
const targetGpu = gpuFlagIdx !== -1 && args[gpuFlagIdx + 1] ? args[gpuFlagIdx + 1] : 'Mali-G78';

interface MaliocJson {
  shaders?: Array<{
    hardware?: { core?: string };
    properties?: Array<{ name: string; value: unknown }>;
    variants?: Array<{
      properties?: Array<{ name: string; value: unknown }>;
      performance?: {
        pipelines?: string[];
        shortest_path_cycles?: { cycle_count?: Array<number | null>; bound_pipelines?: Array<string | null> };
        longest_path_cycles?: { cycle_count?: Array<number | null>; bound_pipelines?: Array<string | null> };
        total_cycles?: { cycle_count?: Array<number | null>; bound_pipelines?: Array<string | null> };
      };
    }>;
  }>;
  producer?: { version?: number[] };
}

function checkMaliocVersion(): string | null {
  try {
    const out = execFileSync('malioc', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const match = out.match(/v(\d+\.\d+\.\d+)/);
    return match ? `v${match[1]}` : out.trim().split('\n')[0];
  } catch {
    return null;
  }
}

function extractCycles(
  pipelines: string[],
  counts: Array<number | null>,
  bound: Array<string | null>,
  suffix = ''
): { arithmetic: number; load_store: number; texture: number; varying: number; bound: string } {
  const map = new Map<string, number>();
  pipelines.forEach((p, idx) => map.set(p.toLowerCase(), Number(((counts[idx] ?? 0) || 0).toFixed(2))));

  // Valhall reports arith_fma/arith_cvt/arith_sfu; Bifrost/Midgard report arithmetic/arith_total.
  const arithmetic =
    map.get('arithmetic') ??
    map.get('arith_total') ??
    Math.max(
      map.get('arith_fma') ?? 0,
      map.get('arith_cvt') ?? 0,
      map.get('arith_sfu') ?? 0,
      map.get('fma') ?? 0,
      map.get('cvt') ?? 0,
      map.get('sfu') ?? 0
    );

  const cleanBound = bound.filter((b): b is string => Boolean(b)).join('/') || 'unknown';

  return {
    arithmetic: Number(arithmetic.toFixed(2)),
    load_store: map.get('load_store') ?? 0,
    texture: map.get('texture') ?? 0,
    varying: map.get('varying') ?? 0,
    bound: suffix ? `${cleanBound}${suffix}` : cleanBound,
  };
}

function analyzeFragmentShader(shaderAbsPath: string, shaderRelName: string, gpu: string, version: string): MaliocMetrics | null {
  try {
    const raw = execFileSync('malioc', ['--format', 'json', '--fragment', '--core', gpu, shaderAbsPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(raw) as MaliocJson;
    const shaderEntry = parsed.shaders?.[0];
    const variant = shaderEntry?.variants?.[0];
    if (!variant?.performance) return null;

    const props = new Map<string, unknown>();
    for (const p of shaderEntry?.properties ?? []) {
      props.set(p.name, p.value);
    }
    for (const p of variant.properties ?? []) {
      props.set(p.name, p.value);
    }

    const pipelines = variant.performance.pipelines ?? [];
    const shortest = variant.performance.shortest_path_cycles;
    const longest = variant.performance.longest_path_cycles;
    const total = variant.performance.total_cycles;
    const hasStaticLongest =
      Array.isArray(longest?.cycle_count) && longest.cycle_count.some((v) => typeof v === 'number');

    return {
      gpu,
      compiler_version: version,
      shader_file: shaderRelName,
      work_registers: Number(props.get('work_registers_used') ?? 0),
      uniform_registers: Number(props.get('uniform_registers_used') ?? 0),
      stack_spilling: Boolean(props.get('has_stack_spilling') ?? false),
      has_late_zs_update: Boolean(props.get('uses_late_zs_update') ?? props.get('has_late_zs_update') ?? false),
      shortest_path_cycles: extractCycles(
        pipelines,
        shortest?.cycle_count ?? [],
        shortest?.bound_pipelines ?? []
      ),
      longest_path_cycles: hasStaticLongest
        ? extractCycles(pipelines, longest?.cycle_count ?? [], longest?.bound_pipelines ?? [])
        : extractCycles(
            pipelines,
            total?.cycle_count ?? [],
            total?.bound_pipelines ?? [],
            ' (dynamic-loop/iter)'
          ),
    };
  } catch (err) {
    console.warn(`[malioc] Failed to compile ${shaderAbsPath}: ${(err as Error).message}`);
    return null;
  }
}

function pickPrimaryFragmentShader(coreDir: string): string | null {
  if (!fs.existsSync(coreDir)) return null;
  const frags = fs.readdirSync(coreDir).filter((f) => f.endsWith('.frag.glsl')).sort();
  if (frags.length === 0) return null;
  // Prefer primary full-screen / main surface receiver shaders over offscreen helper passes
  const priority = frags.find(
    (f) =>
      f.includes('apply') ||
      f.includes('receive') ||
      f.includes('raymarch') ||
      f.includes('kuwahara') ||
      f.includes('screen-outline') ||
      f.includes('anime-npr') ||
      f.includes('fractal-dither') ||
      f.includes('tonemapping-lut') ||
      f.includes('bloom-upsample') ||
      f.includes('ssao-gtao') ||
      f.includes('image-blur-resolve') ||
      f.includes('glitch-art') ||
      f.includes('pixelize') ||
      f.includes('edge-detection') ||
      f.includes('vignette') ||
      f === 'fxaa.frag.glsl' ||
      f.includes('linear-splat') ||
      f.includes('height-blend') ||
      f.includes('triplanar-terrain') ||
      f.includes('stochastic-terrain') ||
      f.includes('clipmap-cdlod') ||
      f.includes('alpha-card') ||
      f.includes('blade-grass') ||
      f.includes('trampling-grass') ||
      f.includes('tree-canopy') ||
      f.includes('pixel-grass') ||
      f.includes('octahedral-impostor') ||
      f.includes('mobile-water') ||
      f.includes('wind-waker-water') ||
      f.includes('depth-water') ||
      f.includes('gerstner-ocean') ||
      f.includes('projected-grid') ||
      f.includes('underwater-post') ||
      f.includes('ripple-water') ||
      f.includes('fluid-surface') ||
      f.includes('box-cubemap') ||
      f.includes('sh-gi') ||
      f.includes('splitsum-ibl') ||
      f.includes('ssr-trace') ||
      f.includes('ssgi-trace') ||
      f.includes('gradient-sky') ||
      f.includes('rayleigh-mie') ||
      f.includes('sky-apply') ||
      f.includes('parallax-clouds') ||
      f.includes('cloud-raymarch') ||
      f.includes('soft-particles') ||
      f.includes('flipbook-mv') ||
      f.includes('dissolve-burn') ||
      f.includes('heat-distortion') ||
      f.includes('screen-space-decal')
  );
  if (priority) return priority;
  const nonHelper = frags.find(
    (f) =>
      !f.includes('depth-pass') &&
      !f.includes('depth-prepass') &&
      !f.includes('normal-pass') &&
      !f.includes('structure-tensor') &&
      !f.includes('inject') &&
      !f.includes('accumulate') &&
      !f.includes('bilateral-blur') &&
      !f.includes('coc-pass') &&
      !f.includes('tonemap-luma')
  );
  return nonHelper ?? frags[0];
}

function main() {
  const version = checkMaliocVersion();
  if (!version) {
    console.log('[malioc-bench] Arm Mali Offline Compiler (`malioc`) not found on PATH.');
    console.log('[malioc-bench] Skipping static shader analysis (optional step).');
    process.exit(0);
  }

  console.log(`[malioc-bench] Using malioc ${version} targeting ${targetGpu} (write=${shouldWrite})`);

  const catDirs = fs
    .readdirSync(CATEGORIES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const catName of catDirs) {
    const catDir = path.join(CATEGORIES_DIR, catName);
    const techDirs = fs
      .readdirSync(catDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);

    for (const techName of techDirs) {
      const techDir = path.join(catDir, techName);
      const coreDir = path.join(techDir, 'core');
      const metaPath = path.join(techDir, 'meta.yaml');
      const fragFile = pickPrimaryFragmentShader(coreDir);
      if (!fragFile || !fs.existsSync(metaPath)) continue;

      const metrics = analyzeFragmentShader(
        path.join(coreDir, fragFile),
        `core/${fragFile}`,
        targetGpu,
        version
      );
      if (!metrics) continue;

      console.log(
        `  [${catName}/${techName}] ${fragFile} -> regs=${metrics.work_registers}, spill=${metrics.stack_spilling}, ` +
          `longest=(ALU:${metrics.longest_path_cycles.arithmetic}, Tex:${metrics.longest_path_cycles.texture}, LS:${metrics.longest_path_cycles.load_store}, bound:${metrics.longest_path_cycles.bound})`
      );

      if (shouldWrite) {
        const doc = YAML.parseDocument(fs.readFileSync(metaPath, 'utf8'));
        const metaObj = doc.toJS() as TechniqueMeta;
        if (!metaObj.static_analysis) {
          doc.set('static_analysis', { malioc: metrics });
        } else {
          doc.setIn(['static_analysis', 'malioc'], metrics);
        }
        fs.writeFileSync(metaPath, doc.toString(), 'utf8');
      }
    }
  }
}

main();
