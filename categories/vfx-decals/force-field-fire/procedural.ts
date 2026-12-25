import * as THREE from 'three';

export const WORLD_MIN: [number, number, number] = [-12, 0, -6];
export const WORLD_SIZE: [number, number, number] = [24, 12, 12];

/**
 * Divergence-free 3D Kolmogorov turbulence texture baked once on startup.
 * Sums random Fourier modes v = a cos(2*pi*k.x + phase) with a perpendicular to k
 * (div(v) == 0 everywhere, integer k tiles cleanly with zero grid lattice ribs).
 */
export function bakeKolmogorovFlow3D(size = 48, modes = 64): Uint8Array {
  let seed = 777;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) >>> 8) / 16777216;
  const waves: Array<{ kx: number; ky: number; kz: number; ax: number; ay: number; az: number; phase: number }> = [];
  while (waves.length < modes) {
    const kx = Math.round(rnd() * 20 - 10);
    const ky = Math.round(rnd() * 20 - 10);
    const kz = Math.round(rnd() * 20 - 10);
    const len = Math.hypot(kx, ky, kz);
    if (len < 2 || len > 10) continue;
    const rx = rnd() - 0.5;
    const ry = rnd() - 0.5;
    const rz = rnd() - 0.5;
    const ax0 = ky * rz - kz * ry;
    const ay0 = kz * rx - kx * rz;
    const az0 = kx * ry - ky * rx;
    const norm = Math.hypot(ax0, ay0, az0) || 1;
    const gain = Math.pow(len, -5 / 6) / norm;
    waves.push({
      kx,
      ky,
      kz,
      ax: ax0 * gain,
      ay: ay0 * gain,
      az: az0 * gain,
      phase: rnd() * Math.PI * 2,
    });
  }

  const total = size * size * size;
  const field = new Float32Array(total * 3);
  const twoPiOverN = (Math.PI * 2) / size;
  let peak = 1e-5;

  for (let z = 0, o = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++, o += 3) {
        let vx = 0;
        let vy = 0;
        let vz = 0;
        for (let m = 0; m < waves.length; m++) {
          const w = waves[m];
          const c = Math.cos((w.kx * x + w.ky * y + w.kz * z) * twoPiOverN + w.phase);
          vx += w.ax * c;
          vy += w.ay * c;
          vz += w.az * c;
        }
        field[o] = vx;
        field[o + 1] = vy;
        field[o + 2] = vz;
        peak = Math.max(peak, Math.abs(vx), Math.abs(vy), Math.abs(vz));
      }
    }
  }

  const data = new Uint8Array(total * 4);
  const invPeak = 127.5 / peak;
  for (let i = 0; i < total; i++) {
    data[i * 4] = Math.round(field[i * 3] * invPeak + 127.5);
    data[i * 4 + 1] = Math.round(field[i * 3 + 1] * invPeak + 127.5);
    data[i * 4 + 2] = Math.round(field[i * 3 + 2] * invPeak + 127.5);
    data[i * 4 + 3] = 255;
  }
  return data;
}

/** Tileable 3D value noise (hardware trilinear filtering interpolates cleanly). */
export function bakeValueNoise3D(size = 32): Uint8Array {
  const data = new Uint8Array(size * size * size * 4);
  let seed = 12345;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  return data;
}

function tileNoise2D(size: number, cells: number, seed: number) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) >>> 8) / 16777216;
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  return (x: number, y: number) => {
    const fx = (x / size) * cells;
    const fy = (y / size) * cells;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx0 = fx - ix;
    const ty0 = fy - iy;
    const tx = tx0 * tx0 * (3 - 2 * tx0);
    const ty = ty0 * ty0 * (3 - 2 * ty0);
    const x0 = ix % cells;
    const x1 = (ix + 1) % cells;
    const y0 = (iy % cells) * cells;
    const y1 = ((iy + 1) % cells) * cells;
    const a = grid[y0 + x0] + (grid[y0 + x1] - grid[y0 + x0]) * tx;
    const b = grid[y1 + x0] + (grid[y1 + x1] - grid[y1 + x0]) * tx;
    return a + (b - a) * ty;
  };
}

