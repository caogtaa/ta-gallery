import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createProceduralSkyBackdrop, type ProceduralSkyBackdrop } from './fog-sky';
import { applyBoxProjectionUv } from '@shared/harness/shader-utils';
import terrainPropsGlbUrl from '../assets/terrain/props.glb?url';
import terrainStoneTexUrl from '../assets/terrain/stone.jpg?url';
import terrainWoodTexUrl from '../assets/terrain/wood.jpg?url';

export const TERRAIN_SIZE = 64.0;
export const TERRAIN_HALF_SIZE = TERRAIN_SIZE * 0.5;
export const TERRAIN_MAX_HEIGHT = 16.0;
export const HEIGHTMAP_RES = 256;
export const LAYER_TEX_RES = 256;

export interface SharedTerrainAssets {
  heightNormalTex: THREE.DataTexture; // RGBA16F: R = height / TERRAIN_MAX_HEIGHT, GBA = worldNormal * 0.5 + 0.5
  splatTex: THREE.DataTexture; // RGBA8: R = grass, G = cobble road, B = cliff rock, A = snow
  albedoHeight: [THREE.DataTexture, THREE.DataTexture, THREE.DataTexture, THREE.DataTexture];
  normalRough: [THREE.DataTexture, THREE.DataTexture, THREE.DataTexture, THREE.DataTexture];
}

// ---------------------------------------------------------------------------
// Deterministic Hash & Periodic / World Noise Utilities
// ---------------------------------------------------------------------------

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash2(ix: number, iy: number, seed = 0): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
  return fract(n);
}

function valueNoise2D(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function fbmWorld(x: number, z: number, octaves = 4, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 19.3);
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum;
}

// Periodic value noise for seamlessly tileable procedural PBR textures (period P)
function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const wrap = (k: number) => ((k % period) + period) % period;
  const x0 = wrap(ix);
  const x1 = wrap(ix + 1);
  const y0 = wrap(iy);
  const y1 = wrap(iy + 1);

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(u, v, p, seed + i * 13.7);
    norm += amp;
    p *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

// Tileable Voronoi cellular distance (F1, F2, cellId) for crisp rounded cobblestones
function periodicVoronoi(u: number, v: number, cells: number, seed: number): { f1: number; f2: number; cellId: number } {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  let f1 = 10.0;
  let f2 = 10.0;
  let cellId = 0.0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = (((ix + dx) % cells) + cells) % cells;
      const cy = (((iy + dy) % cells) + cells) % cells;
      const jx = 0.14 + 0.72 * hash2(cx, cy, seed);
      const jy = 0.14 + 0.72 * hash2(cx, cy, seed + 53.1);
      const rx = dx + jx - fx;
      const ry = dy + jy - fy;
      const dist = Math.hypot(rx, ry);
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
        cellId = hash2(cx, cy, seed + 109.7);
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }
  return { f1, f2, cellId };
}

// ---------------------------------------------------------------------------
// Canonical Terrain Heightfield & Splatmap (`terrain-ridge`)
// ---------------------------------------------------------------------------

export function roadCenterX(z: number): number {
  return -1.4 + Math.sin(z * 0.135 + 0.45) * 3.8 + Math.cos(z * 0.07) * 1.1;
}

