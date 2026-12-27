import * as THREE from 'three';

function hash3(ix: number, iy: number, iz: number, seed: number): [number, number, number] {
  const n0 = Math.sin(ix * 127.1 + iy * 311.7 + iz * 74.7 + seed * 19.19) * 43758.5453;
  const n1 = Math.sin(ix * 269.5 + iy * 183.3 + iz * 246.1 + seed * 37.71) * 43758.5453;
  const n2 = Math.sin(ix * 113.5 + iy * 271.9 + iz * 124.6 + seed * 53.37) * 43758.5453;
  return [n0 - Math.floor(n0), n1 - Math.floor(n1), n2 - Math.floor(n2)];
}

function hash1(ix: number, iy: number, iz: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + iz * 74.7 + seed * 41.3) * 43758.5453;
  return n - Math.floor(n);
}

function tileMod(v: number, period: number): number {
  const r = v % period;
  return r < 0 ? r + period : r;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function tileValueNoise3D(x: number, y: number, z: number, period: number, seed: number): number {
  const px = x * period;
  const py = y * period;
  const pz = z * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = fade(px - ix);
  const fy = fade(py - iy);
  const fz = fade(pz - iz);

  const x0 = tileMod(ix, period);
  const x1 = tileMod(ix + 1, period);
  const y0 = tileMod(iy, period);
  const y1 = tileMod(iy + 1, period);
  const z0 = tileMod(iz, period);
  const z1 = tileMod(iz + 1, period);

  const c000 = hash1(x0, y0, z0, seed);
  const c100 = hash1(x1, y0, z0, seed);
  const c010 = hash1(x0, y1, z0, seed);
  const c110 = hash1(x1, y1, z0, seed);
  const c001 = hash1(x0, y0, z1, seed);
  const c101 = hash1(x1, y0, z1, seed);
  const c011 = hash1(x0, y1, z1, seed);
  const c111 = hash1(x1, y1, z1, seed);

  const x00 = lerp(c000, c100, fx);
  const x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx);
  const x11 = lerp(c011, c111, fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
}

function tileWorley3D(x: number, y: number, z: number, cells: number, seed: number): number {
  const px = x * cells;
  const py = y * cells;
  const pz = z * cells;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;

  let minD2 = 10.0;
  for (let dz = -1; dz <= 1; dz++) {
    const cz = tileMod(iz + dz, cells);
    for (let dy = -1; dy <= 1; dy++) {
      const cy = tileMod(iy + dy, cells);
      for (let dx = -1; dx <= 1; dx++) {
        const cx = tileMod(ix + dx, cells);
        const [rx, ry, rz] = hash3(cx, cy, cz, seed);
        const vx = dx + rx - fx;
        const vy = dy + ry - fy;
        const vz = dz + rz - fz;
        const d2 = vx * vx + vy * vy + vz * vz;
        if (d2 < minD2) minD2 = d2;
      }
    }
  }
  const d = Math.min(1.0, Math.sqrt(minD2));
  return 1.0 - d;
}

function normalizeChannel(buf: Float32Array, out: Uint8Array, offset: number) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const inv = 1.0 / Math.max(1e-5, hi - lo);
  for (let i = 0; i < buf.length; i++) {
    const n = Math.min(1.0, Math.max(0.0, (buf[i] - lo) * inv));
    out[i * 4 + offset] = Math.round(n * 255);
  }
}

/**
 * Procedurally bakes a full-dynamic-range tileable 32^3 RGBA8 3D volume texture (128 KB):
 * - R: High-contrast Perlin-Worley cauliflower billow FBM (normalized 0..1)
 * - G: Crisp multi-octave Worley puff & cavity erosion (normalized 0..1)
 * - B: Feathery curl/wisp turbulence FBM for wind-sheared tails (normalized 0..1)
 * - A: Smooth low-freq domain warp field (normalized 0..1)
 */
export function createCloudVolumeNoise3D(size = 32): THREE.Data3DTexture {
  const total = size * size * size;
  const rBuf = new Float32Array(total);
  const gBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  const aBuf = new Float32Array(total);

  let idx = 0;
  for (let z = 0; z < size; z++) {
    const fz = z / size;
    for (let y = 0; y < size; y++) {
      const fy = y / size;
      for (let x = 0; x < size; x++) {
        const fx = x / size;

        const p3 = tileValueNoise3D(fx, fy, fz, 3, 1.0);
        const p6 = tileValueNoise3D(fx, fy, fz, 6, 2.0);
        const p12 = tileValueNoise3D(fx, fy, fz, 12, 17.0);
        const perlin = p3 * 0.52 + p6 * 0.32 + p12 * 0.16;

        const w3 = tileWorley3D(fx, fy, fz, 3, 3.0);
        const w6 = tileWorley3D(fx, fy, fz, 6, 4.0);
        const w11 = tileWorley3D(fx, fy, fz, 11, 5.0);

        // Cauliflower Perlin-Worley billow
        rBuf[idx] = perlin * 0.45 + w3 * 0.38 + w6 * 0.17;
        // High-contrast cellular cavity erosion
        gBuf[idx] = w6 * 0.55 + w11 * 0.45;
        // Soft wispy streak FBM
        const v4 = tileValueNoise3D(fx, fy, fz, 4, 7.0);
        const v8 = tileValueNoise3D(fx, fy, fz, 8, 9.0);
        const v16 = tileValueNoise3D(fx, fy, fz, 16, 11.0);
        bBuf[idx] = v4 * 0.42 + v8 * 0.35 + v16 * 0.23;
        // Smooth warp displacement
        aBuf[idx] = tileValueNoise3D(fx, fy, fz, 3, 13.0) * 0.65 + v8 * 0.35;
        idx++;
      }
    }
  }

  const data = new Uint8Array(total * 4);
  normalizeChannel(rBuf, data, 0);
  normalizeChannel(gBuf, data, 1);
  normalizeChannel(bBuf, data, 2);
  normalizeChannel(aBuf, data, 3);

  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
