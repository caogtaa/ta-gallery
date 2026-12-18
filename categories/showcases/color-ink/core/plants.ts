import * as T from 'three';
import { bladeGeometry, sequence } from '@categories/foliage/ghibli-grass/meadow';
import { polar, Strokes, tau, v, type V } from './brushwork';
import { bank, islands, clearForPlanting } from './garden';

export function shoreGrass() {
  const rng = sequence(801),
    roots: number[] = [],
    shapes: number[] = [];
  islands.forEach(([x, z], i) => {
    for (let j = 0; j < 320; j++) {
      const a = rng() * tau,
        water = j < 148;
      const p = bank(i, a).lerp(v(x, 0.55, z), water ? -0.015 - rng() * 0.062 : 0.05 + 0.28 * rng());
      if (!clearForPlanting(p.x, p.z, water ? 0.61 : 0.42)) continue;
      for (let k = 0; k < 21; k++) {
        const q = polar(p, rng() * tau, rng() * 0.26);
        const angle = rng() * tau;
        roots.push(q.x, water ? -0.095 : 0.532, q.z, (water ? 0.28 : 0.11) * (1 + rng()));
        shapes.push(Math.sin(angle), Math.cos(angle), 0.013 + 0.025 * rng(), rng());
      }
    }
  });
  const g = bladeGeometry();
  g.setAttribute('root', new T.InstancedBufferAttribute(new Float32Array(roots), 4));
  g.setAttribute('shape', new T.InstancedBufferAttribute(new Float32Array(shapes), 4));
  g.instanceCount = roots.length / 4;
  g.boundingSphere = new T.Sphere(v(0, 0, 0), 19);
  return g;
}
export function plants() {
  const g = new Strokes(),
    rng = sequence(847);
  const line = g.stroke.bind(g);
  g.kind = 5;
  function lance(a: V, b: V, w: number, col: number, bendStart = 0, bendEnd = 0) {
    const mid = a.clone().lerp(b, 0.44);
    mid.y += w;
    const side = b
      .clone()
      .sub(a)
      .cross(v(0, 0.74, 1))
      .normalize()
      .multiplyScalar(w);
    const left = mid.clone().sub(side),
      right = mid.clone().add(side);
    mid.z += w * 0.48;
    // Adjacent ribbon sections use identical weights at their shared point.
    if (bendEnd)
      g.kindAt = (p) =>
        10 + Math.round(200 * (p === a ? bendStart : p === b ? bendEnd : (bendStart + bendEnd) * 0.5));
    g.face(col, a, left, b, mid);
    g.face(col, a, mid, b, right);
    g.kindAt = undefined;
  }
  function bamboo(x: number, z: number) {
    for (let j = 0; j < 7; j++) {
      const angle = j * 2.4,
        h = 2.44 + rng() * 2.7;
      const base = polar(v(x, 0.54, z), angle, rng() * 0.26);
      const node = (t: number) => polar(base, angle, t * (0.25 + j * 0.08), h * t);
      const c = j % 2 ? 0x668056 : 0x365a46;
      for (let i = 0; i < 10; i++) {
        const p = node(i / 10),
          r = 0.046 - 0.0026 * i;
        line(p, node((i + 1) / 10), r, c, i === 9 ? 0.002 : r - 0.003, 7);
        line(p, node(i / 10 + 0.008), r * 1.13, 0xa2ae76);
        if (i < 3 || rng() < 0.27) continue;
        const a = rng() * tau;
        let prev = p;
        for (let n = 1; n <= 4; n++) {
          const q = polar(p, a, 0.134 * n, 0.168 * n - 0.023 * n * n);
          line(prev, q, 0.012, 0x324638, 0.009, 4);
          for (const s of [-1, 1])
            lance(
              q,
              polar(q, a + s * (0.52 + rng()), 0.27 + rng() * 0.19, 0.19 - rng() * 0.49),
              0.04 + rng() * 0.028,
              rng() < 0.4 ? 0x87985f : c,
            );
          prev = q;
        }
      }
    }
  }
  function bloom(p: V, r: number) {
    const tilt = rng() * 1.4,
      normal = v(Math.sin(tilt - 0.7), 0.57, Math.cos(tilt)).normalize();
    const u = normal
        .clone()
        .cross(v(0, 1, 0))
        .normalize(),
      w = normal.clone().cross(u);
    const pt = (t: number, size: number, d: number) =>
      p
        .clone()
        .addScaledVector(u, r * size * Math.cos(t))
        .addScaledVector(w, r * size * Math.sin(t))
        .addScaledVector(normal, r * d);
    const col = rng() < 0.45 ? 0xffc9c4 : 0xffe4d6;
    for (let j = 0; j < 5; j++) {
      const a = (tau * j) / 5;
      g.face(
        col,
        p,
        pt(a - 0.72, 0.57, 0.26),
        pt(a - 0.38, 1, 0.46),
        pt(a, 1.07, 0.49),
        pt(a + 0.38, 1, 0.46),
        pt(a + 0.72, 0.57, 0.26),
      );
      g.face(0xc74c59, p, pt(a - 0.6, 0.46, 0.28), pt(a + 0.6, 0.46, 0.28));
      const tip = pt(a, 0.52, 0.55);
      g.face(0xaf6a30, pt(a - 0.12, 0.09, 0.31), pt(a + 0.12, 0.09, 0.31), tip);
      g.face(0xf7b639, pt(a - 0.18, 0.49, 0.56), pt(a, 0.62, 0.56), pt(a + 0.18, 0.49, 0.56));
    }
  }
  function tree(x: number, z: number, willow = false) {
    const bark = 0x745440;
    // Continuous irregular rings keep the trunk sealed at sharp turns.
    const spine = new T.CatmullRomCurve3([
      v(x, 0.48, z),
      v(x + 0.17, 0.88, z + 0.04),
      v(x + 0.12, 1.17, z + 0.1),
      v(x - 0.14, 1.46, z + 0.085),
      v(x - 0.18, 1.73, z),
      v(x + 0.13, 2.13, z + 0.04),
    ]);
    const ring = (t: number, j: number) =>
      polar(
        spine.getPoint(t),
        (j * tau) / 14 + t * 0.83,
        (0.108 + 0.078 * (1 - t) + 0.044 * Math.exp(-t * 20)) * (1 + 0.144 * Math.cos(j * 5 + t * 8)),
      );
    for (let k = 0; k < 20; k++)
      for (let j = 0; j < 14; j++) {
        const a = k / 20,
          b = (k + 1) / 20;
        const shade = [0x483124, 0x645042, 0x917661, bark, 0x83614c, 0x5c4336, 0x987555][j % 7];
        g.face(shade, ring(a, j), ring(b, j), ring(b, (j + 1) % 14), ring(a, (j + 1) % 14));
      }

    for (let i = 0; i < 8; i++) {
      const a = i * 2.4;
      let prev = spine.getPoint(0.7 + (0.3 * (i % 4)) / 3);
      for (let k = 0; k < 5; k++) {
        const q = polar(
          prev,
          a + rng() - 0.5,
          (willow ? 0.119 : 0.145) + rng() * 0.136,
          0.04 + rng() * (willow ? 0.74 : 0.49),
        );
        line(prev, q, 0.093 - k * 0.017, bark, 0.077 - k * 0.017);
        prev = q;
        if (k < 2) continue;
        for (const s of [-1, 1]) {
          let twig = q;
          const b = a + s * (0.3 + rng());
          if (willow) {
            for (let n = 0; n < 5; n++) {
              const len = 1.22 + rng() * 1.35,
                t = b + rng();
              let start = q;
              for (let m = 1; m <= 7; m++) {
                const end = polar(q, t, 0.37 * Math.sin(m * 0.31), m * 0.16 - len * (m / 6) ** 2);
                end.y = Math.max(0.58, end.y);
                lance(start, end, 0.057, n % 2 ? 0x829950 : 0xa2b468, ((m - 1) / 7) ** 1.6, (m / 7) ** 1.6);
                start = end;
              }
            }
          } else
            for (let n = 0; n < 4; n++) {
              const end = polar(twig, b + rng() * 0.55, 0.127, 0.18 * rng());
              line(twig, end, 0.019 - n * 0.004, bark, 0.014 - n * 0.004, 4);
              if (rng() < 0.72) bloom(end, 0.069 + rng() * 0.064);
              const bud = polar(end, b + 1, 0.049, 0.041);
              line(end, bud, 0.011, 0xb53952, 0.023, 5);
              twig = end;
            }
        }
      }
    }
  }
  // Only the west lawn has room for a full willow crown.
  g.kind = 7;
  g.fitDepth(5.43, 0.34, () => bamboo(-7.32, 5.43));
  bamboo(-2.93, -3.1);
  bamboo(13.74, -4.98);
  g.kind = 5;
  g.fitDepth(6.05, 0.78, () => tree(-11.18, 6.05));
  tree(-13.49, 2.07, true);
  for (const [x, z] of [
    [-7, 9],
    [3, 5.9],
    [9, 7.4],
    [5, -3],
    [-12, 6.87],
  ]) {
    for (let i = 0; i < 39; i++) {
      const p = polar(v(x, 0.028 + rng() * 0.044, z), tau * rng(), rng() * 2.06);
      const r = 0.093 + rng() * 0.23;
      const edge = (t: number) => polar(p, (t * tau) / 12, r, 0.023 * Math.sin(t * 2) + 0.027);
      const col = rng() < 0.5 ? 0x729056 : 0x94ab76;
      for (let j = 0; j < 11; j++) g.face(col, p, edge(j + 1), edge(j));
      if (i % 6 === 0) {
        const tip = polar(p, 0, 0, 0.22);
        line(p, tip, 0.012, 0x65794c);
        for (let j = 0; j < 9; j++)
          lance(
            tip,
            polar(tip, j * 2.4, 0.095 + rng() * 0.12, 0.124 + rng() * 0.18),
            0.068,
            j % 2 ? 0xffb3ae : 0xffe0ce,
          );
      }
    }
  }
  return g.finish();
}