/**
 * Deterministic Alpine Canyon & Meadow Ridge heightfield (`x, z in [-32, +32]`, `y in [0, 16]`).
 * Crafted to place ALL 4 terrain diagnostic landmarks in the default camera view:
 * 1. Foreground/midground winding cobblestone road through rolling meadow (Height-Blend vs Linear Splat!)
 * 2. Dramatic 75°–82° terraced right-side basalt cliff wall + left rocky spur (Triplanar vs Planar UV!)
 * 3. Sweeping open grassy/rocky valley plateau (Hex/Simplex Anti-Tiling vs Periodic Grid!)
 * 4. High alpine snow-capped ridge & ledges (4-layer splatting + GPU Clipmap/CDLOD LOD rings!)
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const warpX = (fbmWorld(x * 0.06, z * 0.06, 3, 11) - 0.5) * 4.2;
  const warpZ = (fbmWorld(x * 0.06 + 7.3, z * 0.06 - 4.1, 3, 29) - 0.5) * 4.2;

  // 1. Broad rolling valley floor & foothills (ideal macro-tiling visibility)
  let h = 1.65 + (fbmWorld((x + warpX) * 0.048, (z + warpZ) * 0.048, 4, 3) - 0.35) * 3.4;
  h += (fbmWorld(x * 0.14, z * 0.14, 3, 17) - 0.5) * 0.75;

  // 2. Dramatic Right-Side Sheer Basalt Cliff Wall & Mesa (75°–80° slope facing camera!)
  const cliffEdgeX = 5.4 + Math.sin(z * 0.16) * 2.2 + (fbmWorld(x * 0.11, z * 0.11, 3, 41) - 0.5) * 2.8;
  const cliffZMask = smoothstep(16.5, 9.5, z) * smoothstep(-27.0, -16.0, z);
  const rightCliffRise = smoothstep(cliffEdgeX - 0.9, cliffEdgeX + 1.35, x) * cliffZMask;
  // Two terraced geological shelves accentuate cliff triplanar strata
  const shelf2 = smoothstep(cliffEdgeX + 5.8, cliffEdgeX + 7.6, x) * cliffZMask;
  h += rightCliffRise * 6.9 + shelf2 * 3.1;

  // 3. Left-Side Canyon Spur & Rocky Outcrop
  const leftEdgeX = -10.8 + Math.cos(z * 0.14) * 2.4 + (fbmWorld(x * 0.1, z * 0.1, 3, 67) - 0.5) * 2.4;
  const leftZMask = smoothstep(12.0, 4.0, z) * smoothstep(-28.0, -15.0, z);
  const leftCliffRise = smoothstep(leftEdgeX + 1.2, leftEdgeX - 1.3, x) * leftZMask;
  h += leftCliffRise * 6.4;

  // 4. Far Alpine Mountain Backdrop Ridge (snow-capped skyline at z < -12)
  const backRidge = smoothstep(-9.0, -25.5, z);
  const peaks = 0.55 + 0.45 * Math.sin(x * 0.19 + 0.8) + (fbmWorld(x * 0.09, z * 0.09, 4, 83) - 0.3) * 1.15;
  h += backRidge * Math.max(peaks, 0.15) * 7.8;

  // 5. Gently flatten and recess the winding foreground/midground cobblestone road
  const roadDist = Math.abs(x - roadCenterX(z));
  const roadLenMask = smoothstep(-15.0, -7.0, z) * smoothstep(30.0, 22.0, z);
  const roadFlat = (1.0 - smoothstep(1.2, 3.8, roadDist)) * roadLenMask;
  const targetRoadY = 1.9 + smoothstep(18.0, -12.0, z) * 1.45;
  h = lerp(h, targetRoadY, roadFlat * 0.72);

  // Subtle high-frequency geological crag detail on steep/high areas
  const microRock = (fbmWorld(x * 0.32, z * 0.32, 2, 101) - 0.5) * 0.45 * smoothstep(3.5, 9.0, h);
  h += microRock;

  return clamp(h, 0.2, TERRAIN_MAX_HEIGHT - 0.2);
}

export function sampleTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.22;
  const hL = sampleTerrainHeight(x - eps, z);
  const hR = sampleTerrainHeight(x + eps, z);
  const hD = sampleTerrainHeight(x, z - eps);
  const hU = sampleTerrainHeight(x, z + eps);
  return out.set(hL - hR, 2.0 * eps, hD - hU).normalize();
}

/**
 * Computes normalized 4-layer splatmap weights:
 * R = Alpine Meadow Grass, G = Cobblestone Road, B = Stratified Cliff Rock, A = Alpine Snow
 */