/**
 * Tile-safe domain-warped 6-octave ridged rock normal (RGB) + height (A) texture with mip chain.
 */
export function bakeRockMap2D(size = 512): { size: number; mips: Uint8Array[] } {
  const octaves: Array<[ReturnType<typeof tileNoise2D>, number]> = [
    [tileNoise2D(size, 6, 3), 0.7],
    [tileNoise2D(size, 14, 5), 0.55],
    [tileNoise2D(size, 32, 7), 0.34],
    [tileNoise2D(size, 76, 11), 0.22],
    [tileNoise2D(size, 170, 13), 0.14],
    [tileNoise2D(size, 256, 17), 0.07],
  ];

  const height = new Float32Array(size * size);
  const sinY = new Float32Array(size);
  const sinX = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    sinY[i] = 14 * Math.sin((6 * Math.PI * i) / size);
    sinX[i] = 14 * Math.sin((4 * Math.PI * i) / size);
  }

  for (let y = 0; y < size; y++) {
    const sy = sinY[y];
    for (let x = 0; x < size; x++) {
      let h = 0;
      const wx = (x + size + sy) % size;
      const wy = (y + size + sinX[x]) % size;
      for (let i = 0; i < octaves.length; i++) {
        const v = octaves[i][0](wx, wy);
        h += octaves[i][1] * (i === 1 ? 1 - Math.abs(2 * v - 1) : v);
      }
      height[y * size + x] = h;
    }
  }

  const level0 = new Uint8Array(size * size * 4);
  const strength = 13.5;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const y0 = y * size;
    const yp = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y0 + xp] - height[y0 + xm]) * strength;
      const dy = (height[yp + x] - height[ym + x]) * strength;
      const l = Math.hypot(dx, dy, 1);
      const o = (y0 + x) * 4;
      level0[o] = Math.round(((-dx / l) * 0.5 + 0.5) * 255);
      level0[o + 1] = Math.round(((-dy / l) * 0.5 + 0.5) * 255);
      level0[o + 2] = Math.round((1 / l) * 0.5 * 255 + 127);
      level0[o + 3] = Math.min(255, Math.round((height[y0 + x] / 1.5) * 255));
    }
  }

  // Generate 2x2 box-filter mip chain for crisp non-shimmering rock normals
  const mips: Uint8Array[] = [level0];
  let prev = level0;
  let w = size;
  while (w > 1) {
    const nw = w >> 1;
    const next = new Uint8Array(nw * nw * 4);
    for (let y = 0; y < nw; y++) {
      for (let x = 0; x < nw; x++) {
        const i00 = ((y * 2) * w + x * 2) * 4;
        const i10 = i00 + 4;
        const i01 = ((y * 2 + 1) * w + x * 2) * 4;
        const i11 = i01 + 4;
        const o = (y * nw + x) * 4;
        for (let c = 0; c < 4; c++) {
          next[o + c] = (prev[i00 + c] + prev[i10 + c] + prev[i01 + c] + prev[i11 + c] + 2) >> 2;
        }
      }
    }
    mips.push(next);
    prev = next;
    w = nw;
  }
  return { size, mips };
}

export interface StageMeshBuffers {
  /** Interleaved float32: pos.xyz (0..2), norm.xyz (3..5), kind (6: 0=floor, 1=cliff, 2=figure), pad (7) */
  vertices: Float32Array;
  floorVertStart: number;
  floorVertCount: number;
  cliffVertStart: number;
  cliffVertCount: number;
  figuresVertStart: number;
  figuresVertCount: number;
  totalVerts: number;
}

/**
 * Build procedural non-indexed interleaved stage geometry (rock floor, rear cliff, and two silhouette figures).
 */
