import * as THREE from 'three';

// Coordinates u and v are the horizontal and receding axes of the initial view.
// The geometry stays in world space when the camera orbits.
const K = Math.SQRT1_2;
export const world = (u: number, y: number, v: number) => new THREE.Vector3((u + v) * K, y, (v - u) * K);
export function randomStream(seed: number) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
const { sin, cos, hypot, exp } = Math;
export function hill(u: number, v: number) {
  const noise =
    0.31 * sin(0.71 * u + 0.43 * v) +
    0.29 * cos(0.44 * u - 0.82 * v) +
    0.092 * sin(1.32 * u + 0.84 * v) +
    0.065 * cos(1.7 * v - 1.1 * u);
  const creek = v - 4.5 + 1.95 * sin(u * 0.52 + 0.8) - 0.16 * u;
  const bank = 1.18 * exp(-creek * creek * 0.36);
  const field =
    0.59 +
    noise +
    0.45 * sin(0.57 * u - 0.32 * v + 0.8) +
    0.18 * cos(1.51 * u + 0.78 * v) +
    0.67 * exp(-0.1 * ((u + 4) ** 2 + (v + 5) ** 2)) -
    bank;
  return THREE.MathUtils.lerp(0.32, field, THREE.MathUtils.smoothstep(hypot(u, v), 2.1, 4.3));
}
const size = 72,
  segments = 256;
const step = size / segments;
export type Footprint = [number, number, number, number];
export function makeField(footprints: Footprint[] = []) {
  const ground = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
  const pos = ground.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i);
    pos.setY(i, hill((x - z) * K, (x + z) * K));
  }
  ground.computeVertexNormals();
  const normals = ground.attributes.normal;
  // Use the exact diagonal of PlaneGeometry. Both attributes come from the
  // triangle touched by the root, including the steep banks at the waterline.
  const n = new THREE.Vector3();
  const data: number[] = [],
    rnd = randomStream(630);
  const stride = segments + 1;
  const extent = 18,
    spacing = 0.159;
  for (let v = -extent; v < extent; v += spacing) {
    for (let u = -extent; u < extent; u += spacing) {
      const a = u + spacing * rnd(),
        b = v + spacing * rnd();
      if (hypot(a, b) > extent) continue;
      const x = (a + b) * K,
        z = (b - a) * K;
      const fx = (x + size / 2) / step,
        fz = (z + size / 2) / step;
      const i = Math.floor(fx),
        j = Math.floor(fz);
      const s = fx - i,
        t = fz - j;
      const origin = i + stride * j;
      const flip = s + t > 1;
      const p = flip ? origin + stride + 1 : origin;
      const q = origin + 1,
        r = origin + stride;
      const wq = flip ? 1 - t : s,
        wr = flip ? 1 - s : t,
        wp = 1 - wq - wr;
      const y = wp * pos.getY(p) + wq * pos.getY(q) + wr * pos.getY(r);
      if (y < 0.016) continue;
      for (let k = 0; k < 3; k++)
        n.setComponent(
          k,
          wp * normals.getComponent(p, k) + wq * normals.getComponent(q, k) + wr * normals.getComponent(r, k),
        );
      n.normalize();
      const lush = sin(0.93 * a + 0.86 * b) + cos(1.9 * b - 0.79 * a) + 0.55 * sin(3 * a + 1.89 * b);
      const accent = rnd() < (lush > 1.46 ? 0.105 : 0.005);
      // Pack an occupancy bit above the six sprite indices. Hiding the ruins
      // restores grass at those roots without rebuilding the instance buffer.
      const covered =
        hypot(a, b) < 1.91 || footprints.some(([u, v, w, d]) => Math.abs(a - u) < w && Math.abs(b - v) < d);
      data.push(x, y, z, Math.floor(rnd() * 6) + (covered ? 8 : 0), n.x, n.y, n.z, accent ? 1 + rnd() : rnd());
    }
  }
  // Stable, spatially uniform prefixes for the density slider.
  for (let i = data.length / 8 - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    for (let k = 0; k < 8; k++) {
      const a = i * 8 + k,
        b = j * 8 + k;
      [data[a], data[b]] = [data[b], data[a]];
    }
  }
  const grass = new THREE.InstancedBufferGeometry();
  grass.setAttribute('position', new THREE.Float32BufferAttribute([-4, 0, 0, 4, 0, 0, 4, 8, 0, -4, 8, 0], 3));
  grass.setIndex([0, 1, 2, 0, 2, 3]);
  const roots = new THREE.InstancedInterleavedBuffer(Float32Array.from(data), 8);
  grass.setAttribute('root', new THREE.InterleavedBufferAttribute(roots, 4, 0));
  grass.setAttribute('normalSeed', new THREE.InterleavedBufferAttribute(roots, 4, 4));
  grass.instanceCount = data.length / 8;
  return { grass, ground, count: grass.instanceCount };
}