export function sampleSplatWeights(
  x: number,
  z: number,
  y: number,
  normal: THREE.Vector3
): [number, number, number, number] {
  const nBreakup = fbmWorld(x * 0.13, z * 0.13, 3, 211);

  // Layer 1: Winding Cobblestone Road with generous transition verge for Height-Blend showcase!
  const roadDist = Math.abs(x - roadCenterX(z));
  const roadLenMask = smoothstep(-14.0, -5.0, z) * smoothstep(31.0, 24.0, z);
  const roadNoise = (nBreakup - 0.5) * 1.1;
  let wRoad = (1.0 - smoothstep(1.15, 3.65, roadDist + roadNoise)) * roadLenMask * smoothstep(0.62, 0.85, normal.y);

  // Layer 2: Steep Cliff Rock (slope-driven + rocky plateau outcrops)
  const slopeRock = smoothstep(0.86, 0.55, normal.y);
  const altitudeRock = smoothstep(5.8, 8.8, y) * smoothstep(0.42, 0.72, nBreakup);
  let wRock = clamp(slopeRock * 1.15 + altitudeRock * 0.75, 0.0, 1.0);

  // Layer 3: Alpine Snow on high peaks & flat upper mesa rims
  const snowAlt = smoothstep(7.8, 10.6, y + (nBreakup - 0.5) * 2.2);
  const snowSlope = smoothstep(0.48, 0.74, normal.y);
  let wSnow = snowAlt * snowSlope;

  // Priority suppression so cliffs stay rocky and snow caps high ledges cleanly
  wRoad *= 1.0 - smoothstep(0.45, 0.85, wRock);
  wSnow *= 1.0 - smoothstep(0.68, 0.96, slopeRock);

  // Layer 0: Meadow Grass fills remaining valley & rolling plateau
  let wGrass = clamp(1.0 - Math.max(wRoad, Math.max(wRock, wSnow)), 0.0, 1.0);
  // Keep gentle grass presence along road transition so Height-Blend crevices shine
  if (wRoad > 0.02 && wRoad < 0.96 && wRock < 0.4) {
    wGrass = Math.max(wGrass, (1.0 - wRoad) * 0.95);
  }

  const sum = wGrass + wRoad + wRock + wSnow + 1e-5;
  return [wGrass / sum, wRoad / sum, wRock / sum, wSnow / sum];
}

// ---------------------------------------------------------------------------
// Procedural Tileable PBR Layer Synthesis (Albedo+Height & Normal+Roughness)
// ---------------------------------------------------------------------------

function buildPbrLayerTextures(
  size: number,
  normalStrength: number,
  evalTexel: (u: number, v: number) => { r: number; g: number; b: number; h: number; rough: number }
): { albedoHeight: THREE.DataTexture; normalRough: THREE.DataTexture } {
  const count = size * size;
  const ahData = new Uint8Array(count * 4);
  const nrData = new Uint8Array(count * 4);
  const heights = new Float32Array(count);
  const roughs = new Float32Array(count);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const idx = y * size + x;
      const t = evalTexel(u, v);
      ahData[idx * 4 + 0] = Math.round(clamp(t.r, 0, 1) * 255);
      ahData[idx * 4 + 1] = Math.round(clamp(t.g, 0, 1) * 255);
      ahData[idx * 4 + 2] = Math.round(clamp(t.b, 0, 1) * 255);
      ahData[idx * 4 + 3] = Math.round(clamp(t.h, 0, 1) * 255);
      heights[idx] = clamp(t.h, 0, 1);
      roughs[idx] = clamp(t.rough, 0.08, 1.0);
    }
  }

  // Derive tileable tangent-space normal map via periodic central differences
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const idx = y * size + x;

      const dX = (heights[y * size + xp] - heights[y * size + xm]) * normalStrength;
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * normalStrength;
      const len = Math.hypot(-dX, -dY, 1.0);
      const nx = -dX / len;
      const ny = -dY / len;
      const nz = 1.0 / len;

      nrData[idx * 4 + 0] = Math.round((nx * 0.5 + 0.5) * 255);
      nrData[idx * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nrData[idx * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nrData[idx * 4 + 3] = Math.round(roughs[idx] * 255);
    }
  }

  const configureRepeat = (tex: THREE.DataTexture) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  };

  const albedoHeight = configureRepeat(new THREE.DataTexture(ahData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType));
  const normalRough = configureRepeat(new THREE.DataTexture(nrData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType));
  return { albedoHeight, normalRough };
}

let cachedAssets: SharedTerrainAssets | null = null;

/**
 * Lazily generates and caches all immutable procedural terrain textures (0 KB binary assets).
 * Safe to share simultaneously across Split-Curtain Left/Right runtimes on the same WebGLRenderer.
 */