export function buildStageMeshBuffers(): StageMeshBuffers {
  const out: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    nx: number, ny: number, nz: number,
    kind: number,
  ) => {
    out.push(ax, ay, az, nx, ny, nz, kind, 0);
    out.push(bx, by, bz, nx, ny, nz, kind, 0);
    out.push(cx, cy, cz, nx, ny, nz, kind, 0);
  };

  // 1. Rocky ground plane: y = 0, spans [-45, 45] x [-6, 45]
  const floorVertStart = 0;
  pushTri(-45, 0, -6, -45, 0, 45, 45, 0, 45, 0, 1, 0, 0);
  pushTri(-45, 0, -6, 45, 0, 45, 45, 0, -6, 0, 1, 0, 0);
  const floorVertCount = out.length / 8 - floorVertStart;

  // 2. Rear rocky cliff wall at z = -6: spans [-45, 45] x [0, 38]
  const cliffVertStart = out.length / 8;
  pushTri(-45, 0, -6, 45, 0, -6, 45, 38, -6, 0, 0, 1, 1);
  pushTri(-45, 0, -6, 45, 38, -6, -45, 38, -6, 0, 0, 1, 1);
  const cliffVertCount = out.length / 8 - cliffVertStart;

  // 3. Two braced humanoid silhouette figures (defender inside shield, attacker projecting the flame jet)
  const figuresVertStart = out.length / 8;
  const up = new THREE.Vector3(0, 1, 0);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const mat = new THREE.Matrix4();
  const nMat = new THREE.Matrix3();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  const appendGeo = (geo: THREE.BufferGeometry, m: THREE.Matrix4, kind: number, role = 0) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const pos = nonIdx.attributes.position as THREE.BufferAttribute;
    const norm = nonIdx.attributes.normal as THREE.BufferAttribute;
    nMat.getNormalMatrix(m);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m);
      n.fromBufferAttribute(norm, i).applyMatrix3(nMat).normalize();
      out.push(p.x, p.y, p.z, n.x, n.y, n.z, kind, role);
    }
    if (nonIdx !== geo) nonIdx.dispose();
    geo.dispose();
  };

  const addFigure = (originX: number, originY: number, originZ: number, reach: number, role: number) => {
    const f = (x: number) => x * reach;
    const limbs: Array<[[number, number, number], [number, number, number], number]> = [
      [[f(-0.05), 0.95, 0], [f(0.08), 1.42, 0], 0.17],
      [[f(-0.05), 0.92, 0.1], [f(-0.42), 0.48, 0.16], 0.075],
      [[f(-0.42), 0.48, 0.16], [f(-0.5), 0.04, 0.18], 0.065],
      [[f(-0.05), 0.92, -0.1], [f(0.32), 0.5, -0.14], 0.075],
      [[f(0.32), 0.5, -0.14], [f(0.28), 0.04, -0.16], 0.065],
      [[f(0.08), 1.5, 0.16], [f(0.52), 1.42, 0.12], 0.055],
      [[f(0.52), 1.42, 0.12], [f(0.9), 1.5, 0.04], 0.05],
      [[f(0.08), 1.5, -0.16], [f(0.5), 1.38, -0.12], 0.055],
      [[f(0.5), 1.38, -0.12], [f(0.9), 1.48, -0.04], 0.05],
    ];
    for (const [a, b, r] of limbs) {
      vA.set(originX + a[0], originY + a[1], originZ + a[2]);
      vB.set(originX + b[0], originY + b[1], originZ + b[2]);
      const len = vA.distanceTo(vB);
      mid.addVectors(vA, vB).multiplyScalar(0.5);
      dir.subVectors(vB, vA).normalize();
      quat.setFromUnitVectors(up, dir);
      mat.compose(mid, quat, new THREE.Vector3(1, 1, 1));
      appendGeo(new THREE.CapsuleGeometry(r, len, 4, 8), mat, 2, role);
    }
    mat.makeTranslation(originX + f(0.12), originY + 1.72, originZ);
    appendGeo(new THREE.SphereGeometry(0.13, 12, 10), mat, 2, role);
  };

  // Defender (role=1) braces inside the shield at (-2.4, 0, 0); attacker (role=0) fires from (10.35, 0.02, 0)
  addFigure(-2.4, 0.0, 0.0, 1.0, 1);
  addFigure(10.35, 0.02, 0.0, -1.0, 0);

  const figuresVertCount = out.length / 8 - figuresVertStart;
  return {
    vertices: new Float32Array(out),
    floorVertStart,
    floorVertCount,
    cliffVertStart,
    cliffVertCount,
    figuresVertStart,
    figuresVertCount,
    totalVerts: out.length / 8,
  };
}
