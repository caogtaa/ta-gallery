import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Position and pigment stay in object space as the sailboat rocks.
type V = [number, number, number];
function batch() {
  const parts: T.BufferGeometry[] = [];
  function paint(geometry: T.BufferGeometry, pigment: number, kind = 0) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    g.deleteAttribute('uv');
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    const attr = new Float32Array(count * 4);
    const rgb = [(pigment >> 16) / 255, ((pigment >> 8) & 255) / 255, (pigment & 255) / 255, kind];
    for (let i = 0; i < count; i++) attr.set(rgb, i * 4);
    g.setAttribute('pigment', new T.BufferAttribute(attr, 4));
    parts.push(g);
  }
  function finish() {
    const g = mergeGeometries(parts);
    parts.forEach((part) => part.dispose());
    return g;
  }
  return { paint, finish };
}

export function junk() {
  const { paint, finish } = batch();
  const ink = 0x243738,
    wood = 0x71412c,
    gold = 0xe4b16b,
    red = 0xcf4325;
  function box(x: number, y: number, z: number, w: number, h: number, d: number, c: number) {
    paint(new T.BoxGeometry(w, h, d).translate(x, y, z), c);
  }
  function spar(a: V, b: V, r: number, col = ink) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b);
    const dir = end.clone().sub(start);
    const g = new T.CylinderGeometry(r, r, dir.length(), 6);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize()));
    g.translate(...start.lerp(end, 0.5).toArray());
    paint(g, col);
  }
  function panel(fn: (u: number, v: number) => V, n: number, m: number, c: number, kind = 0) {
    const coords: number[] = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const a = fn(i / n, j / m),
          b = fn((i + 1) / n, j / m),
          d = fn(i / n, (j + 1) / m),
          e = fn((i + 1) / n, (j + 1) / m);
        coords.push(...a, ...b, ...d, ...b, ...e, ...d);
      }
    paint(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(coords, 3)), c, kind);
  }
  function hull(u: number, v: number, side: number): V {
    const t = u * 2 - 1;
    return [
      t * (2.31 + 0.34 * v),
      -0.22 + 0.61 * v + 0.32 * t ** 4 + 0.1 * t,
      side * (0.37 + 0.29 * v) * (1 - 0.89 * t ** 4),
    ];
  }
  for (const side of [-1, 1]) {
    panel((u, v) => hull(u, v, side), 32, 1, 0x493833);
    for (const [level, r, col] of [
      [1, 0.052, ink],
      [0.85, 0.024, gold],
      [0.65, 0.024, wood],
    ]) {
      for (let i = 0; i < 24; i++) spar(hull(i / 24, level, side), hull((i + 1) / 24, level, side), r, col);
    }
    for (const u of [0, 1]) spar(hull(u, 0, side), hull(u, 1, side), 0.063, ink);
  }
  panel((u, v) => hull(u, 1, v * 2 - 1), 32, 1, wood);
  for (const end of [0, 1]) panel((u, v) => hull(end, v, u * 2 - 1), 1, 1, ink);
  // Low awning, lattice doors and a pair of paper lanterns.
  box(-1.33, 0.69, 0, 1.47, 0.62, 1.03, 0xeac896);
  for (const side of [-1, 1]) {
    for (let i = 0; i <= 8; i++) box(-2.05 + i * 0.18, 0.71, side * 0.528, 0.038, 0.63, 0.04, wood);
    for (const h of [0.48, 0.86, 0.98]) box(-1.33, h, side * 0.535, 1.51, 0.035, 0.04, ink);
    panel(
      (u, v) => [-2.26 + 1.89 * u, 1.27 - 0.29 * v + 0.085 * (u * 2 - 1) ** 4, side * 0.71 * v],
      16,
      1,
      ink,
    );
    const x = -0.48,
      z = side * 0.53;
    spar([x, 1.08, z], [x, 0.52, z], 0.014);
    paint(new T.SphereGeometry(0.13, 10, 7).scale(1, 1.27, 1).translate(x, 0.797, z), red, 1);
  }
  spar([-2.29, 1.32, 0], [-0.34, 1.32, 0], 0.048);
  function sail(x: number, h: number, w: number, y: number, m: number, z: number) {
    const top = h + y;
    spar([x, 0.34, z], [x, top + 0.2, z], 0.041, wood);
    spar([x, top + 0.08, z], [2.61, 0.77, 0], 0.011);
    spar([x, top + 0.08, z], [-2.53, 0.58, 0], 0.01);
    function point(u: number, v: number): V {
      const l = w * (1 - 0.42 * v * v);
      return [
        x + (u - 0.68) * l - 0.08 * Math.sin(v * 3.14),
        y + h * v + u * (0.13 - 0.53 * v),
        z + 0.29 * w * Math.sin(u * Math.PI) * (0.86 - 0.38 * v) + 0.035 * Math.sin(v * m * Math.PI) ** 2,
      ];
    }
    panel(point, 14, m * 4, red, 1);
    for (let j = 0; j <= m; j++)
      for (let i = 0; i < 10; i++)
        spar(point(i / 10, j / m), point((i + 1) / 10, j / m), j === m || j === 0 ? 0.022 : 0.013, 0x6b3125);
    for (const u of [0, 1])
      for (let j = 0; j < m; j++) spar(point(u, j / m), point(u, (j + 1) / m), 0.018, wood);
    panel(
      (u, v) => [
        x - u * 0.79,
        top + 0.15 - 0.16 * v * (1 - u) + 0.066 * Math.sin(5 * u),
        z + 0.07 * Math.sin(6 * u),
      ],
      12,
      1,
      red,
      1,
    );
  }
  sail(0.07, 3.54, 2.1, 1.24, 8, 0.025);
  sail(1.66, 2.48, 1.38, 0.74, 6, -0.08);
  return finish();
}