export function getSharedTerrainAssets(): SharedTerrainAssets {
  if (cachedAssets) return cachedAssets;

  // 1. Heightmap + World Normal (RGBA16F — guaranteed LinearFilter in core WebGL2!)
  const hmData = new Uint16Array(HEIGHTMAP_RES * HEIGHTMAP_RES * 4);
  const spData = new Uint8Array(HEIGHTMAP_RES * HEIGHTMAP_RES * 4);
  const tmpN = new THREE.Vector3();

  for (let iy = 0; iy < HEIGHTMAP_RES; iy++) {
    const v = iy / (HEIGHTMAP_RES - 1);
    const z = (v - 0.5) * TERRAIN_SIZE;
    for (let ix = 0; ix < HEIGHTMAP_RES; ix++) {
      const u = ix / (HEIGHTMAP_RES - 1);
      const x = (u - 0.5) * TERRAIN_SIZE;
      const h = sampleTerrainHeight(x, z);
      sampleTerrainNormal(x, z, tmpN);
      const [w0, w1, w2, w3] = sampleSplatWeights(x, z, h, tmpN);

      const idx = (iy * HEIGHTMAP_RES + ix) * 4;
      hmData[idx + 0] = THREE.DataUtils.toHalfFloat(h / TERRAIN_MAX_HEIGHT);
      hmData[idx + 1] = THREE.DataUtils.toHalfFloat(tmpN.x * 0.5 + 0.5);
      hmData[idx + 2] = THREE.DataUtils.toHalfFloat(tmpN.y * 0.5 + 0.5);
      hmData[idx + 3] = THREE.DataUtils.toHalfFloat(tmpN.z * 0.5 + 0.5);

      spData[idx + 0] = Math.round(w0 * 255);
      spData[idx + 1] = Math.round(w1 * 255);
      spData[idx + 2] = Math.round(w2 * 255);
      spData[idx + 3] = Math.round(w3 * 255);
    }
  }

  const heightNormalTex = new THREE.DataTexture(hmData, HEIGHTMAP_RES, HEIGHTMAP_RES, THREE.RGBAFormat, THREE.HalfFloatType);
  heightNormalTex.wrapS = THREE.ClampToEdgeWrapping;
  heightNormalTex.wrapT = THREE.ClampToEdgeWrapping;
  heightNormalTex.minFilter = THREE.LinearFilter;
  heightNormalTex.magFilter = THREE.LinearFilter;
  heightNormalTex.generateMipmaps = false;
  heightNormalTex.needsUpdate = true;

  const splatTex = new THREE.DataTexture(spData, HEIGHTMAP_RES, HEIGHTMAP_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  splatTex.wrapS = THREE.ClampToEdgeWrapping;
  splatTex.wrapT = THREE.ClampToEdgeWrapping;
  splatTex.minFilter = THREE.LinearFilter;
  splatTex.magFilter = THREE.LinearFilter;
  splatTex.generateMipmaps = false;
  splatTex.needsUpdate = true;

  // 2. Layer 0 — Alpine Meadow Grass (distinct organic clumps to clearly expose periodic grid vs anti-tiling!)
  const grass = buildPbrLayerTextures(LAYER_TEX_RES, 3.6, (u, v) => {
    const macro = periodicFbm(u, v, 2, 3, 11);
    const tuft = periodicFbm(u, v, 8, 3, 37);
    const blades = periodicNoise(u * 2.0, v * 0.65, 16, 71);
    // Distinct warm dry-clover patch in tile quadrant makes periodic repetition unmistakably readable
    const dx = Math.min(Math.abs(u - 0.34), 1.0 - Math.abs(u - 0.34));
    const dy = Math.min(Math.abs(v - 0.62), 1.0 - Math.abs(v - 0.62));
    const dryPatch = smoothstep(0.24, 0.04, Math.hypot(dx, dy));

    const h = clamp(0.24 + tuft * 0.42 + blades * 0.24 - dryPatch * 0.14, 0.08, 0.92);
    const r = lerp(0.11, 0.24, macro) + dryPatch * 0.15 + blades * 0.04;
    const g = lerp(0.27, 0.46, tuft) + dryPatch * 0.05 + blades * 0.07;
    const b = lerp(0.07, 0.12, macro) + dryPatch * 0.03;
    return { r, g, b, h, rough: lerp(0.88, 0.68, tuft) };
  });

  // 3. Layer 1 — Voronoi Cobblestone & Packed Dirt Road (HIGH stone domes + DEEP mortar cracks for Height-Blend!)
  const cobble = buildPbrLayerTextures(LAYER_TEX_RES, 6.2, (u, v) => {
    const warpU = fract(u + (periodicFbm(u, v, 4, 2, 131) - 0.5) * 0.045);
    const warpV = fract(v + (periodicFbm(u, v, 4, 2, 157) - 0.5) * 0.045);
    const vor = periodicVoronoi(warpU, warpV, 6, 173);
    const edgeDist = vor.f2 - vor.f1;
    const stoneMask = smoothstep(0.055, 0.185, edgeDist);
    const stoneDome = Math.pow(clamp(1.0 - vor.f1 * 1.15, 0.0, 1.0), 0.55);
    const grain = periodicFbm(u, v, 16, 3, 193);

    // Stones stand tall (0.68..0.98); mortar crevices stay very low (0.04..0.20) so grass grows ONLY in cracks!
    const h = lerp(0.05 + grain * 0.14, 0.68 + stoneDome * 0.25 + grain * 0.06, stoneMask);
    const tone = lerp(0.36, 0.60, vor.cellId);
    const warm = lerp(0.92, 1.08, fract(vor.cellId * 7.3));
    const stoneR = tone * warm * (0.9 + grain * 0.2);
    const stoneG = tone * 0.95 * (0.9 + grain * 0.2);
    const stoneB = tone * 0.87 * (0.9 + grain * 0.2);

    const dirtR = 0.22 + grain * 0.08;
    const dirtG = 0.16 + grain * 0.06;
    const dirtB = 0.11 + grain * 0.04;

    return {
      r: lerp(dirtR, stoneR, stoneMask),
      g: lerp(dirtG, stoneG, stoneMask),
      b: lerp(dirtB, stoneB, stoneMask),
      h,
      rough: lerp(0.94, 0.56 + grain * 0.18, stoneMask),
    };
  });

  // 4. Layer 2 — Stratified Basalt Cliff Rock (bold horizontal geological bands for Triplanar vs Planar UV!)
  const rock = buildPbrLayerTextures(LAYER_TEX_RES, 6.8, (u, v) => {
    const warp = (periodicFbm(u, v, 4, 3, 223) - 0.5) * 0.11;
    // Strong horizontal sedimentary strata along V (world Y on cliffs!)
    const strataWave = Math.sin((v + warp) * Math.PI * 14.0) * 0.5 + 0.5;
    const strataBand = Math.sin((v + warp * 0.6) * Math.PI * 6.0) * 0.5 + 0.5;
    const cracks = periodicVoronoi(u, v, 4, 241);
    const fracture = smoothstep(0.02, 0.11, cracks.f2 - cracks.f1);
    const grit = periodicFbm(u, v, 16, 3, 263);

    const h = clamp((0.26 + strataWave * 0.36 + strataBand * 0.22 + grit * 0.16) * (0.28 + 0.72 * fracture), 0.04, 0.97);
    const base = lerp(0.19, 0.44, strataBand * 0.65 + grit * 0.35) * (0.52 + 0.48 * fracture);
    const ochre = smoothstep(0.55, 0.88, strataWave) * 0.09;
    return {
      r: base * 1.08 + ochre,
      g: base * 1.01 + ochre * 0.65,
      b: base * 0.94,
      h,
      rough: lerp(0.92, 0.64, strataWave * fracture),
    };
  });

  // 5. Layer 3 — Wind-Sculpted Alpine Snow (clean cool white with soft drift height)
  const snow = buildPbrLayerTextures(LAYER_TEX_RES, 2.4, (u, v) => {
    const drift = periodicFbm(u * 0.5, v * 1.5, 4, 3, 307);
    const ripple = Math.sin((v * 2.0 + drift * 0.5) * Math.PI * 4.0) * 0.5 + 0.5;
    const micro = periodicFbm(u, v, 16, 2, 331);
    const h = clamp(0.38 + drift * 0.34 + ripple * 0.18 + micro * 0.1, 0.2, 0.98);
    return {
      r: lerp(0.76, 0.95, h),
      g: lerp(0.83, 0.97, h),
      b: lerp(0.91, 1.0, h),
      h,
      rough: lerp(0.52, 0.30, micro),
    };
  });

  cachedAssets = {
    heightNormalTex,
    splatTex,
    albedoHeight: [grass.albedoHeight, cobble.albedoHeight, rock.albedoHeight, snow.albedoHeight],
    normalRough: [grass.normalRough, cobble.normalRough, rock.normalRough, snow.normalRough],
  };
  return cachedAssets;
}

/**
 * Builds a displaced BufferGeometry for the canonical `terrain-ridge` heightfield.
 * Position is in world space (X, Z in [-32, +32], Y in [0, 16]), UV is terrain [0, 1]² matching heightNormalTex/splatTex.
 */
export function createTerrainMeshGeometry(segments = 192): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const tmpN = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = sampleTerrainHeight(x, z);
    sampleTerrainNormal(x, z, tmpN);

    pos.setY(i, y);
    norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
    // Align UV strictly with heightNormalTex & splatTex: u = (x + 32)/64, v = (z + 32)/64
    uv.setXY(i, (x + TERRAIN_HALF_SIZE) / TERRAIN_SIZE, (z + TERRAIN_HALF_SIZE) / TERRAIN_SIZE);
  }

  pos.needsUpdate = true;
  norm.needsUpdate = true;
  uv.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Crisp clear alpine sky backdrop matching the sunny mountain canyon vista.
 */
