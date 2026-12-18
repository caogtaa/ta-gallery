import { Strokes, v, type V } from './brushwork';

// Half spans in the same local frame as the through hall below.
export function northTower(g: Strokes, x: number, z: number, beam: number) {
  const timber = 0x894d34,
    shadow = 0x512f25,
    gold = 0xd5a55e,
    tile = 0x68918a,
    ridge = 0x334f50,
    jade = 0x8ba99b;
  const point = (a: number, h: number, b: number) => v(x + a, h, z + b);
  const box = (a: number, h: number, b: number, w: number, height: number, d: number, c: number) =>
    g.box(x + a, h, z + b, w, height, d, c);
  const slab = (y: number, w: number, d: number, h: number, c: number) =>
    box(0, y + h / 2, 0, 2 * w, h, 2 * d, c);
  const line = g.stroke.bind(g);
  const lift = (p: V, h: number) => v(p.x, p.y + h, p.z);
  const sides = [-1, 1];

  // Each sloping panel has a wood soffit, fascia and raised tile rolls.
  function slope(sample: (u: number, t: number) => V, count: number, edge: boolean) {
    const rows = 7;
    for (let j = 0; j < count; j++) {
      const u = j / count,
        next = (j + 1) / count;
      for (let k = 0; k < rows; k++) {
        const t = k / rows,
          l = (k + 1) / rows;
        const a = sample(u, t),
          b = sample(u, l),
          c = sample(next, l),
          d = sample(next, t);
        g.face(j % 3 ? tile : 0x729990, a, b, c, d);
        g.face(shadow, lift(d, -0.093), lift(c, -0.093), lift(b, -0.093), lift(a, -0.093));
        if (!j) line(lift(a, 0.036), lift(b, 0.036), 0.055, ridge);
        else {
          const r = sample(u + 0.33 / count, t),
            s = sample(u + 0.33 / count, l);
          const p = lift(a.clone().lerp(r, 0.5), 0.033),
            q = lift(b.clone().lerp(s, 0.5), 0.033);
          g.face(ridge, a, b, q, p);
          g.face(jade, p, q, s, r);
        }
        if (edge && k === rows - 1) {
          g.face(timber, b, lift(b, -0.093), lift(c, -0.093), c);
          line(b, c, 0.027, ridge, 0.027, 5);
          const tip = b.clone().lerp(c, 0.17);
          line(
            tip,
            tip.clone().add(b.clone().sub(a).normalize().multiplyScalar(0.046)),
            0.033,
            jade,
            0.03,
            6,
          );
        }
      }
    }
  }
  // Four trapezoids stop at the upper storey's footprint. Only the last
  // ring is closed by a gable. No roof spans the floor above a lower eave.
  function eaves(y: number, w: number, d: number, innerW: number, innerD: number, rise: number) {
    for (let i = 0; i < 4; i++) {
      const corner = (j: number, t: number) =>
        point(
          (j === 0 || j === 3 ? -1 : 1) * (innerW + (w - innerW) * t),
          y,
          (j < 2 ? -1 : 1) * (innerD + (d - innerD) * t),
        );
      const at = (u: number, t: number) => {
        const p = corner(i, t).lerp(corner((i + 1) % 4, t), 1 - u);
        p.y += rise * (1 - t) ** 2 + 0.285 * (2 * u - 1) ** 6 * t ** 3;
        return p;
      };
      slope(at, Math.ceil((i % 2 ? d : w) * 14), true);
      const a = at(0, 1),
        b = at(0, 0.85);
      const end = a.clone().addScaledVector(a.clone().sub(b), 0.55);
      line(lift(a, 0.035), lift(end, 0.125), 0.064, ridge, 0.017);
      const hanger = at(0.026, 0.965);
      line(lift(hanger, -0.08), lift(hanger, -0.26), 0.012, shadow);
      line(lift(hanger, -0.25), lift(hanger, -0.39), 0.038, gold, 0.083, 8);
      line(lift(hanger, -0.39), lift(hanger, -0.46), 0.013, gold, 0.023);
    }
    slab(y - 0.19, innerW, innerD, rise + 0.19, timber);
    return y + rise;
  }

  // Brackets spread the load from the outer columns to the roof beams.
  function brackets(y: number, w: number, d: number) {
    slab(y - 0.11, w + 0.05, d + 0.05, 0.11, shadow);
    slab(y, w + 0.09, d + 0.09, 0.087, 0x4e726a);
    for (const sign of sides)
      for (const side of [false, true]) {
        const span = side ? d : w,
          n = Math.ceil(span / 0.7) * 2;
        for (let j = 0; j <= n; j++) {
          if (side && (j === 0 || j === n)) continue;
          const t = span * ((2 * j) / n - 1);
          for (let k = 0; k < 3; k++) {
            const reach = 0.12 + 0.085 * k,
              size = 0.1 + 0.081 * k;
            box(
              side ? sign * (w + reach * 0.34) : t,
              y - 0.108 + 0.075 * k,
              side ? t : sign * (d + reach * 0.34),
              side ? reach : size,
              0.071,
              side ? size : reach,
              k === 1 ? shadow : timber,
            );
          }
        }
      }
  }
  function windows(y: number, h: number, w: number, d: number) {
    slab(y, w, d, h, 0xf5dbaf);
    for (const s of sides)
      for (const side of [false, true]) {
        const span = side ? d : w;
        const trim = (u: number, height: number, length: number, thickness: number, color: number) => {
          const depth = (side ? w : d) + (length > thickness ? 0.036 : 0.024);
          box(
            side ? s * depth : u,
            y + height,
            side ? u : s * depth,
            side ? 0.056 : length,
            thickness,
            side ? length : 0.056,
            color,
          );
        };
        const n = side ? 4 : 6;
        for (let i = 0; i <= n; i++) {
          const a = span * ((2 * i) / n - 1);
          trim(a, h / 2, 0.048, h, timber);
          if (i < n)
            for (const offset of [0.24, 0.76])
              trim(a + (offset * 2 * span) / n, h * 0.57, 0.016, h * 0.6, shadow);
        }
        for (const f of [0.23, 0.36, 0.77, 0.91]) trim(0, h * f, span * 2, 0.035, timber);
        trim(0, h * 0.11, span * 2, 0.22 * h, timber);
      }
  }
  brackets(beam, 1.83, 1.45);
  const lower = eaves(beam + 0.205, 2.97, 2.44, 1.71, 1.34, 0.47);
  slab(lower, 1.71, 1.34, 0.115, shadow);
  slab(lower + 0.115, 2.16, 1.79, 0.12, timber);
  slab(lower + 0.235, 2.2, 1.83, 0.06, 0xe2cfac);
  for (const s of sides)
    for (let j = -3; j <= 3; j++) {
      box(j * 0.52, lower + 0.057, s * 1.535, 0.095, 0.11, 0.43, shadow);
      box(s * 1.89, lower + 0.057, j * 0.41, 0.48, 0.11, 0.095, shadow);
    }
  const deck = lower + 0.295,
    mid = deck + 1.76;
  windows(deck, mid - deck - 0.11, 1.46, 1.04);
  for (const s of sides) {
    for (const t of sides)
      line(point(1.82 * s, deck, 1.43 * t), point(1.82 * s, mid - 0.11, 1.43 * t), 0.105, timber, 0.096, 8);
    for (const side of [false, true]) {
      const span = side ? 1.7 : 2.09;
      const at = (u: number, h: number) =>
        side ? point(s * 2.09, deck + h, u) : point(u, deck + h, s * 1.7);
      for (const h of [0.08, 0.36, 0.5]) line(at(-span, h), at(span, h), 0.03, timber, 0.03, 4);
      for (let i = 0; i <= 12; i++) {
        const u = span * (i / 6 - 1);
        if (side && (i === 0 || i === 12)) continue;
        line(at(u, 0), at(u, i % 3 ? 0.36 : 0.56), i % 3 ? 0.019 : 0.041, timber);
      }
    }
  }
  brackets(mid, 1.82, 1.43);
  const upper = eaves(mid + 0.205, 2.67, 2.18, 1.44, 1.12, 0.415);
  slab(upper, 1.44, 1.12, 0.084, ridge);
  const crown = upper + 0.084 + 1.13;
  windows(upper + 0.084, 1.02, 1.38, 1.06);
  brackets(crown, 1.44, 1.12);
  const spring = eaves(crown + 0.205, 2.35, 1.94, 1.28, 1.04, 0.33);
  // Hip-and-gable cap: two triangular bargeboards and a single raised ridge.
  const peak = spring + 0.78;
  for (const s of sides) {
    const at = (u: number, t: number) =>
      point((2 * u - 1) * 1.28 * s, spring + 0.78 * (1 - t) ** 1.48, 1.04 * t * s);
    slope(at, 20, false);
    for (let k = 0; k < 7; k++) {
      const a = at(1, k / 7),
        b = at(1, (k + 1) / 7);
      line(lift(a, 0.036), lift(b, 0.036), 0.055, ridge);
      const p = at(0, k / 7),
        q = at(0, (k + 1) / 7);
      g.face(0xffedcd, q, p, point(-s * 1.28, spring, p.z - z), point(-s * 1.28, spring, q.z - z));
      g.face(0xffedcd, a, b, point(s * 1.28, spring, b.z - z), point(s * 1.28, spring, a.z - z));
    }
    const ornament = (u: number, h: number) => point(s * 1.297, spring + h, u);
    line(ornament(-1.04, 0.025), ornament(1.04, 0.025), 0.038, ridge);
    line(ornament(0, 0.7), ornament(0, 0.36), 0.035, timber);
    for (const t of sides) {
      line(ornament(0, 0.43), ornament(0.136 * t, 0.265), 0.021, timber);
      line(ornament(0.136 * t, 0.265), ornament(0, 0.1), 0.021, timber);
    }
    const a = point(s * 1.28, peak, 0),
      b = point(s * 1.43, peak + 0.17, 0);
    line(a, b, 0.104, ridge, 0.07, 8);
    line(b, point(s * 1.35, peak + 0.28, 0), 0.07, jade, 0.024, 8);
  }
  box(0, peak + 0.041, 0, 2.6, 0.15, 0.14, ridge);
  line(point(-1.31, peak + 0.135, 0), point(1.31, peak + 0.135, 0), 0.036, jade);
}