export function cliffs() {
  const { paint, finish } = batch();
  let state = 84;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  function crag(x: number, z: number, r: number, h: number) {
    // Static tiers for the three ranges. Fine streaks come from the shader.
    const [n, m] = z < -35 ? [14, 9] : z < -18 ? [23, 14] : h > 3 ? [37, 23] : [18, 10];
    const points: number[] = [],
      indices: number[] = [];
    const phase = random() * 6.28,
      lean = (random() - 0.5) * 0.97;
    for (let i = 0; i <= m; i++)
      for (let j = 0; j < n; j++) {
        const a = (2 * Math.PI * j) / n,
          v = i / m;
        const b = a + phase + v * 0.33;
        const flute =
          0.12 * Math.sin(5 * b + v * 3) + 0.095 * Math.cos(9 * b - v * 2) + 0.068 * Math.sin(17 * b + v * 6);
        const scale =
          r *
          (1 + flute + 0.044 * Math.sin(21 * v + phase + a * 3)) *
          Math.pow(1 - v, h > 3 ? 0.69 : 0.41) *
          (0.86 + 0.14 * Math.cos(v * 4));
        points.push(
          x + scale * Math.cos(a) + lean * v * r,
          h * (v + (0.072 * Math.sin(a * 3 + phase) + 0.042 * Math.cos(b * 8)) * Math.sin(Math.PI * v)) -
            0.18,
          z + scale * Math.sin(a) * 0.78,
        );
        if (i < m) {
          const a0 = i * n + j,
            b0 = i * n + ((j + 1) % n);
          indices.push(a0, a0 + n, b0, b0, a0 + n, b0 + n);
        }
      }
    const g = new T.BufferGeometry()
      .setAttribute('position', new T.Float32BufferAttribute(points, 3))
      .setIndex(indices);
    g.computeVertexNormals();
    paint(g, random() > 0.5 ? 0x347c80 : 0x408578, 2);
  }
  // Stagger silhouettes so the pale channel remains open beyond the sail.
  for (let row = 0; row < 3; row++)
    for (let i = -7; i <= 7; i++) {
      const x = i * (3.65 + row * 1.65) + random() * 2;
      const h = (4 + random() * 10 + row * 2) * (Math.abs(x - 4) < 6 ? 0.37 : 1);
      crag(x, -34 - 17 * row - random() * 5, 3.3 + row * 1.7, h);
    }
  return finish();
}
