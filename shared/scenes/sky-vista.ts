import * as THREE from 'three';
import type { GlobalConstraints } from '../types/technique';

/**
 * Unclamped sun direction for sky & atmosphere domes: supports full daylight (82°),
 * golden hour (11°), horizon sunset (1°), and twilight/blue-hour (-10°).
 * Follows the exact same azimuth convention as `computeLightDirection`.
 */
export function computeSkySunDirection(
  azimuthDeg: number,
  elevationDeg: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elevationDeg, -12, 86));
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

// Deterministic 2D hash & value noise for procedural alpine terrain
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x: number, z: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, z * freq);
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum;
}

function ridged2(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(noise2(x * freq, z * freq) * 2.0 - 1.0);
    sum += amp * n * n;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Evaluates procedural alpine fjord & layered mountain range height at world (x, z).
 * Carefully sculpted within camera frustum [z = +36 .. -160] (far = 220) to create
 * 3 distinct depth silhouettes for Aerial Perspective (2.5 km, 11 km, 20 km virtual scale).
 */
export function sampleSkyVistaHeight(x: number, z: number): number {
  // 1. Central alpine lake channel curving smoothly toward the distant mountain pass
  const valleyCenter = Math.sin(z * 0.022) * 16.0 + 4.0;
  const distFromChannel = Math.abs(x - valleyCenter);

  // Foreground promontory ledge on left & right framing the lower viewport edges without hiding the lake
  const fgBand = Math.exp(-Math.pow((z - 15.0) / 13.0, 2.0));
  const fgLeftBluff = fgBand * Math.exp(-Math.pow((x + 17.5) / 11.0, 2.0)) * 9.5;
  const fgRightBluff = fgBand * Math.exp(-Math.pow((x - 21.0) / 13.0, 2.0)) * 8.2;

  // Mid-ground flanking ridges (z = -35..-95 -> ~10 km virtual distance)
  const midMask = THREE.MathUtils.smoothstep(z, 6.0, -42.0) * (1.0 - THREE.MathUtils.smoothstep(z, -95.0, -135.0));
  const flankRise = THREE.MathUtils.smoothstep(distFromChannel, 15.0, 58.0);
  const midRidges = midMask * flankRise * (9.0 + ridged2(x * 0.032 + 3.1, z * 0.032 - 1.4, 4) * 16.5);

  // Distant grand snow-capped mountain range (z = -95..-158 -> ~18-20 km virtual distance)
  // Leaves a scenic V-saddle around x = +10..+28 so the golden-hour sun & clouds blaze cleanly above the pass!
  const farMask = THREE.MathUtils.smoothstep(z, -82.0, -128.0);
  const passNotch = 1.0 - 0.60 * Math.exp(-Math.pow((x - 22.0) / 36.0, 2.0));
  const farPeaks =
    farMask *
    passNotch *
    (10.5 + ridged2(x * 0.021 - 4.7, z * 0.025 + 2.3, 5) * 26.0 + fbm2(x * 0.045, z * 0.045, 3) * 5.0);

  // Lake bed depression below Y = 0
  const lakeBed = -3.8 * (1.0 - THREE.MathUtils.clamp(flankRise * 1.15 + farMask * 1.1 + fgBand * 0.7, 0, 1));
  const microDetail = (fbm2(x * 0.09, z * 0.09, 3) - 0.5) * 2.2;

  return lakeBed + fgLeftBluff + fgRightBluff + midRidges + farPeaks + microDetail;
}

export interface SkyVistaSceneResult {
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  observatoryMesh: THREE.Mesh;
  lakeMesh: THREE.Mesh;
  update: (constraints: GlobalConstraints) => THREE.Vector3;
  dispose: () => void;
}

/**
 * Builds the shared Alpine Observatory Vista testbed (0 KB binary assets).
 * Callers supply custom terrain & lake materials so every sky/cloud technique
 * applies its own matching Aerial Perspective, sky reflection, and sun lighting!
 */
export function buildSkyVistaScene(
  terrainMaterial: THREE.Material,
  lakeMaterial: THREE.Material
): SkyVistaSceneResult {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Layered Alpine Terrain (x in [-175..175], z in [-160..+32])
  const width = 350;
  const depth = 192;
  const segX = 148;
  const segZ = 96;
  const terrainGeo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  terrainGeo.rotateX(-Math.PI * 0.5);
  terrainGeo.translate(0, 0, -64); // Spans z = +32 to z = -160

  const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleSkyVistaHeight(x, z));
  }
  terrainGeo.computeVertexNormals();

  // Assign vertex linear albedo: dark slate cliffs, alpine evergreen slopes, sunlit snow peaks
  const norm = terrainGeo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cRock = new THREE.Color('#2d333d').convertSRGBToLinear();
  const cPine = new THREE.Color('#1f3327').convertSRGBToLinear();
  const cSnow = new THREE.Color('#dce4f0').convertSRGBToLinear();
  const cShore = new THREE.Color('#4a4339').convertSRGBToLinear();
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    const nVar = fbm2(x * 0.08 + 7.2, z * 0.08 - 3.4, 3);
    const rockFactor = THREE.MathUtils.smoothstep(1.0 - ny, 0.16, 0.44);
    const snowHeight = THREE.MathUtils.smoothstep(y + (nVar - 0.5) * 6.0, 17.5, 25.5);
    const snowFactor = snowHeight * THREE.MathUtils.smoothstep(ny, 0.48, 0.80);

    tmp.copy(cPine).lerp(cRock, rockFactor);
    if (y < 2.2) {
      tmp.lerp(cShore, THREE.MathUtils.smoothstep(2.2 - y, 0.0, 2.2));
    }
    tmp.lerp(cSnow, snowFactor);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  disposables.push(terrainGeo);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMaterial);
  group.add(terrainMesh);

  // 2. Foreground Ancient Stone Observatory Archway on left bluff (human-scale silhouette gauge!)
  const archParts: THREE.BufferGeometry[] = [];
  const baseX = -12.5;
  const baseZ = 14.5;
  const baseY = sampleSkyVistaHeight(baseX, baseZ) - 0.8;

  const makeBox = (w: number, h: number, d: number, ox: number, oy: number, oz: number) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(baseX + ox, baseY + oy, baseZ + oz);
    return g;
  };
  archParts.push(makeBox(4.8, 0.9, 2.2, 0, 0.45, 0));         // Plinth
  archParts.push(makeBox(0.95, 5.2, 1.1, -1.65, 3.4, 0));    // Left pillar
  archParts.push(makeBox(0.95, 5.2, 1.1, 1.65, 3.4, 0));     // Right pillar
  archParts.push(makeBox(4.8, 0.95, 1.35, 0, 6.25, 0));      // Lintel beam
  archParts.push(makeBox(0.7, 2.6, 0.7, 3.6, 1.6, -2.2));    // Standing monolith stone

  let totalVerts = 0;
  for (const g of archParts) totalVerts += g.attributes.position.count;
  const mergedPos = new Float32Array(totalVerts * 3);
  const mergedNorm = new Float32Array(totalVerts * 3);
  const mergedCol = new Float32Array(totalVerts * 3);
  const stoneCol = new THREE.Color('#5a5e66').convertSRGBToLinear();

  let offset = 0;
  for (const g of archParts) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      mergedPos[(offset + i) * 3] = p.getX(i);
      mergedPos[(offset + i) * 3 + 1] = p.getY(i);
      mergedPos[(offset + i) * 3 + 2] = p.getZ(i);
      mergedNorm[(offset + i) * 3] = n.getX(i);
      mergedNorm[(offset + i) * 3 + 1] = n.getY(i);
      mergedNorm[(offset + i) * 3 + 2] = n.getZ(i);
      mergedCol[(offset + i) * 3] = stoneCol.r;
      mergedCol[(offset + i) * 3 + 1] = stoneCol.g;
      mergedCol[(offset + i) * 3 + 2] = stoneCol.b;
    }
    offset += p.count;
    g.dispose();
  }

  const observatoryGeo = new THREE.BufferGeometry();
  observatoryGeo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  observatoryGeo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
  observatoryGeo.setAttribute('color', new THREE.BufferAttribute(mergedCol, 3));
  disposables.push(observatoryGeo);

  const observatoryMesh = new THREE.Mesh(observatoryGeo, terrainMaterial);
  group.add(observatoryMesh);

  // 3. Calm Alpine Mirror Lake at Y = 0
  const lakeGeo = new THREE.PlaneGeometry(340, 180, 1, 1);
  lakeGeo.rotateX(-Math.PI * 0.5);
  lakeGeo.translate(0, 0, -56);
  disposables.push(lakeGeo);

  const lakeMesh = new THREE.Mesh(lakeGeo, lakeMaterial);
  group.add(lakeMesh);

  const sunDir = new THREE.Vector3();

  const update = (constraints: GlobalConstraints): THREE.Vector3 => {
    computeSkySunDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, sunDir);
    if ('wireframe' in terrainMaterial) {
      (terrainMaterial as THREE.RawShaderMaterial).wireframe = constraints.showWireframe;
    }
    if ('wireframe' in lakeMaterial) {
      (lakeMaterial as THREE.RawShaderMaterial).wireframe = constraints.showWireframe;
    }
    return sunDir;
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
  };

  return { group, terrainMesh, observatoryMesh, lakeMesh, update, dispose };
}