export function createTerrainSkyBackdrop(): ProceduralSkyBackdrop {
  const sky = createProceduralSkyBackdrop(false);
  sky.material.uniforms.uZenithColor.value.setRGB(0.12, 0.30, 0.62);
  sky.material.uniforms.uHorizonColor.value.setRGB(0.62, 0.77, 0.90);
  sky.material.uniforms.uSunScatterColor.value.setRGB(1.0, 0.85, 0.58);
  return sky;
}

// ---------------------------------------------------------------------------
// Forma-authored hard-surface props (watchtower / cabin / signpost / fences / boulders)
// ---------------------------------------------------------------------------

const PROP_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// Sun / hemisphere / tonemap chain copied from the terrain splat shaders so the props
// sit in the scene without extra lights or post-processing.
const PROP_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
uniform sampler2D uMap;
uniform vec3 uLightDir;
uniform vec3 cameraPosition;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 albedoSrgb = texture(uMap, vUv).rgb;
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));

  float ndotl = max(dot(N, L), 0.0);
  vec3 sunColor = vec3(2.05, 1.88, 1.58) * ndotl;
  vec3 hemi = mix(vec3(0.11, 0.12, 0.14), vec3(0.32, 0.45, 0.68), N.y * 0.5 + 0.5);
  vec3 lit = albedoLin * (sunColor + hemi);

  vec3 mapped = lit / (lit + vec3(1.0));
  fragColor = vec4(pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

const PROP_TEXTURE_URLS: Record<string, string> = {
  stone: terrainStoneTexUrl,
  wood: terrainWoodTexUrl,
  rooftile: terrainStoneTexUrl,
};
/** World metres covered by one texture repeat, per material. */
const PROP_UV_TILE: Record<string, number> = { stone: 2.0, wood: 1.5, rooftile: 2.0 };

interface TerrainPropPlacement {
  names: string[];
  x: number;
  z: number;
  yaw: number;
  scale?: number;
  sink?: number;
}

function buildTerrainPropPlacements(): TerrainPropPlacement[] {
  const list: TerrainPropPlacement[] = [
    // Ruined watchtower (with its merlon instances) on the valley floor left of the road.
    { names: ['tower', 'merlon*'], x: -9.0, z: -10.0, yaw: 0.3, sink: 0.3 },
    { names: ['cabin', 'roof'], x: -4.6, z: -2.2, yaw: 0.55, sink: 0.12 },
    { names: ['signpost'], x: 4.9, z: 6.0, yaw: -0.4, sink: 0.08 },
    { names: ['milestone'], x: 1.4, z: 12.0, yaw: 0.0, sink: 0.06 },
    { names: ['milestone'], x: -2.2, z: -6.5, yaw: 1.1, sink: 0.06 },
    { names: ['boulder_a'], x: -8.2, z: 4.2, yaw: 0.3, sink: 0.25 },
    { names: ['boulder_b'], x: 9.4, z: 8.6, yaw: 1.4, sink: 0.2 },
    { names: ['boulder_a'], x: -13.2, z: -6.4, yaw: 2.2, scale: 1.35, sink: 0.3 },
    { names: ['boulder_b'], x: 2.6, z: -14.0, yaw: 0.7, scale: 1.2, sink: 0.25 },
    { names: ['boulder_a'], x: -6.0, z: 12.4, yaw: 1.9, scale: 0.9, sink: 0.2 },
  ];
  // Fence run along the left verge of the cobblestone road.
  for (const z of [10.0, 7.0, 4.0]) {
    list.push({ names: ['fence'], x: roadCenterX(z) - 2.5, z, yaw: Math.PI / 2, sink: 0.05 });
  }
  return list;
}

export interface TerrainPropsInstance {
  group: THREE.Group;
  ready: Promise<void>;
  dispose: () => void;
}

/**
 * Adds the Forma-authored props to the terrain scene. `lightDir` is shared by reference
 * (callers keep mutating their own vector); the camera position comes from three.js'
 * built-in `cameraPosition` uniform, so no per-frame update is needed.
 */
export function createTerrainProps(lightDir: THREE.Vector3): TerrainPropsInstance {
  const group = new THREE.Group();
  group.name = 'terrain-props';

  const disposables: Array<{ dispose: () => void }> = [];
  const materials = new Map<string, THREE.RawShaderMaterial>();
  const texLoader = new THREE.TextureLoader();

  const materialFor = (matName: string): THREE.RawShaderMaterial => {
    const cached = materials.get(matName);
    if (cached) return cached;
    const tex = texLoader.load(PROP_TEXTURE_URLS[matName] ?? terrainStoneTexUrl);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    disposables.push(tex);
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PROP_VERT,
      fragmentShader: PROP_FRAG,
      uniforms: { uMap: { value: tex }, uLightDir: { value: lightDir } },
    });
    disposables.push(mat);
    materials.set(matName, mat);
    return mat;
  };

  const ready = new Promise<void>((resolve) => {
    new GLTFLoader().load(
      terrainPropsGlbUrl,
      (gltf) => {
        // Group every primitive under its owning glTF node name: multi-material parts are
        // exported as several primitives (GLTFLoader wraps them in a Group), and Forma's
        // `inst()` prototypes arrive as their own nodes (merlon_0..9).
        const source = new Map<string, THREE.Mesh[]>();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const owner =
            (mesh.userData?.name as string | undefined) ??
            (mesh.parent?.userData?.name as string | undefined) ??
            mesh.name;
          const list = source.get(owner) ?? [];
          list.push(mesh);
          source.set(owner, list);
        });
        const matchNames = (patterns: string[]): THREE.Mesh[] =>
          patterns.flatMap((p) =>
            p.endsWith('*')
              ? [...source.entries()].filter(([k]) => k.startsWith(p.slice(0, -1))).flatMap(([, v]) => v)
              : (source.get(p) ?? [])
          );

        for (const p of buildTerrainPropPlacements()) {
          const holder = new THREE.Group();
          holder.position.set(p.x, sampleTerrainHeight(p.x, p.z) - (p.sink ?? 0.1), p.z);
          holder.rotation.y = p.yaw;
          holder.scale.setScalar(p.scale ?? 1.0);
          for (const src of matchNames(p.names)) {
            const matName = Array.isArray(src.material) ? src.material[0]?.name : src.material?.name;
            const key = matName ?? 'stone';
            // Box-project in the prop's local space so the tiling texture follows the prop
            // rotation instead of the world axes.
            const local = applyBoxProjectionUv(src.geometry, PROP_UV_TILE[key] ?? 2.0);
            const clone = new THREE.Mesh(local, materialFor(key));
            clone.userData.matName = key;
            holder.add(clone);
          }
          if (holder.children.length > 0) group.add(holder);
        }

        // Merge by material so the whole prop set costs 2-3 draw calls.
        group.updateMatrixWorld(true);
        const buckets = new Map<string, THREE.BufferGeometry[]>();
        const temporaries: THREE.BufferGeometry[] = [];
        group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const key = (mesh.userData.matName as string) ?? 'stone';
          mesh.geometry.applyMatrix4(mesh.matrixWorld);
          temporaries.push(mesh.geometry);
          const list = buckets.get(key) ?? [];
          list.push(mesh.geometry);
          buckets.set(key, list);
        });
        group.clear();
        for (const [key, list] of buckets) {
          const merged = mergeGeometries(list, false);
          if (!merged) continue;
          const mesh = new THREE.Mesh(merged, materialFor(key));
          mesh.name = `terrain-props-${key}`;
          group.add(mesh);
          disposables.push(merged);
        }
        for (const g of temporaries) g.dispose();
        resolve();
      },
      undefined,
      (err) => {
        console.error('[terrain-props] failed to load props.glb:', err);
        resolve();
      }
    );
  });

  return {
    group,
    ready,
    dispose: () => {
      for (const d of disposables) d.dispose();
      materials.clear();
    },
  };
}
