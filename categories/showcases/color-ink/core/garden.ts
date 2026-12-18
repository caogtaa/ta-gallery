import { spring } from './spring';
import { northTower } from './northTower';
import { sequence } from '@categories/foliage/ghibli-grass/meadow';
import { v, polar, Strokes, tau, type V } from './brushwork';
const wood = 0x894c35,
  dark = 0x482e25,
  stone = 0xdacbb3,
  white = 0xfff5db,
  ink = 0x253e40,
  tile = 0x58817c;
const ground = 0.55;
export const islands = [
  [-6.7, 0, 8.6, 8.5],
  [10, 3, 3.8, 3.5],
  [10, -7, 5.4, 4.5],
  [-1, -9, 6.5, 3.6],
];
export function bank(i: number, t: number) {
  const [x, z, w, d] = islands[i];
  const r = 1 + 0.033 * Math.sin(7 * t + i) + 0.026 * Math.cos(5 * t);
  return v(x + w * r * Math.cos(t), ground, z + d * r * Math.sin(t));
}
// Rectangles in XZ. The paving and the planting exclusions use the same plan.
type Rect = [number, number, number, number];
const walks: Rect[] = [
  [-9, -0.35, -9, 6.15],
  [-9, 3, 1, 3],
  [7.48, 3, 9.3, 3],
  [-4.86, -6, -4.86, 3],
  [-7.35, -6, -4.86, -6],
  [-7.35, -10.6, -7.35, -6],
  [-7.35, -10.6, -6.5, -10.6],
  [-4.86, 1.05, -1, 1.05],
  [-1, -8.85, -1, 1.05],
  [1.14, -10.6, 2, -10.6],
  [6, -10.6, 6.41, -10.6],
  [6.41, -10.6, 6.41, -9],
  [11, -5.22, 11, -5],
  [11, 1, 11, 1.45],
];
const reserved: Rect[] = [
  [6.5, -6.9, 9.55, -2.04],
  [-12.4, -4.4, -5.6, -0.28],
  [-4.32, 1.38, 0.32, 4.62],
  [-3.32, 4.6, -0.68, 8],
  [-5, 7.9, 1, 11.4],
  [-3.15, -12.36, 1.15, -8.84],
  [-6.5, -11.4, 8, -9.8],
  [1, 2.16, 7.48, 3.84],
  [9.2, 1.37, 12.8, 4.64],
  [10.15, -7.3, 11.85, 1.38],
  [9.14, -10.8, 12.86, -7.2],
  [7.15, -9.8, 9.15, -8.2],
  [-3.6, -7.6, 1.6, -7.1],
  [-13.3, 4.1, -4.7, 4.6],
  [-6.1, 7.42, -4.55, 8.95],
];
export function clearForPlanting(x: number, z: number, r: number) {
  const touches = ([x0, z0, x1, z1]: Rect, pad: number) =>
    x >= x0 - pad && x <= x1 + pad && z >= z0 - pad && z <= z1 + pad;
  if (walks.some((a) => touches(a, r + 0.74)) || reserved.some((a) => touches(a, r))) return false;
  const t = Math.max(0, Math.min(1, (x + 9) / 3.61));
  return Math.hypot(x + 9 - 3.61 * t, z - 6.19 - 0.31 * t - 1.06 * t * t) > r + 0.48;
}
export function garden() {
  const g = new Strokes(),
    rng = sequence(25);
  const box = g.box.bind(g),
    line = g.stroke.bind(g);
  function rock(p: V, r: number, h: number) {
    if (!clearForPlanting(p.x, p.z, r * 1.16)) return;
    const c = rng() < 0.5 ? 0xb4ac99 : 0x888983;
    const ring = (y: number, s: number) =>
      Array.from({ length: 8 }, (_, i) =>
        polar(p, (tau * i) / 8 + y * 0.3, r * s * (0.7 + 0.46 * rng()), h * (y + 0.12 * rng())),
      );
    let prev = ring(-0.24, 0.86);
    for (const [y, s] of [
      [0.46, 1],
      [0.87, 0.57],
      [0.99, 0.27],
    ]) {
      const next = ring(y, s);
      for (let j = 0; j < 8; j++) {
        const k = (j + 1) % 8;
        g.face(c, prev[j], next[j], next[k]);
        g.face(c, prev[j], next[k], prev[k]);
      }
      prev = next;
    }
    g.face(c, ...prev.reverse());
  }
  islands.forEach(([x, z], i) => {
    for (let j = 0; j < 88; j++) {
      const a = bank(i, (j * tau) / 88),
        b = bank(i, ((j + 1) * tau) / 88);
      g.kind = 4;
      g.face(white, v(x, ground, z), b, a);
      g.kind = 3;
      g.face(stone, a, b, v(b.x, -0.2, b.z), v(a.x, -0.2, a.z));
      if (rng() < 0.6) rock(v(a.x, 0, a.z), 0.27 + rng() * 0.61, 0.38 + rng() * 0.8);
    }
  });
  // A hipped roof interpolates from a short ridge to four swept corners.
  function roof(x: number, y: number, z: number, w: number, d: number, h: number, ridge = 0.46) {
    const rim = (i: number) => v(i === 0 || i === 3 ? -w : w, 0, i < 2 ? -d : d);
    for (let i = 0; i < 4; i++) {
      const a = rim(i),
        b = rim((i + 1) % 4);
      const point = (u: number, t: number) => {
        const p = a.clone().lerp(b, u);
        const top = (i % 2 ? Math.sign(a.x) : p.x / w) * w * ridge;
        return v(
          x + top * (1 - t) + p.x * t,
          y + h * ((1 - t) ** 2 + 0.32 * (2 * u - 1) ** 6 * t ** 3),
          z + p.z * t,
        );
      };
      const n = Math.ceil(a.distanceTo(b) / 0.16);
      for (let j = 0; j < n; j++) {
        for (let k = 0; k < 5; k++) {
          const u = j / n,
            s = (j + 1) / n,
            t = k / 5,
            l = (k + 1) / 5;
          const A = point(u, t),
            B = point(u, l),
            C = point(s, l),
            D = point(s, t);
          g.face(j % 3 ? tile : 0x668b82, A, B, C, D);
          const width = j === 0 ? 0.065 : 0.014;
          const across = point(u + width / (n * 0.16), t),
            end = point(u + width / (n * 0.16), l);
          g.face(ink, A.clone().setY(A.y + 0.018), B.clone().setY(B.y + 0.018), end, across);
          if (!j) line(A, B, 0.053, ink);
          if (k === 4) {
            const drop = (p: V) => v(p.x, p.y - 0.14, p.z);
            g.face(ink, B, C, drop(C), drop(B));
            line(B, C, 0.032, 0x99aca0, 0.032, 4);
          }
        }
      }
      const p = point(0, 1);
      line(p, v(p.x + a.x * 0.055, p.y + h * 0.24, p.z + a.z * 0.055), 0.071, ink, 0.012);
    }
    if (ridge) line(v(x - w * ridge - 0.1, y + h, z), v(x + w * ridge + 0.1, y + h, z), 0.082, ink);
    else line(v(x, y + h, z), v(x, y + h + 0.48, z), 0.15, 0xb28a55, 0.025, 8);
  }
  function rail(a: V, b: V, c = stone) {
    const n = Math.ceil(a.distanceTo(b) / 1.25);
    for (let i = 0; i <= n; i++) {
      const p = a.clone().lerp(b, i / n);
      line(p, polar(p, 0, 0, 0.68), 0.075, c, 0.075, 6);
    }
    for (const h of [0.15, 0.54]) line(polar(a, 0, 0, h), polar(b, 0, 0, h), 0.053, c);
  }
  function column(x: number, z: number, y: number, h: number) {
    line(v(x, y, z), v(x, y + h, z), 0.106, wood, 0.096, 8);
    box(x, y + 0.1, z, 0.32, 0.2, 0.32, stone);
    box(x, y + h - 0.23, z, 0.38, 0.16, 0.38, dark);
  }
  function hall(
    x: number,
    z: number,
    y: number,
    w: number,
    d: number,
    h: number,
    style: 'closed' | 'open' | 'through' = 'open',
  ) {
    box(x, y - 0.13, z, 2 * w + 0.62, 0.26, 2 * d + 0.6, stone);
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) column(x + w * s, z + d * t, y, h);
      box(x, y + h - 0.12, z + d * s, 2 * w + 0.65, 0.26, 0.22, wood);
      box(x + w * s, y + h - 0.12, z, 0.22, 0.26, 2 * d + 0.6, wood);
    }
    if (style === 'through') {
      // Open east, west and south bays under the upper floors.
      box(x, y + h / 2, z - d, 2 * w, h, 0.14, white);
      for (const s of [-1, 1]) {
        box(x + s * (w - 0.25), y + h / 2, z + d, 0.45, h, 0.13, white);
        column(x + s * (w - 0.51), z + d, y, h);
      }
    }
    if (style === 'closed') {
      box(x, y + h / 2, z, 2 * w - 0.1, h, 2 * d - 0.35, white);
      for (let i = -2; i <= 2; i++) {
        const a = x + i * w * 0.39;
        box(a, y + h * 0.43, z + d - 0.09, w * 0.34, h * 0.86, 0.19, wood);
        box(a, y + h * 0.54, z + d + 0.012, w * 0.29, h * 0.48, 0.04, 0xe6cda5);
        for (let j = -2; j <= 2; j++)
          box(a + j * w * 0.056, y + h * 0.54, z + d + 0.04, 0.035, h * 0.5, 0.046, dark);
        for (let j = -1; j <= 1; j++)
          box(a, y + h * (0.54 + j * 0.18), z + d + 0.04, w * 0.29, 0.045, 0.05, dark);
      }
    }
    if (style === 'through') northTower(g, x, z, y + h);
    else roof(x, y + h, z, w + 0.66, d + 0.62, Math.min(1.52, w * 0.59), style === 'closed' ? 0.55 : 0);
  }
  // White walls with an actual circular passage and a tiled undulating cap.
  function moon(x: number, z: number, w: number) {
    const top = (a: number) => 2.96 + 0.24 * Math.cos(a * 1.22);
    for (let i = 0; i < 64; i++) {
      const t = (i * Math.PI) / 64,
        l = ((i + 1) * Math.PI) / 64;
      const arc = (a: number, s: number) => v(x + 1.07 * Math.cos(a), 1.55 + s * 1.07 * Math.sin(a), z);
      for (const s of [-1, 1]) {
        const a = arc(t, s),
          b = arc(l, s);
        line(a, b, 0.055, 0x857d6c);
        for (const dz of [-0.09, 0.09]) {
          const edge = (p: V) => v(p.x, s > 0 ? top(p.x - x) : 0.4, z + dz);
          g.face(white, v(a.x, a.y, z + dz), v(b.x, b.y, z + dz), edge(b), edge(a));
        }
        g.face(
          stone,
          v(a.x, a.y, z - 0.09),
          v(a.x, a.y, z + 0.09),
          v(b.x, b.y, z + 0.09),
          v(b.x, b.y, z - 0.09),
        );
      }
    }
    for (const s of [-1, 1]) {
      box(x + w * s, (top(w) + 0.4) / 2, z, 0.085, top(w) - 0.4, 0.18, white);
    }
    for (let i = -40; i < 40; i++) {
      const a = (w * i) / 40,
        b = (w * (i + 1)) / 40;
      if (Math.abs((a + b) / 2) > 1.07)
        for (const dz of [-0.09, 0.09]) {
          const l = a < 0 ? a : Math.max(a, 1.07),
            r = b > 0 ? b : Math.min(b, -1.07);
          g.face(
            white,
            v(x + l, 0.4, z + dz),
            v(x + l, top(l), z + dz),
            v(x + r, top(r), z + dz),
            v(x + r, 0.4, z + dz),
          );
        }
      for (const dz of [-0.255, 0.255]) {
        g.face(
          ink,
          v(x + a, top(a) - 0.07, z + dz),
          v(x + a, top(a) + 0.07, z + dz),
          v(x + b, top(b) + 0.07, z + dz),
          v(x + b, top(b) - 0.07, z + dz),
        );
        g.face(
          ink,
          v(x + a, top(a) - 0.07, z),
          v(x + a, top(a) - 0.07, z + dz),
          v(x + b, top(b) - 0.07, z + dz),
          v(x + b, top(b) - 0.07, z),
        );
      }
      g.face(
        ink,
        v(x + a, top(a) + 0.07, z - 0.255),
        v(x + a, top(a) + 0.07, z + 0.255),
        v(x + b, top(b) + 0.07, z + 0.255),
        v(x + b, top(b) + 0.07, z - 0.255),
      );
      line(v(x + a, top(a) + 0.09, z - 0.26), v(x + a, top(a) + 0.09, z + 0.26), 0.047, tile);
    }
  }
  // Each flight joins the low pavement to the exact platform edge.
  function steps(x: number, z: number, dx: number, dz: number, low: number, high: number, count: number) {
    for (let j = 0; j < count; j++) {
      const t = (j + 0.5) / count,
        top = low + ((high - low) * (j + 1)) / (count + 1);
      box(
        x + t * dx,
        (top + 0.4) / 2,
        z + t * dz,
        dx ? Math.abs(dx) / count : 1.48,
        top - 0.4,
        dz ? Math.abs(dz) / count : 1.48,
        stone,
      );
    }
  }
  for (const [x, z, X, Z] of walks) {
    const n = Math.ceil(Math.hypot(X - x, Z - z) / 0.52);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      box(
        x + t * (X - x),
        0.46,
        z + t * (Z - z),
        X === x ? 1.48 : (X - x) / n,
        0.24,
        Z === z ? 1.48 : (Z - z) / n,
        stone,
      );
    }
  }
  // Staggered paving from the moon gate to the west steps.
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const p = v(-9 + 3.61 * t, 0.555, 6.19 + 0.31 * t + 1.06 * t * t);
    const rim = Array.from({ length: 7 }, (_, j) =>
      polar(p, (tau * j) / 7, 0.37 + 0.076 * Math.sin(i * 8 + j * 17), 0.04),
    );
    g.face(i % 2 ? stone : 0xe6d7ba, ...rim.reverse());
  }
  steps(-5.39, 7.46, 0, 0.95, 0.58, 0.74, 3);
  box(-5.19, 0.6, 8.43, 1.35, 0.28, 0.86, stone);
  hall(-9, -2.3, 0.77, 3, 1.72, 2.65, 'closed');
  steps(-9, 0.05, 0, -0.33, 0.58, 0.77, 1);
  hall(-2, 3, 0.77, 2, 1.31, 2.3);
  rail(v(-4, 0.77, 1.69), v(-0.1, 0.77, 1.69), wood);
  steps(-4.66, 3, 0.35, 0, 0.58, 0.77, 1);
  steps(0.66, 3, -0.35, 0, 0.58, 0.77, 1);
  roof(-2, 3.82, 3, 1.98, 1.43, 1.17, 0.42);
  box(-2, 3.41, 3, 2.7, 0.85, 1.71, wood);
  moon(-9, 4.35, 4.28);
  moon(-1, -7.35, 2.52);
  hall(-1, -10.6, 0.77, 1.83, 1.45, 2.58, 'through');
  steps(-1, -8.45, 0, -0.4, 0.58, 0.77, 1);
  hall(11, 3, 0.78, 1.46, 1.32, 2.31);
  rail(v(9.54, 0.78, 4.32), v(12.46, 0.78, 4.32), wood);
  rail(v(12.46, 0.78, 4.32), v(12.46, 0.78, 1.68), wood);
  steps(8.87, 3, 0.36, 0, 0.58, 0.78, 1);
  steps(11, 1.04, 0, 0.34, 0.58, 0.78, 1);
  box(11, 0.9, -9, 3.7, 1.2, 3.56, stone);
  hall(11, -9, 1.62, 1.54, 1.48, 2.42);
  rail(v(9.46, 1.62, -10.48), v(12.54, 1.62, -10.48), wood);
  rail(v(12.54, 1.62, -10.48), v(12.54, 1.62, -7.52), wood);
  for (const side of [-1, 1]) {
    rail(v(7.15, 0.58, -9 + side * 0.78), v(9.15, 1.62, -9 + side * 0.78));
    rail(v(11 + side * 0.78, 0.58, -5.22), v(11 + side * 0.78, 1.62, -7.22));
  }
  steps(7.15, -9, 2, 0, 0.58, 1.62, 6);
  steps(11, -5.22, 0, -2, 0.58, 1.62, 6);
  for (let i = 0; i < 22; i++)
    rock(v(12.9 + rng() * 1.1, 0.42, -8 + rng() * 3), 0.34 + rng() * 0.59, 0.55 + rng() * 1.21);
  spring(g);
  // Galleries on piles along the north and east banks.
  function gallery(x: number, z: number, n: number, alongX: boolean) {
    for (let j = 0; j < n; j++) {
      const a = x + (alongX ? 2 * j : 0),
        b = z + (alongX ? 0 : 2 * j);
      box(a, 0.57, b, alongX ? 2 : 1.6, 0.24, alongX ? 1.6 : 2, stone);
      for (const s of [-1, 1]) {
        const p = v(a + (alongX ? -1 : 0.68 * s), 0.69, b + (alongX ? 0.68 * s : -1)),
          q = alongX ? v(p.x + 2, 0.69, p.z) : v(p.x, 0.69, p.z + 2);
        // Recess end posts under the verge to leave the corner landings clear.
        if (j === 0) p.lerp(q, 0.09);
        if (j === n - 1) q.lerp(p, 0.09);
        column(p.x, p.z, -0.18, 2.75);
        line(polar(p, 0, 0, 1.82), polar(q, 0, 0, 1.82), 0.088, wood);
        if (j === n - 1) column(q.x, q.z, -0.18, 2.75);
        line(p, q, 0.053, wood);
        line(polar(p, 0, 0, 0.39), polar(q, 0, 0, 0.39), 0.049, wood);
        const edge = (u: number, d: number) =>
          v(a + (alongX ? u : d * s), 2.95 - 0.48 * d, b + (alongX ? d * s : u));
        const underside = (u: number, d: number) => polar(edge(u, d), 0, 0, -0.067);
        g.face(tile, edge(-1, 0), edge(1, 0), edge(1, 1), edge(-1, 1));
        g.face(dark, underside(-1, 0), underside(1, 0), underside(1, 1), underside(-1, 1));
        g.face(wood, edge(-1, 1), edge(1, 1), underside(1, 1), underside(-1, 1));
        for (const end of [-1, 1])
          if (end < 0 ? j === 0 : j === n - 1)
            g.face(wood, edge(end, 0), edge(end, 1), underside(end, 1), underside(end, 0));
        for (let k = -6; k < 6; k++) line(edge(k / 6, 0), edge(k / 6, 1), 0.023, ink, 0.023, 4);
      }
    }
  }
  gallery(-5.5, -10.6, 1, true);
  box(-3.32, 0.56, -10.6, 0.36, 0.26, 1.6, stone);
  gallery(11, -4, 3, false);
  gallery(3, -10.6, 2, true);
  // Stone landings where the path turns above open water.
  for (const [x, z] of [
    [-7.35, -10.6],
    [-7.35, -6],
    [-4.86, -6],
    [-4.86, 1.05],
    [-1, 1.05],
    [6.41, -10.6],
    [6.41, -9],
  ]) {
    box(x, 0.45, z, 1.48, 0.26, 1.48, stone);
  }
  for (const [x, z] of [
    [-7.35, -10.6],
    [-7.35, -8.8],
    [6.41, -10.6],
    [-1, -5],
    [-1, -3],
    [-1, -1],
  ]) {
    for (const s of [-1, 1]) box(x + s * 0.53, 0.18, z, 0.19, 0.69, 0.19, wood);
  }
  rail(v(-1.72, 0.58, -5.7), v(-1.72, 0.58, -0.03), wood);
  rail(v(-0.28, 0.58, -5.7), v(-0.28, 0.58, 1.72), wood);
  // Stone arch with a curved soffit.
  for (let i = 0; i < 24; i++) {
    const arch = (k: number, s: number, h: number) =>
      v(1 + k * 0.27, 0.58 + h + 1.16 * Math.sin((Math.PI * k) / 24), 3 + s * 0.83);
    for (const s of [-1, 1]) {
      const a = arch(i, s, 0),
        b = arch(i + 1, s, 0);
      g.face(stone, a, b, arch(i + 1, s, -0.43), arch(i, s, -0.43));
      line(polar(a, 0, 0, 0.58), polar(b, 0, 0, 0.58), 0.05, white);
      if (i % 3 === 0) line(a, polar(a, 0, 0, 0.68), 0.066, stone);
    }
    for (const h of [0, -0.43])
      g.face(stone, arch(i, -1, h), arch(i, 1, h), arch(i + 1, 1, h), arch(i + 1, -1, h));
  }
  // Landing, freestanding gate and mooring posts.
  box(-2, 0.25, 9.6, 6, 0.96, 3.4, stone);
  box(-2, 0.63, 6.25, 2.44, 0.2, 3.3, dark);
  for (let j = 0; j < 17; j++) box(-2, 0.64, 4.7 + j * 0.2, 2.45, 0.22, 0.195, j % 2 ? 0xac7955 : 0xbb8964);
  for (let j = 0; j < 5; j++)
    for (let i = 0; i < 8; i++)
      box(-4.625 + i * 0.75, 0.733, 8.24 + j * 0.68, 0.74, 0.02, 0.668, (i + j) % 3 ? 0xe3d5bc : 0xdfcdb5);
  for (const s of [-1, 1]) {
    for (const z of [8, 11.18]) {
      if (!(s < 0 && z === 8)) rail(v(-2 + s * 1.4, 0.73, z), v(-2 + s * 2.85, 0.73, z));
    }
  }
  for (let i = -1; i <= 1; i++) {
    const p = v(-2 + i * 0.39, 2.96, 9.87);
    for (let j = 0; j < 4; j++)
      line(polar(p, 0, j % 2 ? 0.078 : -0.078, j < 2 ? 0.102 : -0.102), p, 0.021, dark);
  }
  for (const s of [-1, 1]) {
    rail(v(-2 + s * 1.18, 0.75, 4.7), v(-2 + s * 1.18, 0.75, 7.9), wood);
    rail(v(-2 + s * 2.85, 0.73, s < 0 ? 8.93 : 8), v(-2 + s * 2.85, 0.73, 11.18));
    column(-2 + s * 1.34, 9.65, 0.73, 2.47);
    roof(-2 + s * 1.95, 2.84, 9.65, 0.83, 0.52, 0.45);
    column(-2 + s * 2.54, 9.65, 0.73, 2.1);
  }
  box(-2, 2.94, 9.65, 2.8, 0.55, 0.26, wood);
  box(-2, 2.96, 9.81, 1.37, 0.42, 0.1, 0xdeb675);
  roof(-2, 3.2, 9.65, 1.82, 0.71, 0.73, 0.62);
  for (let j = 0; j < 3; j++) box(-2, 0.49 - 0.106 * j, 11.45 + j * 0.27, 2.6, 0.28, 0.31, stone);
  box(-2, 0.23, 13.31, 2.6, 0.13, 2.5, dark);
  for (let j = 0; j < 11; j++) box(-2, 0.21, 12.2 + j * 0.24, 2.61, 0.21, 0.231, j % 2 ? 0xb8855a : 0xc89868);
  for (const s of [-1, 1])
    for (let j = 0; j < 3; j++) {
      const p = v(-2 + 1.31 * s, -0.22, 12.21 + j * 1.13);
      line(p, polar(p, 0, 0, 1.1), 0.09, wood);
      if (j < 2)
        for (let k = 0; k < 6; k++) {
          const rope = (t: number) => v(p.x, 0.8 - 0.19 * Math.sin((Math.PI * t) / 6), p.z + (t * 1.13) / 6);
          if (s < 0 || j === 0) line(rope(k), rope(k + 1), 0.019, dark);
        }
    }
  return g.finish();
}