// ----------------------------------------------------------------------------
// Strictly Periodic 3D Perlin-Worley Cloud Shape Volume (32^3 RGBA8, WebGL2 sampler3D)
// Cached once per session so switching or Split-Curtain comparing is instantaneous!
// ----------------------------------------------------------------------------
function hash3Periodic(ix: number, iy: number, iz: number, period: number, seed: number): [number, number, number] {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const pz = ((iz % period) + period) % period;
  const h1 = Math.sin(px * 127.1 + py * 311.7 + pz * 74.7 + seed * 19.19) * 43758.5453;
  const h2 = Math.sin(px * 269.5 + py * 183.3 + pz * 246.1 + seed * 47.31) * 43758.5453;
  const h3 = Math.sin(px * 113.5 + py * 271.9 + pz * 124.6 + seed * 83.77) * 43758.5453;
  return [h1 - Math.floor(h1), h2 - Math.floor(h2), h3 - Math.floor(h3)];
}

function tileableWorley3D(u: number, v: number, w: number, period: number, seed: number): number {
  const gx = u * period;
  const gy = v * period;
  const gz = w * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fy = gy - iy;
  const fz = gz - iz;

  let minD2 = 1e9;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const [rx, ry, rz] = hash3Periodic(ix + dx, iy + dy, iz + dz, period, seed);
        const px = dx + rx - fx;
        const py = dy + ry - fy;
        const pz = dz + rz - fz;
        const d2 = px * px + py * py + pz * pz;
        if (d2 < minD2) minD2 = d2;
      }
    }
  }
  // Inverted cellular puff: 1.0 at bubble center, 0.0 at cell walls (Schneider Nubis convention)
  return 1.0 - Math.min(Math.sqrt(minD2), 1.0);
}