// Hand-placed blade paths. A row contains all five poses of one tuft.
// Generate the bend before uploading so wind never stretches a single texel.
export function sprites() {
  const masks = [
    ['........', '........', '.....#..', '..#..#..', '...#.#.#', '.#.####.', '.######.', '########'],
    ['........', '........', '........', '...#....', '.#.#..#.', '.####.#.', '#######.', '########'],
    ['........', '..#.....', '...#....', '...#..#.', '.#.#.#..', '..####..', '..#####.', '.######.'],
    ['........', '........', '........', '........', '......#.', '.#..#.#.', '..#####.', '.#######'],
    ['........', '....#...', '....#...', '..#.#...', '..#.##..', '#.####.#', '.######.', '#######.'],
    ['........', '........', '........', '.....#..', '..#..#..', '..#.##..', '.#####.#', '########'],
    ['........', '...@....', '..@@@...', '...@....', '...#..#.', '.#.#.#..', '..###...', '.#####..'],
    ['...@....', '...@@...', '...@....', '...#....', '...#..#.', '..##.#..', '..####..', '.######.'],
  ];
  const bytes = new Uint8Array(40 * 64);
  masks.forEach((mask, row) =>
    mask.forEach((line, i) => {
      const y = 7 - i;
      for (let pose = -2; pose <= 2; pose++) {
        const shift = Math.round((pose * y * y) / 43);
        for (let j = 0; j < 8; j++) {
          const value = line[j];
          if (value === '.') continue;
          const x = THREE.MathUtils.clamp(j + shift, 0, 7);
          bytes[(row * 8 + y) * 40 + (pose + 2) * 8 + x] = value === '@' ? 255 : 128;
        }
      }
    }),
  );
  const atlas = new THREE.DataTexture(bytes, 40, 64, THREE.RedFormat);
  atlas.needsUpdate = true;
  return atlas;
}

// Tileable canopy coverage, broad cloud banks and fine surface breakup.
export function cloudMap() {
  const n = 256,
    rnd = randomStream(841);
  function grid(w: number) {
    const values = Float32Array.from({ length: w * w }, rnd);
    const at = (x: number, y: number) => values[(x % w) + (y % w) * w];
    return (x: number, y: number) => {
      const a = (x * w) / n,
        b = (y * w) / n,
        i = Math.floor(a),
        j = Math.floor(b);
      const u = THREE.MathUtils.smoothstep(a - i, 0, 1),
        v = THREE.MathUtils.smoothstep(b - j, 0, 1);
      return (
        (1 - v) * (at(i, j) * (1 - u) + at(i + 1, j) * u) + v * (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u)
      );
    };
  }
  const low = grid(5),
    mid = grid(12),
    fine = grid(32),
    leaves = grid(79);
  const bytes = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = 4 * (x + n * y);
      bytes[i] = 255 * (0.54 * low(x, y) + 0.28 * mid(x, y) + 0.13 * fine(x, y) + 0.05 * leaves(x, y));
      bytes[i + 1] = 255 * (0.7 * mid(x, y) + 0.3 * fine(x, y));
      bytes[i + 2] = 255 * leaves(x, y);
      bytes[i + 3] = 255 * rnd();
    }
  const tex = new THREE.DataTexture(bytes, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
