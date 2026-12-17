import * as T from 'three';

// All detail is built once per valley and grouped by shadow participation.
// A fixed seed keeps the silhouettes registered across comparison viewports.
export function grovePath(z: number) {
  return 0.45 + 1.42 * Math.sin((z - 0.7) * 0.38);
}

export function groveGeometry(ground: (x: number, z: number) => number) {
  let seed = 5792;
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const range = (a: number, b: number) => a + (b - a) * rand();
  type V = [number, number, number];
  const tau = Math.PI * 2;
  const stone = 0xcdbea6,
    moss = 0x758940,
    bark = 0x503c33;
  const pigment = new T.Color();
  const geometry: T.BufferGeometry[] = [];
  let vertices: number[] = [],
    colors: number[] = [];
  function finish() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    geometry.push(g);
    vertices = [];
    colors = [];
  }
  function tri(a: V, b: V, c: V, col: number, k = 1) {
    vertices.push(...a, ...b, ...c);
    pigment.setHex(col).multiplyScalar(k);
    for (let j = 0; j < 3; j++) colors.push(pigment.r, pigment.g, pigment.b);
  }
  function face(a: V, b: V, c: V, d: V, col: number, k = 1) {
    tri(a, b, c, col, k);
    tri(c, d, a, col, k);
  }
  function stoneBlock(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rot: number,
    color = stone,
    brightness = 1,
  ) {
    const co = Math.cos(rot),
      si = Math.sin(rot);
    function point(i: number, j: number, k: number): V {
      return [x + (co * i * w - si * j * h) * 0.5, y + (si * i * w + co * j * h) * 0.5, z + k * d * 0.5];
    }
    const a = point(-1, -1, 1),
      b = point(1, -1, 1),
      c = point(1, 1, 1),
      e = point(-1, 1, 1);
    const f = point(-1, -1, -1),
      g = point(1, -1, -1),
      l = point(1, 1, -1),
      m = point(-1, 1, -1);
    face(a, b, c, e, color, brightness);
    face(g, f, m, l, color, brightness);
    face(e, c, l, m, color, brightness);
    face(f, g, b, a, color, brightness * 0.58);
    face(b, g, l, c, color, brightness * 0.88);
    face(f, a, e, m, color, brightness * 0.88);
  }
  const ico = new T.IcosahedronGeometry(1, 0);
  const pos = ico.attributes.position;
  function lump(x: number, y: number, z: number, w: number, h: number, d: number, color: number, k = 1) {
    const yaw = rand() * tau,
      s = Math.sin(yaw),
      c = Math.cos(yaw);
    function point(i: number): V {
      const a = pos.getX(i),
        b = pos.getZ(i);
      return [x + w * (a * c - b * s), y + h * pos.getY(i), z + d * (a * s + b * c)];
    }
    for (let j = 0; j < pos.count; j += 3)
      tri(point(j), point(j + 1), point(j + 2), color, k * range(0.8, 1.12));
  }
  // Ruined arch with radial voussoirs, stepped imposts and moss along the crown.
  const cx = 1.75,
    cz = -12,
    base = -2.7;
  for (const sign of [-1, 1]) {
    const x = cx + sign * 3.05;
    for (let i = 0; i < 7; i++)
      stoneBlock(
        x,
        base + 0.36 + i * 0.72,
        cz,
        range(1.13, 1.23),
        0.725,
        range(1.35, 1.47),
        0,
        stone,
        range(0.7, 1.12),
      );
    for (const [y, w, h] of [
      [-1.6, 1.64, 0.62],
      [-1.18, 1.43, 0.22],
      [1.96, 1.3, 0.12],
      [2.27, 1.67, 0.32],
    ]) {
      stoneBlock(x, y, cz, w, h, w + 0.15, 0);
    }
    for (let j = 0; j < 6; j++)
      lump(x + range(-0.72, 0.72), 2.43, cz + 0.75, 0.33, range(0.16, 0.42), 0.22, moss);
  }
  for (let i = 0; i < 17; i++) {
    const t = (i * Math.PI) / 17 + 0.001,
      u = ((i + 1) * Math.PI) / 17 - 0.001;
    const outer = i === 8 ? 3.98 : range(3.49, 3.64);
    const half = i === 8 ? 0.91 : range(0.68, 0.75);
    const pt = (a: number, r: number, d: number): V => [cx + r * Math.cos(a), 2.43 + r * Math.sin(a), cz + d];
    const a = pt(t, 2.49, half),
      b = pt(t, outer, half),
      c = pt(u, outer, half),
      d = pt(u, 2.49, half);
    const e = pt(t, 2.49, -half),
      f = pt(t, outer, -half),
      g = pt(u, outer, -half),
      h = pt(u, 2.49, -half);
    face(a, b, c, d, stone, range(0.6, 1.18));
    face(e, h, g, f, stone);
    face(b, f, g, c, stone);
    face(a, d, h, e, stone, 0.6);
    face(a, e, f, b, stone, 0.7);
    face(c, g, h, d, stone, 0.7);
    for (let j = 0; j < 4; j++) {
      const [x, y, z] = pt(range(t, u), outer, range(-0.5, 0.68));
      lump(x, y, z, range(0.22, 0.49), 0.2, 0.38, moss, range(0.62, 1.1));
    }
  }
  // Broken colonnade along the approach.
  for (const [x, z, n] of [
    [-5.9, -9, 6],
    [-4.7, -5, 3],
    [5.25, -5.5, 5],
    [4.7, -2, 2],
    [-2.9, -15, 4],
    [7.2, -14, 7],
  ]) {
    const floor = ground(x, z) - 0.22;
    stoneBlock(x, floor + 0.33, z, 1.65, 0.72, 1.65, 0);
    for (let i = 0; i < n; i++)
      stoneBlock(x, floor + 1.1 + i * 0.82, z, 1.14, 0.83, 1.13, 0.013 * i, stone, range(0.62, 1));
    stoneBlock(x, floor + 0.8 + n * 0.82, z, 1.4, 0.23, 1.4, 0.03, stone);
    lump(x, floor + 0.97 + n * 0.82, z, 0.83, 0.2, 0.76, moss);
  }
  function pine(x: number, z: number, height: number, r: number, detailed: boolean) {
    const y = ground(x, z) - 0.38;
    const lean = range(-0.9, 0.9);
    const n = detailed ? 9 : 6;
    const phase = rand() * tau;
    function ring(t: number, radius: number, j: number): V {
      const a = phase + (j * tau) / n;
      return [x + lean * t + radius * Math.cos(a), y + t * height, z + radius * Math.sin(a)];
    }
    const tint = range(0.55, 1.12);
    for (let j = 0; j < n; j++) {
      const k = range(0.65, 1.4) * tint;
      face(ring(0, r * 1.85, j), ring(0.11, r, j), ring(0.11, r, j + 1), ring(0, r * 1.85, j + 1), bark, k);
      face(ring(0.11, r, j), ring(0.94, 0.07, j), ring(0.94, 0.07, j + 1), ring(0.11, r, j + 1), bark, k);
    }
    const col = rand() < 0.55 ? 0x24645b : 0x4e7944;
    const layers = detailed ? 6 : 4;
    for (let j = 0; j < layers; j++) {
      const t = j / layers;
      const h = 0.42 + t * 0.56;
      const radius = height * range(0.127, 0.19) * (1 - t * 0.72);
      const top: V = [x + lean * (h + 0.22), y + height * (h + 0.22), z];
      const foot: V = [x + lean * h, y + height * h, z];
      const rim: V[] = [];
      const count = detailed ? 22 : 9;
      for (let i = 0; i < count; i++) {
        const a = phase + j + (i * tau) / count;
        const len = radius * (i % 2 ? range(0.54, 0.82) : range(0.88, 1.18));
        rim.push([
          foot[0] + len * Math.cos(a),
          foot[1] + range(-0.23, 0.16) * radius,
          foot[2] + len * Math.sin(a),
        ]);
      }
      for (let i = 0; i < count; i++) {
        const a = rim[i],
          b = rim[(i + 1) % count];
        tri(a, top, b, col, tint * range(0.7, 1.3));
        tri(foot, a, b, col, tint * 0.42);
      }
    }
  }
  for (const [x, z, h, r] of [
    [-5.4, 3, 16, 0.52],
    [6.3, 3, 18, 0.65],
    [-7.2, 0.2, 12, 0.52],
    [7.1, -7, 16, 0.67],
    [-8, -15, 12, 0.41],
    [-3.8, -18, 11, 0.4],
    [6.2, -19, 19, 0.6],
    [-6.5, 10, 18, 0.8],
    [7.8, 11, 15, 0.65],
    [-7, -6.8, 11, 0.4],
    [-10, -12.6, 12, 0.48],
    [-11.2, -18, 17, 0.58],
    [-9.5, -18, 11, 0.38],
  ]) {
    pine(x, z, h, r, true);
  }
  for (let i = 0; i < 146; i++) {
    const z = range(-45, 11);
    const x = z < -19 ? range(-23, 23) : range(8, 22) * (rand() < 0.5 ? -1 : 1);
    const opening = x < 0 && Math.abs(z - x * 1.2 + 4) < 10;
    if (opening || (x > -6 && x < 6 && z > -34)) continue;
    pine(x, z, range(9, 19), range(0.22, 0.52), z > -22 && Math.abs(x) < 14);
  }
  for (let i = 0; i < 135; i++) {
    const z = range(-21, 11),
      x = grovePath(z) + range(2.2, 12) * (rand() < 0.5 ? -1 : 1);
    const r = range(0.25, 1.34);
    const y = ground(x, z);
    lump(x, y, z, r, r * 0.73, r * 0.8, 0x626869);
    if (rand() < 0.72) lump(x, y + 0.47 * r, z, r * 0.83, 0.27 * r, r * 0.67, moss, 0.72);
  }
  finish();
  // The path and understory receive shadows but do not inflate the shadow pass.
  for (let i = 0; i < 47; i++) {
    const z = 11 - i * 0.68;
    for (let j = -1; j <= 1; j++) {
      const x = grovePath(z) + j * 0.77 + range(-0.12, 0.12);
      if (rand() > 0.17) lump(x, ground(x, z) - 0.03, z, 0.61, 0.137, 0.46, 0xb4a080, range(0.6, 1));
    }
  }
  for (let i = 0; i < 2550; i++) {
    const z = range(-17, 12),
      x = range(-10, 10);
    if (Math.abs(x - grovePath(z)) < range(0.85, 1.6)) continue;
    const y = ground(x, z) - 0.042;
    const height = range(0.13, 0.56),
      col = rand() < 0.42 ? 0x799542 : 0x48804a;
    for (let j = 0; j < 7; j++) {
      const t = range(0, tau),
        c = Math.cos(t),
        s = Math.sin(t),
        len = range(0.44, 1.3) * height;
      const w = len * 0.125;
      const a: V = [x - w * s, y, z + w * c],
        b: V = [x + w * s, y, z - w * c],
        tip: V = [x + c * len, y + len, z + s * len];
      tri(a, b, tip, col);
      tri(b, a, tip, col, 0.65);
    }
    if (rand() < 0.055) lump(x, y + height, z, 0.076, 0.079, 0.076, 0xffb439);
  }
  // Small accents use a separate seed to leave the silhouette and lighting unchanged.
  seed = 1607;
  const floor = ground(cx, cz);
  stoneBlock(cx, floor + 0.22, cz, 1.5, 0.54, 1.5, 0, stone);
  stoneBlock(cx, floor + 0.78, cz, 0.87, 0.66, 0.87, 0, stone, 0.78);
  stoneBlock(cx, floor + 1.15, cz, 1.1, 0.18, 1.1, 0, stone);
  for (const side of [-1, 1]) {
    for (let j = 0; j < 19; j++) {
      const x = cx + side * range(2.38, 3.79);
      const top = range(2.37, 2.58);
      const count = Math.floor(range(2, 10));
      for (let i = 0; i < count; i++)
        lump(
          x + Math.sin(i + j) * 0.079,
          top - i * 0.107,
          cz + 0.94,
          0.12,
          0.13,
          0.085,
          i % 2 ? 0x679443 : 0x98b84e,
          range(0.63, 1.23),
        );
    }
  }
  // Ferns on the verges have paired leaflets along a curved rachis.
  for (let j = 0; j < 88; j++) {
    const z = range(-10, 8),
      x = grovePath(z) + (j % 2 ? 1 : -1) * range(1.56, 4.8),
      y = ground(x, z);
    for (let k = 0; k < 6; k++) {
      const t = (tau * k) / 6 + rand() * 0.58,
        co = Math.cos(t),
        si = Math.sin(t),
        len = range(0.38, 0.92);
      const at = (u: number, v: number): V => [
        x + len * (u * co + v * si),
        y + len * (1.6 * u - 1.14 * u * u),
        z + len * (u * si - v * co),
      ];
      for (let l = 1; l < 8; l++) {
        const u = l / 9;
        for (const side of [-1, 1]) {
          const a = at(u, 0),
            b = at(u + 0.14, 0),
            c = at(u + 0.14, side * 0.16 * (1 - u * u));
          const green = l < 5 ? 0x518543 : 0x95bd52;
          tri(a, b, c, green);
          tri(a, c, b, green);
        }
      }
    }
  }
  ico.dispose();
  finish();
  return geometry;
}