function tileableValue3D(u: number, v: number, w: number, period: number, seed: number): number {
  const gx = u * period;
  const gy = v * period;
  const gz = w * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fy = gy - iy;
  const fz = gz - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const v000 = hash3Periodic(ix, iy, iz, period, seed)[0];
  const v100 = hash3Periodic(ix + 1, iy, iz, period, seed)[0];
  const v010 = hash3Periodic(ix, iy + 1, iz, period, seed)[0];
  const v110 = hash3Periodic(ix + 1, iy + 1, iz, period, seed)[0];
  const v001 = hash3Periodic(ix, iy, iz + 1, period, seed)[0];
  const v101 = hash3Periodic(ix + 1, iy, iz + 1, period, seed)[0];
  const v011 = hash3Periodic(ix, iy + 1, iz + 1, period, seed)[0];
  const v111 = hash3Periodic(ix + 1, iy + 1, iz + 1, period, seed)[0];

  const x00 = v000 + (v100 - v000) * ux;
  const x10 = v010 + (v110 - v010) * ux;
  const x01 = v001 + (v101 - v001) * ux;
  const x11 = v011 + (v111 - v011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function remap01(v: number, lo: number, hi: number): number {
  return THREE.MathUtils.clamp((v - lo) / Math.max(hi - lo, 1e-4), 0, 1);
}

let cachedCloud3DData: Uint8Array<ArrayBuffer> | null = null;
const CLOUD_3D_SIZE = 32;

/**
 * Creates a seamless 32×32×32 WebGL2 3D Perlin-Worley Cloud Shape & Erosion Texture (0 KB assets).
 * R: Perlin-Worley billowy cumulus base shape
 * G: Worley FBM medium puffs (period 4)
 * B: Worley high-frequency edge erosion detail (period 8)
 * A: Periodic wispy FBM for high-altitude cirrus/anvil wisps
 */
export function createCloudShape3DTexture(): THREE.Data3DTexture {
  const N = CLOUD_3D_SIZE;
  if (!cachedCloud3DData) {
    const data = new Uint8Array(N * N * N * 4);
    for (let z = 0; z < N; z++) {
      const w = (z + 0.5) / N;
      for (let y = 0; y < N; y++) {
        const v = (y + 0.5) / N;
        for (let x = 0; x < N; x++) {
          const u = (x + 0.5) / N;

          const pFbm =
            tileableValue3D(u, v, w, 4, 1.0) * 0.55 +
            tileableValue3D(u, v, w, 8, 2.0) * 0.30 +
            tileableValue3D(u, v, w, 16, 3.0) * 0.15;

          const w1 = tileableWorley3D(u, v, w, 4, 4.0);
          const w2 = tileableWorley3D(u, v, w, 8, 5.0);
          const w3 = tileableWorley3D(u, v, w, 12, 6.0);

          const worleyFbm = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
          // Andrew Schneider (SIGGRAPH 2015) Perlin-Worley remap produces billowy cauliflower silhouettes
          const perlinWorley = remap01(pFbm, -(1.0 - worleyFbm) * 0.65, 1.0);
          const wisp = tileableValue3D(u, v, w, 6, 9.0) * 0.65 + tileableValue3D(u, v, w, 12, 11.0) * 0.35;

          const idx = ((z * N + y) * N + x) * 4;
          data[idx] = Math.round(THREE.MathUtils.clamp(perlinWorley, 0, 1) * 255);
          data[idx + 1] = Math.round(THREE.MathUtils.clamp(worleyFbm, 0, 1) * 255);
          data[idx + 2] = Math.round(THREE.MathUtils.clamp(w2 * 0.65 + w3 * 0.35, 0, 1) * 255);
          data[idx + 3] = Math.round(THREE.MathUtils.clamp(wisp, 0, 1) * 255);
        }
      }
    }
    cachedCloud3DData = data;
  }

  const tex = new THREE.Data3DTexture(cachedCloud3DData, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

let cachedWeatherData: Uint8Array<ArrayBuffer> | null = null;
const WEATHER_SIZE = 128;

/**
 * Seamless 128×128 2D Weather Coverage Map (0 KB binary assets):
 * R: macro cumulus coverage, G: cloud vertical type (stratus -> towering cumulus), B: high cirrus wisps
 */
export function createCloudWeatherTexture(): THREE.DataTexture {
  const N = WEATHER_SIZE;
  if (!cachedWeatherData) {
    const data = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      const v = (y + 0.5) / N;
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N;
        const macro =
          tileableValue3D(u, v, 0.25, 3, 21.0) * 0.58 +
          tileableValue3D(u, v, 0.25, 6, 22.0) * 0.28 +
          tileableValue3D(u, v, 0.25, 12, 23.0) * 0.14;
        const worley = tileableWorley3D(u, v, 0.5, 4, 25.0);
        const coverage = remap01(macro * 0.68 + worley * 0.32, 0.26, 0.86);

        const cloudType = remap01(
          tileableValue3D(u, v, 0.6, 2, 31.0) * 0.65 + tileableValue3D(u, v, 0.6, 5, 32.0) * 0.35,
          0.25,
          0.85
        );
        const cirrus = remap01(
          tileableValue3D(u * 2.0, v * 0.6, 0.4, 4, 41.0) * 0.6 +
            tileableValue3D(u * 3.0, v * 1.2, 0.8, 8, 42.0) * 0.4,
          0.42,
          0.88
        );

        const idx = (y * N + x) * 4;
        data[idx] = Math.round(coverage * 255);
        data[idx + 1] = Math.round(cloudType * 255);
        data[idx + 2] = Math.round(cirrus * 255);
        data[idx + 3] = 255;
      }
    }
    cachedWeatherData = data;
  }

  const tex = new THREE.DataTexture(cachedWeatherData, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
