import { v, type Strokes } from './brushwork';
import { sequence } from '@categories/foliage/ghibli-grass/meadow';

export const impact = [7.86, -2.03] as const;

export function spring(g: Strokes) {
  const random = sequence(162);
  // Flat shelves under the pools, chipped edges and moss on the exposed tops.
  function stone(
    x: number,
    z: number,
    w: number,
    d: number,
    top: number,
    bottom = -0.17,
    moss = false,
    shelf = false,
  ) {
    const corners = [
      [-0.78, -1],
      [0.61, -1],
      [1, -0.66],
      [1, 0.46],
      [0.67, 1],
      [-0.54, 1],
      [-1, 0.71],
      [-1, -0.57],
    ];
    const shade = [0x797970, 0x848475, 0x9e9987, 0x6c7269][Math.floor(random() * 4)];
    const lean = shelf ? 0 : (random() - 0.5) * 0.46;
    const ring = (height: number, size: number, rough: number) =>
      corners.map(([a, b]) => {
        const s = size * (1 - random() * (shelf ? 0.07 : 0.21));
        return v(
          x + (a * s + (lean * (height - bottom)) / (top - bottom)) * w,
          height - rough * random(),
          z + (b * s - lean * a) * d,
        );
      });
    let row = ring(bottom, 1, 0);
    g.face(0x4c5650, ...row);
    const bevel = Math.min((top - bottom) * 0.23, shelf ? 0.14 : 0.48);
    for (const next of [
      ring(bottom + (top - bottom) * 0.31, 1.04, bevel * 0.25),
      ring(top - bevel * 1.8, 1, bevel * 0.76),
      ring(top - bevel * 0.5, 1, bevel * 0.3),
      ring(top, shelf ? 0.88 : 0.58, shelf ? 0.023 : bevel * 0.46),
    ]) {
      row.forEach((p, i) => {
        const j = (i + 1) % row.length;
        g.face(shade, p, next[i], next[j]);
        g.face(shade, p, next[j], row[j]);
      });
      row = next;
    }
    g.face(moss ? 0x788555 : 0xaaa38d, ...row.reverse());
  }
  // A recessed spring mouth between two shoulders, underneath a bridging capstone.
  stone(8.12, -5.47, 1.02, 1.14, 2.63, -0.17, false, true);
  stone(8.12, -6.59, 0.94, 0.42, 3.42, -0.17, false, true);
  stone(7.28, -6.03, 0.67, 0.87, 3.58, -0.17, true);
  stone(8.95, -6.04, 0.57, 0.84, 3.22);
  stone(8.11, -6.04, 0.86, 0.51, 3.47, 3.05, true, true);
  g.box(8.13, 2.85, -6.11, 0.86, 0.51, 0.14, 0x344944);
  // Unequal banks narrow the upper basin into a spillway.
  stone(7.36, -5.03, 0.47, 0.81, 2.87);
  stone(8.93, -5.09, 0.55, 0.87, 2.88, -0.17, true);
  stone(8.1, -4.72, 0.8, 0.44, 2.65, 2.27, false, true);
  stone(8.04, -3.8, 1.06, 1.19, 1.26, -0.17, false, true);
  stone(7.99, -3.05, 0.89, 0.56, 1.27, 0.86, false, true);
  stone(7.19, -3.79, 0.47, 1.02, 1.6);
  stone(8.91, -3.83, 0.57, 1.02, 1.81, -0.17, true);
  for (const [x, z, w, d, h] of [
    [7.26, -4.43, 0.52, 0.4, 2.51],
    [8.76, -4.34, 0.51, 0.47, 2.65],
    [6.97, -4.05, 0.47, 0.61, 1.93],
    [6.12, -4.23, 0.68, 0.61, 1.1],
    [7.53, -2.63, 0.29, 0.42, 0.62],
    [8.46, -2.67, 0.28, 0.37, 0.82],
    [6.68, -5.81, 0.63, 0.84, 2.73],
    [6.65, -4.81, 0.82, 0.83, 2.08],
    [6.07, -5.42, 0.64, 0.73, 1.38],
    [6.71, -3.75, 0.64, 0.67, 1.11],
    [9.44, -5.74, 0.55, 0.89, 2.15],
    [9.49, -4.4, 0.54, 0.81, 1.45],
    [9.28, -3.28, 0.69, 0.73, 1.14],
    [8.8, -2.87, 0.48, 0.55, 0.75],
    [7.01, -2.95, 0.55, 0.63, 0.92],
  ])
    stone(x, z, w, d, h, -0.17, random() > 0.55);
  // Continuous cross sections, from inside the spring down to below lake level.
  // The first number is the center line and the last is the wetted half width.
  const rows = [
    [8.13, 2.72, -6.19, 0.21],
    [8.13, 2.72, -5.8, 0.33],
    [8.14, 2.71, -5.39, 0.57],
    [8.13, 2.71, -4.96, 0.55],
    [8.08, 2.7, -4.55, 0.39],
    [8.08, 2.69, -4.26, 0.34],
    [8.07, 2.64, -4.12, 0.33],
    [8.06, 2.48, -4.02, 0.32],
    [8.05, 2.15, -3.94, 0.3],
    [8.04, 1.72, -3.87, 0.33],
    [8.03, 1.38, -3.82, 0.39],
    [8.02, 1.34, -3.65, 0.59],
    [7.99, 1.33, -3.28, 0.58],
    [7.94, 1.33, -2.92, 0.48],
    [7.89, 1.32, -2.48, 0.41],
    [7.88, 1.26, -2.34, 0.39],
    [7.87, 1.1, -2.23, 0.39],
    [7.86, 0.72, -2.13, 0.35],
    [impact[0], 0.32, impact[1] - 0.035, 0.39],
    [impact[0], -0.07, impact[1], 0.48],
  ];
  g.kind = 6;
  const sections = rows.map(([x, y, z, r], i) =>
    Array.from({ length: 33 }, (_, j) => {
      const u = j / 16 - 1;
      return v(
        x + u * r,
        y + 0.012 * Math.sin(j * 1.7 + i * 0.46),
        z + 0.032 * Math.cos(j * 1.42 + i * 0.26),
      );
    }),
  );
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1],
      b = sections[i];
    // Close each side against the stone bed, tapering into a thin falling sheet.
    for (const j of [0, 32]) {
      const back = (p: (typeof a)[number]) => v(p.x, p.y - 0.15, p.z - 0.08);
      g.face(0x84b3ac, a[j], b[j], back(b[j]), back(a[j]));
    }
    for (let j = 0; j < 32; j++) {
      g.face(j % 7 === 0 ? 0x97c3bd : 0xc6e3d9, a[j], b[j], b[j + 1], a[j + 1]);
    }
  }
  g.kind = 3;
}
